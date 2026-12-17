/**
 * The credit ledger against the database (rebuild-proposal.md 2.3, 4). Every
 * function takes the caller's transaction: a hold, a settlement or a release
 * moves grants and appends the matching `credit_entry` row together, or not
 * at all. Grants are locked `FOR UPDATE` so two holds cannot spend the same
 * credit.
 */
import { and, asc, eq, gt, inArray, isNotNull, lt, lte, or, sql } from 'drizzle-orm';
import type { CreditEntryReason } from '@/db/schema';
import { EARNED_MATURITY_DAYS, PAYING_GRANT_SOURCES, SPENDABLE_SOURCES, type GrantSource } from '@/lib/constants';
import { offsetDebts } from '@/lib/domain/billing';
import {
  allocate,
  availableOf,
  chargedFrom,
  isDeductible,
  isWithdrawable,
  releaseFrom,
  settlement,
  settlementNote,
  type Allocation,
  type SpendableGrant,
} from '@/lib/domain/credits';
import { welcomeCredits } from '@/lib/services/signup-reward';
import { db, schema, type Executor, type Tx } from '@/lib/infra/db';

export { InsufficientCredits } from '@/lib/domain/credits';

/* `chat` holds (the conversations' questions): nothing places one since migration 0070; `releaseLegacyChatHolds` gives back any the release left open. */
type HoldKind = 'knowledge' | 'video' | 'payout' | 'post' | 'deduction' | 'bounty_run' | 'self_test';

/**
 * The reasons each hold kind writes when it is taken, settled and released.
 * An answer from someone else's Ree holds the owner's query fee apart from
 * the base fee (`ledger: 'chat_fee'`, named after the conversations that
 * first wrote it), so the ledger shows the two as `query_base` and
 * `query_fee_paid` (2.3).
 */
const REASONS: Record<'knowledge' | 'chat' | 'chat_fee' | 'chat_verify' | 'chat_synthesis' | 'payout' | 'deduction' | 'post' | 'post_summary' | 'post_answer' | 'ai_answer' | 'bounty_run' | 'self_test' | VideoLedger, { hold: CreditEntryReason; settle: CreditEntryReason; release: CreditEntryReason }> = {
  /* The conversations' own holds: only ever released now, by `releaseLegacyChatHolds`. */
  chat: { hold: 'query_hold', settle: 'query_base', release: 'query_refund' },
  chat_verify: { hold: 'verify_hold', settle: 'verify_settle', release: 'verify_refund' },
  chat_synthesis: { hold: 'synthesis_hold', settle: 'synthesis_settle', release: 'synthesis_refund' },
  chat_fee: { hold: 'query_fee_paid', settle: 'query_fee_paid', release: 'query_refund' },
  /* v5: a public post past the day's free ones, to the platform once a Ree answers. */
  post: { hold: 'post_hold', settle: 'post_settle', release: 'post_refund' },
  /* A paid Ree's answer to a public post its author agreed to: the base fee written like a question's, so it counts as one (the query fee is `chat_fee`). */
  post_answer: { hold: 'query_hold', settle: 'query_base', release: 'query_refund' },
  /* v5: the round-table summary of a post's answers, to the platform (the reasons the conversations' round table wrote). */
  post_summary: { hold: 'synthesis_hold', settle: 'synthesis_settle', release: 'synthesis_refund' },
  /* AI 通用回答: the base fee for an asker's general answer when no Ree answered, to the platform -- its own reasons, never a question to a Ree (`query_base`), so no Ree's figures count it. */
  ai_answer: { hold: 'ai_answer_hold', settle: 'ai_answer_settle', release: 'ai_answer_refund' },
  knowledge: { hold: 'knowledge_hold', settle: 'knowledge_settle', release: 'knowledge_refund' },
  /* Step 6: a payout request holds earned credits; payment settles the whole hold, rejection or failure releases it. */
  payout: { hold: 'payout_hold', settle: 'payout_paid', release: 'payout_release' },
  /* Earned credits paying for a Plan or Pack: held with the checkout, paid when the purchase is credited, released if it never is. */
  deduction: { hold: 'deduction_hold', settle: 'deduction_paid', release: 'deduction_release' },
  /* A bounty's blind test (docs/design/bounties.md §5.1): held when it starts, settled in full when it is graded, released only when re0 failed it. */
  bounty_run: { hold: 'bounty_run_hold', settle: 'bounty_run_fee', release: 'bounty_run_refund' },
  /* The pre-publish self-test (docs/design/self-test.md §7): held when it starts, settled in full when it is graded, released only when re0 could not finish it. */
  self_test: { hold: 'self_test_hold', settle: 'self_test_fee', release: 'self_test_refund' },
  /* Step 7: a `video` hold is a script or an export; both are given back as `video_refund`. */
  video_script: { hold: 'video_script', settle: 'video_script', release: 'video_refund' },
  video_export: { hold: 'video_export', settle: 'video_export', release: 'video_refund' },
};

type Ledger = keyof typeof REASONS;

/**
 * The reasons each hold writes, by its sub-ledger or, without one, its kind
 * (`coalesce(credit_hold.ledger, credit_hold.kind)`). The ledger list reads
 * it to pair a hold's rows with the hold, and to show a hold whose
 * settlement gave nothing back as the charge it became (`listEntries`).
 */
export const HOLD_LEDGERS: ReadonlyMap<string, { hold: CreditEntryReason; settle: CreditEntryReason; release: CreditEntryReason }> = new Map(Object.entries(REASONS));

/** Which ledger a `video` hold writes; every video hold, settlement and release names one. */
type VideoLedger = 'video_script' | 'video_export';
type SubLedger = 'chat_fee' | 'post_summary' | 'post_answer' | 'ai_answer' | VideoLedger;

function reasonsFor(kind: string, ledger?: SubLedger) {
  return REASONS[(ledger ?? kind) as Ledger];
}

/** The welcome credits a new account gets, read once in its transaction; returns the amount granted (0 writes nothing). */
export async function grantWelcome(tx: Tx, userId: string, now = new Date()): Promise<number> {
  const { credits } = await welcomeCredits(tx);
  if (credits === 0) return 0;
  const [grant] = await tx
    .insert(schema.creditGrant)
    .values({ userId, source: 'welcome', amount: credits, remaining: credits, createdAt: now })
    .returning({ id: schema.creditGrant.id });
  await tx.insert(schema.creditEntry).values({
    userId,
    delta: credits,
    reason: 'welcome',
    refId: grant!.id,
    allocations: [{ grantId: grant!.id, source: 'welcome', amount: credits }],
    createdAt: now,
  });
  return credits;
}

/**
 * Credits arriving: a grant and its entry, then any open debt (a refund that
 * found the credits already spent) paid off from it first, oldest debt
 * first, with a `debt_offset` entry against the new grant (2.3). Earned
 * credits pay only refund and chargeback debts (they name a purchase): a
 * usage debt -- storage, a knowledge run's overrun, a late bill -- is paid
 * from spendable credits, since using the product never spends earned
 * credits (review S3).
 */
export async function addGrant(
  tx: Tx,
  input: {
    userId: string;
    source: GrantSource;
    amount: number;
    reason: CreditEntryReason;
    refId: string;
    expiresAt?: Date | null;
    periodStart?: Date | null;
    purchaseId?: string | null;
    /** A redeem code's Pack (period 0) or one month of its Plan; at most one grant per pair. */
    redemptionId?: string | null;
    redemptionPeriod?: number | null;
    note?: string | null;
    /** The Ree the credits came from (step 4's query fees), so per-Ree statistics can attribute them. */
    reeId?: string | null;
    /** Earned grants: when a payout may draw on them; null or left out, never (review H2). */
    withdrawableAt?: Date | null;
    /** Earned grants: the asker's purchase that paid for them, voided while unmatured if it is refunded. */
    fundingPurchaseId?: string | null;
    /** Withdrawable earned grants: originates from an invitation reward (the payout funding review shows it as such). */
    inviteFunded?: boolean;
    /** Withdrawable earned grants: a bounty reward re0 paid, or earnings paid for with one (`paidShare`); never also invite-funded. */
    bountyFunded?: boolean;
    /** Pack grants converted from withdrawable earned credits: they count as paid (`paidShare`), keeping `fundingPurchaseId` and `inviteFunded`. */
    convertedPaid?: boolean;
    /** Any Pack grant converted from earned credits. */
    converted?: boolean;
    /** A paid conversion of earnings still maturing: a refund may void it until then (review S2). */
    voidUntil?: Date | null;
  },
  now = new Date(),
): Promise<{ grantId: string; offset: number }> {
  const convertedPaid = input.source === 'pack' && input.convertedPaid === true;
  const converted = convertedPaid || (input.source === 'pack' && input.converted === true);
  const [grant] = await tx
    .insert(schema.creditGrant)
    .values({
      userId: input.userId,
      source: input.source,
      amount: input.amount,
      remaining: input.amount,
      expiresAt: input.expiresAt ?? null,
      periodStart: input.periodStart ?? null,
      purchaseId: input.purchaseId ?? null,
      redemptionId: input.redemptionId ?? null,
      redemptionPeriod: input.redemptionId ? (input.redemptionPeriod ?? 0) : null,
      withdrawableAt: input.source === 'earned' ? (input.withdrawableAt ?? null) : null,
      fundingPurchaseId: input.source === 'earned' || convertedPaid ? (input.fundingPurchaseId ?? null) : null,
      inviteFunded: ((input.source === 'earned' && Boolean(input.withdrawableAt)) || convertedPaid) && input.inviteFunded === true,
      bountyFunded: ((input.source === 'earned' && Boolean(input.withdrawableAt)) || convertedPaid) && input.inviteFunded !== true && input.bountyFunded === true,
      convertedPaid,
      converted,
      voidUntil: convertedPaid ? (input.voidUntil ?? null) : null,
      createdAt: now,
    })
    .returning({ id: schema.creditGrant.id });
  const grantId = grant!.id;
  await tx.insert(schema.creditEntry).values({
    userId: input.userId,
    delta: input.amount,
    reason: input.reason,
    refId: input.refId,
    reeId: input.reeId ?? null,
    note: input.note ?? null,
    allocations: [{ grantId, source: input.source, amount: input.amount }],
    createdAt: now,
  });
  const debts = await tx
    .select({ id: schema.creditDebt.id, remaining: schema.creditDebt.remaining, purchaseId: schema.creditDebt.purchaseId })
    .from(schema.creditDebt)
    .where(and(eq(schema.creditDebt.userId, input.userId), gt(schema.creditDebt.remaining, 0), input.source === 'earned' ? isNotNull(schema.creditDebt.purchaseId) : undefined))
    .orderBy(asc(schema.creditDebt.createdAt), asc(schema.creditDebt.id))
    .for('update');
  const offsets = offsetDebts(debts, input.amount);
  const offset = offsets.reduce((sum, entry) => sum + entry.amount, 0);
  if (offset === 0) return { grantId, offset };
  for (const entry of offsets) {
    await tx
      .update(schema.creditDebt)
      .set({
        remaining: sql`${schema.creditDebt.remaining} - ${entry.amount}`,
        clearedAt: sql`case when ${schema.creditDebt.remaining} = ${entry.amount} then ${now.toISOString()}::timestamptz else null end`,
      })
      .where(eq(schema.creditDebt.id, entry.debtId));
  }
  await tx
    .update(schema.creditGrant)
    .set({ remaining: sql`${schema.creditGrant.remaining} - ${offset}` })
    .where(eq(schema.creditGrant.id, grantId));
  await tx.insert(schema.creditEntry).values({
    userId: input.userId,
    delta: -offset,
    reason: 'debt_offset',
    refId: offsets[0]!.debtId,
    note: `debts ${offsets.map((entry) => `${entry.debtId}:${entry.amount}`).join(', ')}`,
    allocations: [{ grantId, source: input.source, amount: offset }],
    createdAt: now,
  });
  /* A refund debt paid off (in part): owners' earnings voided for it come back as far as it is paid. */
  const paid = new Set(offsets.map((entry) => debts.find((debt) => debt.id === entry.debtId)?.purchaseId).filter((id): id is string => Boolean(id)));
  for (const purchaseId of paid) await restoreVoidedEarned(tx, purchaseId, now);
  return { grantId, offset };
}

/**
 * Gives Ree owners back the earned credits a refund voided (`earned_void`),
 * in step with how much of that refund's debt has since been settled, by
 * the asker's later credits or a won chargeback cancelling it, so the
 * platform never recovers the same credits from both the asker and the
 * owners. Per debt, what may come back is its share of what was voided for
 * it: voided × settled ÷ owed, rounded down; a void is the debt's when the
 * same transaction wrote both (they share `created_at`). What a void could
 * not take (`unrecovered`: matured, held, spent) was never taken, so none
 * of it comes back; a void with no debt (an older rule) never comes back.
 *
 * The credits go back into the very grants the voids took them from, oldest
 * void first and in the order it took them, so they keep their original
 * `withdrawable_at` and funding purchase. One `earned_restore` entry per
 * owner names the purchase and the debts. Idempotent: what was restored
 * before is subtracted, so running it again restores nothing new. The caller
 * holds this purchase's debt rows locked, which serialises two settlements.
 */
export async function restoreVoidedEarned(tx: Tx, purchaseId: string, now = new Date()): Promise<number> {
  const debts = await tx
    .select({ id: schema.creditDebt.id, amount: schema.creditDebt.amount, remaining: schema.creditDebt.remaining, createdAt: schema.creditDebt.createdAt })
    .from(schema.creditDebt)
    .where(eq(schema.creditDebt.purchaseId, purchaseId))
    .orderBy(asc(schema.creditDebt.createdAt))
    .for('update');
  if (debts.length === 0) return 0;
  const entries = await tx
    .select({ reason: schema.creditEntry.reason, delta: schema.creditEntry.delta, allocations: schema.creditEntry.allocations, createdAt: schema.creditEntry.createdAt })
    .from(schema.creditEntry)
    .where(and(inArray(schema.creditEntry.reason, ['earned_void', 'earned_restore']), eq(schema.creditEntry.refId, purchaseId)))
    .orderBy(asc(schema.creditEntry.createdAt), asc(schema.creditEntry.id));
  const voids = entries.filter((entry) => entry.reason === 'earned_void');
  let target = 0;
  for (const debt of debts) {
    const voided = voids.filter((entry) => entry.createdAt.getTime() === debt.createdAt.getTime()).reduce((sum, entry) => sum + -entry.delta, 0);
    if (voided > 0 && debt.amount > 0) target += Math.floor((voided * (debt.amount - debt.remaining)) / debt.amount);
  }
  /* Per grant: what the voids took and the restores already gave back. */
  const owed = new Map<string, number>();
  for (const entry of voids) for (const part of entry.allocations ?? []) owed.set(part.grantId, (owed.get(part.grantId) ?? 0) + part.amount);
  let restored = 0;
  for (const entry of entries) {
    if (entry.reason !== 'earned_restore') continue;
    restored += entry.delta;
    for (const part of entry.allocations ?? []) owed.set(part.grantId, (owed.get(part.grantId) ?? 0) - part.amount);
  }
  let budget = target - restored;
  if (budget <= 0 || owed.size === 0) return 0;
  const grants = await lockGrants(tx, [...owed.keys()]);
  const byOwner = new Map<string, Allocation[]>();
  for (const [grantId, outstanding] of owed) {
    if (budget === 0) break;
    const grant = grants.find((row) => row.id === grantId);
    if (!grant || outstanding <= 0) continue;
    const give = Math.min(budget, outstanding);
    byOwner.set(grant.userId, [...(byOwner.get(grant.userId) ?? []), { grantId, source: grant.source, amount: give }]);
    budget -= give;
  }
  let total = 0;
  for (const [userId, allocations] of byOwner) {
    await moveGrants(tx, allocations, 1, now);
    const amount = allocations.reduce((sum, entry) => sum + entry.amount, 0);
    total += amount;
    await tx.insert(schema.creditEntry).values({
      userId,
      delta: amount,
      reason: 'earned_restore',
      refId: purchaseId,
      note: `the asker settled the refund debt (${debts.map((debt) => debt.id).join(', ')}); ${amount} voided earned credits restored`,
      allocations,
      createdAt: now,
    });
  }
  return total;
}

/**
 * Plan credits whose period ended by `cutoff` are written off: remaining to
 * zero, one `expire` entry per grant. Locked rows are skipped, so the cron
 * and a renewal never fight over one; whatever is skipped goes next run.
 * Idempotent: an expired grant has nothing left to expire. Credits a later
 * hold release returns to an expired grant are written off the same way.
 */
export async function expirePlanGrants(
  tx: Tx,
  options: { userId?: string; cutoff: Date; limit?: number },
  now = new Date(),
): Promise<number> {
  const conditions = [eq(schema.creditGrant.source, 'plan'), gt(schema.creditGrant.remaining, 0), lte(schema.creditGrant.expiresAt, options.cutoff)];
  if (options.userId) conditions.push(eq(schema.creditGrant.userId, options.userId));
  const query = tx
    .select({
      id: schema.creditGrant.id,
      userId: schema.creditGrant.userId,
      remaining: schema.creditGrant.remaining,
      purchaseId: schema.creditGrant.purchaseId,
      expiresAt: schema.creditGrant.expiresAt,
    })
    .from(schema.creditGrant)
    .where(and(...conditions))
    .orderBy(asc(schema.creditGrant.expiresAt));
  const due = await (options.limit ? query.limit(options.limit) : query).for('update', { skipLocked: true });
  for (const grant of due) {
    await tx.update(schema.creditGrant).set({ remaining: 0 }).where(eq(schema.creditGrant.id, grant.id));
    await tx.insert(schema.creditEntry).values({
      userId: grant.userId,
      delta: -grant.remaining,
      reason: 'expire',
      refId: grant.purchaseId ?? grant.id,
      note: `plan period ended ${grant.expiresAt!.toISOString()}`,
      allocations: [{ grantId: grant.id, source: 'plan', amount: grant.remaining }],
      createdAt: now,
    });
  }
  return due.length;
}

const grantFields = () => ({
  id: schema.creditGrant.id,
  source: schema.creditGrant.source,
  remaining: schema.creditGrant.remaining,
  expiresAt: schema.creditGrant.expiresAt,
  createdAt: schema.creditGrant.createdAt,
  withdrawableAt: schema.creditGrant.withdrawableAt,
});

/**
 * The order every lock on grants takes them in: oldest first, id breaking a
 * tie, as one statement. A transaction that locks all the grants it touches
 * on a user's earned credits in one such pass (`grantsOf`, `lockUserGrants`,
 * `lockGrants`) never deadlocks with another that does the same.
 */
const grantLockOrder = () => [asc(schema.creditGrant.createdAt), asc(schema.creditGrant.id)] as const;

export async function grantsOf(executor: Executor, userId: string, lock: boolean): Promise<SpendableGrant[]> {
  const query = executor
    .select(grantFields())
    .from(schema.creditGrant)
    .where(and(eq(schema.creditGrant.userId, userId), sql`${schema.creditGrant.remaining} > 0`))
    /* A stable order: spendOrder settles ties by id, and callers that walk the rows see the same sequence every time. */
    .orderBy(...grantLockOrder());
  return lock ? query.for('update') : query;
}

/**
 * `grantsOf` locked, together with `extra` of the user's grants that may be
 * empty now (those a hold about to be released or given back draws on), in
 * one pass in the lock order. Returns the grants with credits left, as
 * `grantsOf` does.
 */
export async function lockUserGrants(tx: Tx, userId: string, extra: readonly string[]): Promise<SpendableGrant[]> {
  const ids = [...new Set(extra)];
  if (ids.length === 0) return grantsOf(tx, userId, true);
  const rows = await tx
    .select(grantFields())
    .from(schema.creditGrant)
    .where(and(eq(schema.creditGrant.userId, userId), or(gt(schema.creditGrant.remaining, 0), inArray(schema.creditGrant.id, ids))))
    .orderBy(...grantLockOrder())
    .for('update');
  return rows.filter((grant) => grant.remaining > 0);
}

/** These grants, of any owners, locked in one pass in the lock order. */
export async function lockGrants(tx: Tx, grantIds: readonly string[]) {
  const ids = [...new Set(grantIds)];
  if (ids.length === 0) return [];
  return tx.select().from(schema.creditGrant).where(inArray(schema.creditGrant.id, ids)).orderBy(...grantLockOrder()).for('update');
}

export async function balanceOf(executor: Executor, userId: string, now = new Date()): Promise<number> {
  return availableOf(await grantsOf(executor, userId, false), now);
}

/**
 * Takes credits out of grants (-1) or puts them back (+1). Credits put back
 * into a bounty reward that was taken back (`clawed_back_entry_id`) -- a
 * released payout or deduction hold, a refunded purchase's deduction -- are
 * taken back again in the same transaction (`retakeClawedBack`), so no path
 * makes a clawed-back reward spendable or withdrawable again.
 */
export async function moveGrants(tx: Tx, allocations: readonly Allocation[], direction: -1 | 1, now = new Date()): Promise<void> {
  /* Several grants: locked first in the lock order, not in the order they were spent in. */
  if (new Set(allocations.map((entry) => entry.grantId)).size > 1) await lockGrants(tx, allocations.map((entry) => entry.grantId));
  for (const entry of allocations) {
    if (entry.amount === 0) continue;
    await tx
      .update(schema.creditGrant)
      .set({ remaining: sql`${schema.creditGrant.remaining} + ${direction * entry.amount}` })
      .where(eq(schema.creditGrant.id, entry.grantId));
  }
  if (direction === 1) await retakeClawedBack(tx, allocations.filter((entry) => entry.amount > 0).map((entry) => entry.grantId), now);
}

/** What came back into clawed-back rewards among `grantIds`: taken back as `bounty_reward_clawback` against the same entry. */
async function retakeClawedBack(tx: Tx, grantIds: readonly string[], now: Date): Promise<void> {
  if (grantIds.length === 0) return;
  const clawed = await tx
    .select({ id: schema.creditGrant.id, entryId: schema.creditGrant.clawedBackEntryId })
    .from(schema.creditGrant)
    .where(and(inArray(schema.creditGrant.id, [...new Set(grantIds)]), isNotNull(schema.creditGrant.clawedBackEntryId), gt(schema.creditGrant.remaining, 0)));
  for (const grant of clawed) await takeRemaining(tx, grant.id, grant.entryId!, 'returned after the reward was taken back', now);
}

/**
 * Locks one grant, empties it into a `bounty_reward_clawback` entry naming
 * only it, marks it and counts it on the entry (`clawed_back_credits`). The
 * bounty is not touched here: credits coming back later reach this after
 * their grants are locked, and the bounty is locked before grants
 * (bounty-places.ts lists the lock orders). A caller that holds the bounty
 * (the takeback) or can lock it first (a refund that knows the entry) sets
 * the bounty's `awarded_credits` afterwards with `recountAwarded`; a later
 * retake leaves it for the next recount.
 */
export async function takeRemaining(tx: Tx, grantId: string, entryId: string, note: string | null, now: Date): Promise<number> {
  const [grant] = await tx
    .select({ userId: schema.creditGrant.userId, source: schema.creditGrant.source, remaining: schema.creditGrant.remaining })
    .from(schema.creditGrant)
    .where(eq(schema.creditGrant.id, grantId))
    .for('update');
  if (!grant) return 0;
  await tx.update(schema.creditGrant).set({ remaining: 0, clawedBackEntryId: entryId }).where(eq(schema.creditGrant.id, grantId));
  if (grant.remaining <= 0) return 0;
  await tx.insert(schema.creditEntry).values({
    userId: grant.userId,
    delta: -grant.remaining,
    reason: 'bounty_reward_clawback',
    refId: entryId,
    note,
    allocations: [{ grantId, source: grant.source, amount: grant.remaining }],
    createdAt: now,
  });
  await tx
    .update(schema.bountyEntry)
    .set({ clawedBackCredits: sql`${schema.bountyEntry.clawedBackCredits} + ${grant.remaining}` })
    .where(eq(schema.bountyEntry.id, entryId));
  return grant.remaining;
}

/**
 * What a bounty's awarded entries were paid, less what was taken back from
 * them (docs/design/bounties.md §5.3, §5.4): the figure `awarded_credits`
 * stands for. Null when an awarded entry's reward grant is missing, so the
 * stored figure is kept.
 */
export async function netAwarded(executor: Executor, bountyId: string): Promise<number | null> {
  const [row] = await executor
    .select({
      entries: sql<number>`count(*)::int`,
      grants: sql<number>`count(${schema.creditGrant.id})::int`,
      net: sql<number>`coalesce(sum(${schema.creditGrant.amount} - ${schema.bountyEntry.clawedBackCredits}), 0)::bigint`,
    })
    .from(schema.bountyEntry)
    .leftJoin(schema.creditGrant, eq(schema.creditGrant.id, schema.bountyEntry.awardGrantId))
    .where(and(eq(schema.bountyEntry.bountyId, bountyId), eq(schema.bountyEntry.status, 'awarded')));
  if (!row || Number(row.entries) !== Number(row.grants)) return null;
  return Math.max(Number(row.net), 0);
}

/**
 * Sets the bounty's `awarded_credits` from its entries (`netAwarded`), so
 * what was taken back returns to its budget. The caller holds the bounty's
 * lock (`lockClawedBounties` or the takeback's own).
 */
export async function recountAwarded(tx: Tx, bountyId: string): Promise<void> {
  const net = await netAwarded(tx, bountyId);
  if (net !== null) await tx.update(schema.bounty).set({ awardedCredits: net }).where(eq(schema.bounty.id, bountyId));
}

/**
 * The bounties of the rewards taken back among these grants, locked in id
 * order before the caller locks the grants (the lock order: bounty, then
 * grants). Returns their ids for `recountAwarded`.
 */
export async function lockClawedBounties(tx: Tx, grantIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(grantIds)];
  if (ids.length === 0) return [];
  const rows = await tx
    .selectDistinct({ bountyId: schema.bountyEntry.bountyId })
    .from(schema.creditGrant)
    .innerJoin(schema.bountyEntry, eq(schema.bountyEntry.id, schema.creditGrant.clawedBackEntryId))
    .where(inArray(schema.creditGrant.id, ids));
  const bountyIds = rows.map((row) => row.bountyId).sort();
  if (bountyIds.length) await tx.select({ id: schema.bounty.id }).from(schema.bounty).where(inArray(schema.bounty.id, bountyIds)).orderBy(asc(schema.bounty.id)).for('update');
  return bountyIds;
}

export interface HoldInput {
  userId: string;
  kind: HoldKind;
  amount: number;
  refId: string;
  reeId?: string | null;
  note?: string | null;
  /** `chat_fee`: the query-fee part of an answer, written as `query_fee_paid`; `post_summary` / `post_answer`: a post's summary or paid answer; a video hold's script or export. */
  ledger?: SubLedger;
  /** Only these grants may pay (a payout draws on earned credits alone, 2.3); by default the spendable ones, never earned. */
  sources?: readonly GrantSource[];
  /** Only withdrawable earned grants may pay: paid for and matured (a payout, review H2). */
  withdrawableOnly?: boolean;
  /** Only earned grants a payout could draw on may pay (a Plan or Pack deduction, review B1). */
  deductibleOnly?: boolean;
}

/**
 * Takes `amount` out of the user's grants into a hold and writes the hold
 * entry. Throws `InsufficientCredits` when the balance cannot cover it --
 * nothing is overdrawn.
 */
export async function placeHold(tx: Tx, input: HoldInput, now = new Date()): Promise<string> {
  const sources = input.sources ?? SPENDABLE_SOURCES;
  const grants = (await grantsOf(tx, input.userId, true)).filter(
    (grant) => (!input.withdrawableOnly || isWithdrawable(grant, now)) && (!input.deductibleOnly || isDeductible(grant, now)),
  );
  const allocations = allocate(grants, input.amount, now, sources);
  await moveGrants(tx, allocations, -1);
  const [hold] = await tx
    .insert(schema.creditHold)
    .values({
      userId: input.userId,
      kind: input.kind,
      amount: input.amount,
      allocations,
      refId: input.refId,
      ledger: input.ledger ?? null,
      reeId: input.reeId ?? null,
      createdAt: now,
    })
    .returning({ id: schema.creditHold.id });
  await tx.insert(schema.creditEntry).values({
    userId: input.userId,
    delta: -input.amount,
    reason: reasonsFor(input.kind, input.ledger).hold,
    refId: input.refId,
    reeId: input.reeId ?? null,
    note: input.note ?? null,
    allocations,
    createdAt: now,
  });
  return hold!.id;
}

async function openHold(tx: Tx, holdId: string) {
  const [hold] = await tx
    .select()
    .from(schema.creditHold)
    .where(and(eq(schema.creditHold.id, holdId), eq(schema.creditHold.status, 'held')))
    .for('update');
  return hold ?? null;
}

/** Increase a knowledge reservation to its measured cost before embedding.
 * The caller locks the source first. Allocation and the extra ledger debit
 * are atomic; failure leaves the original reservation intact for refund.
 */
export async function reserveKnowledgeUsage(
  tx: Tx,
  holdId: string,
  actual: number,
  options: { reeId: string | null; note?: string | null },
  now = new Date(),
): Promise<number> {
  if (!Number.isSafeInteger(actual) || actual < 0) throw new Error('invalid knowledge price');
  const hold = await openHold(tx, holdId);
  if (!hold || hold.kind !== 'knowledge') throw new Error('knowledge reservation unavailable');
  const extra = Math.max(0, actual - hold.amount);
  if (extra === 0) return 0;
  const allocations = allocate(await grantsOf(tx, hold.userId, true), extra, now);
  await moveGrants(tx, allocations, -1);
  await tx.update(schema.creditHold).set({ amount: actual, allocations: [...hold.allocations, ...allocations] }).where(eq(schema.creditHold.id, holdId));
  await tx.insert(schema.creditEntry).values({
    userId: hold.userId,
    delta: -extra,
    reason: 'knowledge_hold',
    refId: hold.refId,
    reeId: options.reeId,
    note: options.note ?? null,
    allocations,
    createdAt: now,
  });
  return extra;
}

/**
 * Takes `amount` from the balance as far as it goes and owes the rest: one
 * entry (written even when the balance is empty, so the ledger shows what is
 * owed) and, for the part nothing could cover, a `credit_debt` row the next
 * credits to arrive pay off first (as a refund's shortfall is, 2.3). For
 * costs already incurred, which are never undercounted. Returns what was
 * taken, its allocations, and the debt.
 */
export async function takeOrOwe(
  tx: Tx,
  input: { userId: string; amount: number; reason: CreditEntryReason; refId: string | null; reeId?: string | null; note?: string | null },
  now = new Date(),
): Promise<{ taken: number; owed: number; allocations: Allocation[] }> {
  if (!Number.isSafeInteger(input.amount) || input.amount < 0) throw new Error('invalid charge');
  if (input.amount === 0) return { taken: 0, owed: 0, allocations: [] };
  const grants = await grantsOf(tx, input.userId, true);
  const taken = Math.min(input.amount, availableOf(grants, now));
  const allocations = taken > 0 ? allocate(grants, taken, now) : [];
  await moveGrants(tx, allocations, -1);
  const owed = input.amount - taken;
  await tx.insert(schema.creditEntry).values({
    userId: input.userId,
    delta: -taken,
    reason: input.reason,
    refId: input.refId,
    reeId: input.reeId ?? null,
    note: owed > 0 ? `${input.note ?? ''}${input.note ? ': ' : ''}${owed} owed` : (input.note ?? null),
    allocations,
    createdAt: now,
  });
  if (owed > 0) await tx.insert(schema.creditDebt).values({ userId: input.userId, amount: owed, remaining: owed, createdAt: now });
  return { taken, owed, allocations };
}

/**
 * A knowledge run whose incurred cost is more than its reservation (it ran
 * out of credits after a supplier billed it, or it failed): the cost is the
 * owner's in full. The hold grows by whatever the balance still has
 * (`takeOrOwe`, written as `knowledge_hold`); the rest is owed. Returns the
 * debt. The caller then settles the hold at `actual`.
 */
export async function chargeKnowledgeShortfall(
  tx: Tx,
  holdId: string,
  actual: number,
  options: { reeId: string | null; note?: string | null },
  now = new Date(),
): Promise<number> {
  if (!Number.isSafeInteger(actual) || actual < 0) throw new Error('invalid knowledge price');
  const hold = await openHold(tx, holdId);
  if (!hold || hold.kind !== 'knowledge') throw new Error('knowledge reservation unavailable');
  const need = actual - hold.amount;
  if (need <= 0) return 0;
  const { taken, owed, allocations } = await takeOrOwe(tx, { userId: hold.userId, amount: need, reason: 'knowledge_hold', refId: hold.refId, reeId: options.reeId, note: options.note }, now);
  await tx.update(schema.creditHold).set({ amount: hold.amount + taken, allocations: [...hold.allocations, ...allocations] }).where(eq(schema.creditHold.id, holdId));
  return owed;
}

/**
 * Charges `actual` (capped at what was held) and returns the rest. Always
 * writes the settlement entry -- with delta 0 when the hold was exact -- so
 * the ledger shows a hold and its settlement as a pair.
 */
export async function settleHold(
  tx: Tx,
  holdId: string,
  actual: number,
  options: { reeId?: string | null; note?: string | null; ledger?: SubLedger } = {},
  now = new Date(),
): Promise<{ charged: number; released: number; chargedAllocations: Allocation[] } | null> {
  const hold = await openHold(tx, holdId);
  if (!hold) return null;
  const ledger = options.ledger ?? (hold.ledger as SubLedger | null) ?? undefined;
  const { charged, released } = settlement(hold.amount, actual);
  const returned = releaseFrom(hold.allocations, released);
  await moveGrants(tx, returned, 1, now);
  await tx
    .update(schema.creditHold)
    .set({ status: 'settled', closedAt: now })
    .where(eq(schema.creditHold.id, holdId));
  await tx.insert(schema.creditEntry).values({
    userId: hold.userId,
    delta: released,
    reason: reasonsFor(hold.kind, ledger).settle,
    refId: hold.refId,
    reeId: options.reeId ?? hold.reeId ?? null,
    note: settlementNote(options.note, charged, hold.amount),
    allocations: returned,
    createdAt: now,
  });
  return { charged, released, chargedAllocations: chargedFrom(hold.allocations, released) };
}

/** Returns a whole hold: processing failed, the question went unanswered. */
export async function releaseHold(
  tx: Tx,
  holdId: string,
  options: { reeId?: string | null; note?: string | null; ledger?: SubLedger } = {},
  now = new Date(),
): Promise<number | null> {
  const hold = await openHold(tx, holdId);
  if (!hold) return null;
  const ledger = options.ledger ?? (hold.ledger as SubLedger | null) ?? undefined;
  await moveGrants(tx, hold.allocations, 1, now);
  await tx
    .update(schema.creditHold)
    .set({ status: 'released', closedAt: now })
    .where(eq(schema.creditHold.id, holdId));
  await tx.insert(schema.creditEntry).values({
    userId: hold.userId,
    delta: hold.amount,
    reason: reasonsFor(hold.kind, ledger).release,
    refId: hold.refId,
    reeId: options.reeId ?? hold.reeId ?? null,
    note: options.note ?? null,
    allocations: hold.allocations,
    createdAt: now,
  });
  return hold.amount;
}

/**
 * How much of a charge was paid from money someone paid in (review H2):
 * Plan and Pack grants bought through Paddle, and withdrawable earned
 * grants. Welcome credits, redeemed codes and console grants are free.
 * `invite` is the part of `paid` drawn from invite-funded earned grants and
 * `bounty` the part drawn from bounty-funded ones (a reward, or earnings it
 * paid for); both are kept out of `byPurchase` so the earnings they pay for
 * carry the same mark (the payout funding review tells them from purchased
 * money).
 */
export async function paidShare(
  executor: Executor,
  allocations: readonly Allocation[],
): Promise<{ paid: number; free: number; invite: number; bounty: number; byPurchase: Map<string | null, number> }> {
  const byPurchase = new Map<string | null, number>();
  const ids = [...new Set(allocations.filter((entry) => entry.amount > 0).map((entry) => entry.grantId))];
  if (ids.length === 0) return { paid: 0, free: 0, invite: 0, bounty: 0, byPurchase };
  const rows = await executor
    .select({
      id: schema.creditGrant.id,
      source: schema.creditGrant.source,
      purchaseId: schema.creditGrant.purchaseId,
      withdrawableAt: schema.creditGrant.withdrawableAt,
      fundingPurchaseId: schema.creditGrant.fundingPurchaseId,
      inviteFunded: schema.creditGrant.inviteFunded,
      bountyFunded: schema.creditGrant.bountyFunded,
      convertedPaid: schema.creditGrant.convertedPaid,
    })
    .from(schema.creditGrant)
    .where(inArray(schema.creditGrant.id, ids));
  const inviteFunded = new Set(rows.filter((row) => row.inviteFunded && grantIsPaid(row)).map((row) => row.id));
  const bountyFunded = new Set(rows.filter((row) => row.bountyFunded && grantIsPaid(row)).map((row) => row.id));
  /* The purchase each paying grant traces back to: its own for a Plan or Pack, the one that funded it for earned credits. */
  const funding = new Map(rows.filter(grantIsPaid).map((row) => [row.id, row.source === 'earned' || row.convertedPaid ? row.fundingPurchaseId : row.purchaseId]));
  let paid = 0;
  let free = 0;
  let invite = 0;
  let bounty = 0;
  for (const entry of allocations) {
    if (!funding.has(entry.grantId)) {
      free += entry.amount;
      continue;
    }
    paid += entry.amount;
    if (inviteFunded.has(entry.grantId)) {
      invite += entry.amount;
      continue;
    }
    if (bountyFunded.has(entry.grantId)) {
      bounty += entry.amount;
      continue;
    }
    const key = funding.get(entry.grantId) ?? null;
    byPurchase.set(key, (byPurchase.get(key) ?? 0) + entry.amount);
  }
  return { paid, free, invite, bounty, byPurchase };
}

/**
 * A settled query fee credited to the Ree's owner (answer.ts), as earned
 * credits: one grant per paying purchase, withdrawable after the maturity
 * period, so a refund of one voids only what it paid for while it has not
 * matured; one each for the parts paid from invite-funded and from
 * bounty-funded credits, withdrawable on the same terms and marked for the
 * payout review; one for the part paid
 * from free credits, never withdrawable (review H2). An open refund debt of
 * the owner's is paid from it first (`addGrant`).
 */
export async function creditQueryFee(
  tx: Tx,
  input: { ownerId: string; reeId: string; reeName: string; replyId: string; allocations: readonly Allocation[] },
  now = new Date(),
): Promise<void> {
  const share = await paidShare(tx, input.allocations);
  const matures = new Date(now.getTime() + EARNED_MATURITY_DAYS * 86_400_000);
  const credit = (amount: number, withdrawableAt: Date | null, note: string, fundingPurchaseId: string | null, funded: { inviteFunded?: boolean; bountyFunded?: boolean } = {}) =>
    addGrant(tx, { userId: input.ownerId, source: 'earned', amount, reason: 'query_fee_earned', refId: input.replyId, reeId: input.reeId, note, withdrawableAt, fundingPurchaseId, ...funded }, now);
  for (const [purchaseId, amount] of share.byPurchase) if (amount > 0) await credit(amount, matures, input.reeName, purchaseId);
  if (share.invite > 0) await credit(share.invite, matures, `${input.reeName} · invitation credits`, null, { inviteFunded: true });
  if (share.bounty > 0) await credit(share.bounty, matures, `${input.reeName} · bounty reward credits`, null, { bountyFunded: true });
  if (share.free > 0) await credit(share.free, null, `${input.reeName} · free credits, not withdrawable`, null);
}

/**
 * Takes back what is left of an entry's bounty reward (docs/design/bounties.md
 * §5.4) and marks the grant, so credits that come back into it later are
 * taken back too (`moveGrants`). Only that one grant: it must be the
 * entry's own reward, bounty-funded and its winner's. What was already
 * spent, converted or withdrawn is not pursued; what a payout holds is the
 * caller's to release first. Returns what it took; again, it takes nothing.
 */
export async function clawBackGrant(tx: Tx, grantId: string, entryId: string, note: string | null = null, now = new Date()): Promise<number> {
  /* Grant before entry, the order `moveGrants` → `takeRemaining` locks them in, so a clawback and a release into the same grant never deadlock. */
  const [grant] = await tx
    .select({ userId: schema.creditGrant.userId, bountyFunded: schema.creditGrant.bountyFunded, source: schema.creditGrant.source })
    .from(schema.creditGrant)
    .where(eq(schema.creditGrant.id, grantId))
    .for('update');
  const [entry] = await tx
    .select({ userId: schema.bountyEntry.userId, grantId: schema.bountyEntry.awardGrantId })
    .from(schema.bountyEntry)
    .where(eq(schema.bountyEntry.id, entryId))
    .for('update');
  if (!entry || entry.grantId !== grantId || !grant || !grant.bountyFunded || grant.source !== 'earned' || grant.userId !== entry.userId) {
    throw new Error('clawBackGrant: not this entry’s bounty reward');
  }
  return takeRemaining(tx, grantId, entryId, note, now);
}

function grantIsPaid(grant: { source: GrantSource; purchaseId: string | null; withdrawableAt: Date | null; convertedPaid?: boolean }): boolean {
  if (!(PAYING_GRANT_SOURCES as readonly GrantSource[]).includes(grant.source)) return false;
  return grant.source === 'earned' ? grant.withdrawableAt !== null : grant.purchaseId !== null || grant.convertedPaid === true;
}

/** The open hold for a reference (a knowledge row being processed), if any. */
/**
 * Chat holds the last release left open (review S4): migration 0070 refuses
 * to run while one is held, but in the minutes between the migration and
 * the new deployment taking traffic the old one may still place one, and
 * nothing settles it any more. Released in full under its sub-ledger's
 * reasons once older than `staleMs` (far past the old chat route's 300
 * seconds). Run by the posts cron; keep it for one release cycle after
 * 0070 is live, then delete it with its REASONS entries.
 */
export async function releaseLegacyChatHolds(now = new Date(), staleMs = 10 * 60_000, limit = 100): Promise<number> {
  const stale = await db()
    .select({ id: schema.creditHold.id })
    .from(schema.creditHold)
    .where(and(eq(schema.creditHold.kind, 'chat'), eq(schema.creditHold.status, 'held'), lt(schema.creditHold.createdAt, new Date(now.getTime() - staleMs))))
    .orderBy(asc(schema.creditHold.createdAt))
    .limit(limit);
  let released = 0;
  for (const hold of stale) {
    const given = await db().transaction((tx) => releaseHold(tx, hold.id, { note: 'released: the answer never finished' }, now));
    if (given !== null) released += 1;
  }
  return released;
}

export async function heldFor(executor: Executor, refId: string, kind: HoldKind): Promise<string | null> {
  const [hold] = await executor
    .select({ id: schema.creditHold.id })
    .from(schema.creditHold)
    .where(and(eq(schema.creditHold.refId, refId), eq(schema.creditHold.kind, kind), eq(schema.creditHold.status, 'held')))
    .limit(1);
  return hold?.id ?? null;
}

export async function entriesFor(executor: Executor, refIds: string[]) {
  if (refIds.length === 0) return [];
  return executor
    .select()
    .from(schema.creditEntry)
    .where(inArray(schema.creditEntry.refId, refIds))
    .orderBy(schema.creditEntry.createdAt);
}
