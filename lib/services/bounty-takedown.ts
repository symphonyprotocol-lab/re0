/**
 * Taking back a bounty reward (docs/design/bounties.md §5.4): after a
 * takedown for a violation (A), or when one person won one bounty twice
 * through several accounts (B). The account is barred from bounties, and
 * until that is lifted it can't request a payout and none of its payouts is
 * approved. A payout request waiting for review is rejected, and an approved
 * one whose hold draws on the reward is failed, each hold released back to
 * the balance whole; an approved payout drawing only on other earnings stays
 * for an administrator to record as paid or failed. Then everything left in
 * the reward's own grant is taken back, and the bounty's `awarded_credits` is
 * set again from its entries, so what came back returns to its budget. What
 * was paid out, converted to Pack credits (O18) or spent on re0 is not
 * pursued, and the owner's other earnings stay in the balance.
 *
 * Takedowns for any other reason take nothing back and bar nobody.
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { parseAdminReason } from '@/lib/domain/adjustments';
import { isUuid } from '@/lib/domain/list';
import type { BountyText } from '@/lib/domain/bounty';
import { db, schema, type Executor, type Tx } from '@/lib/infra/db';
import { AdminInputError, assertConsole, audit, type Administrator } from '@/lib/services/admin';
import { writeBan, settleBan } from '@/lib/services/bounty-bans';
import { clawBackReward } from '@/lib/services/bounty-ledger';
import { recountAwarded } from '@/lib/services/credits';
import { actingAdministrator, lockEntry, noticeHead } from '@/lib/services/bounty-places';

const { bounty, bountyEntry, creditGrant, creditHold, creditEntry, payout } = schema;

/** The categories of a winner's takedown (§5.4 A): a violation takes the reward back, any other reason does not. */
export const TAKEDOWN_CATEGORIES = ['violation', 'other'] as const;
export type TakedownCategory = (typeof TAKEDOWN_CATEGORIES)[number];

export interface WonEntry {
  entryId: string;
  bountyId: string;
  userId: string;
  grantId: string;
  title: BountyText;
  awardedAt: Date | null;
  keepPublicUntil: Date | null;
}

/** The Ree's paid bounty entry, if it won one (a Ree wins at most one, Q6). */
export async function wonEntryOf(executor: Executor, reeId: string): Promise<WonEntry | null> {
  const [row] = await executor
    .select({ entryId: bountyEntry.id, bountyId: bountyEntry.bountyId, userId: bountyEntry.userId, grantId: bountyEntry.awardGrantId, title: bounty.title, awardedAt: bountyEntry.awardedAt, keepPublicUntil: bountyEntry.keepPublicUntil })
    .from(bountyEntry)
    .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
    .where(and(eq(bountyEntry.reeId, reeId), eq(bountyEntry.status, 'awarded')))
    .orderBy(desc(bountyEntry.awardedAt))
    .limit(1);
  return row?.grantId ? { ...row, grantId: row.grantId } : null;
}

/** What a reward's grant went to so far, as the takedown dialog lists it. */
export interface RewardStanding {
  reward: number;
  /** Still in the grant, not held by anything. */
  remaining: number;
  /** Held by open payout requests (waiting for review, or approved and drawing on this reward): rejected or failed first, then taken back. */
  inPayouts: number;
  payouts: { id: string; status: 'pending' | 'approved'; credits: number }[];
  /** Withdrawn: paid out by PayPal. Not pursued. */
  paidOut: number;
  /** Turned into Pack credits (O18). Not pursued. */
  converted: number;
  /** Taken back already. */
  clawedBack: number;
  /** What a violation takedown takes back now: `remaining + inPayouts`. */
  reclaim: number;
}

/** What the console's takedown dialog shows for a Ree that won a bounty; null for any other Ree. */
export interface TakedownContext {
  title: BountyText;
  keepPublicUntil: Date | null;
  standing: RewardStanding;
}

export async function takedownContext(administrator: Administrator, reeId: string): Promise<TakedownContext | null> {
  assertConsole(administrator);
  if (!isUuid(reeId)) return null;
  const won = await wonEntryOf(db(), reeId);
  const standing = won ? await rewardStanding(db(), won.entryId) : null;
  return won && standing ? { title: won.title, keepPublicUntil: won.keepPublicUntil, standing } : null;
}

/** The open payout requests whose hold draws on this grant. */
async function openPayoutsOn(executor: Executor, grantId: string) {
  return executor
    .select({ id: payout.id, status: payout.status, credits: payout.credits, holdId: payout.holdId, userId: payout.userId, part: sql<number>`(select coalesce(sum((a->>'amount')::bigint), 0) from jsonb_array_elements(${creditHold.allocations}) a where a->>'grantId' = ${grantId})::bigint` })
    .from(payout)
    .innerJoin(creditHold, eq(creditHold.id, payout.holdId))
    .where(and(inArray(payout.status, ['pending', 'approved']), eq(creditHold.status, 'held'), sql`${creditHold.allocations} @> ${JSON.stringify([{ grantId }])}::jsonb`));
}

/** Where an entry's reward stands now (§5.4): what is left, what payouts hold, what was paid out or converted. */
export async function rewardStanding(executor: Executor, entryId: string): Promise<RewardStanding | null> {
  const [entry] = await executor.select({ grantId: bountyEntry.awardGrantId, clawedBack: bountyEntry.clawedBackCredits }).from(bountyEntry).where(eq(bountyEntry.id, entryId));
  if (!entry?.grantId) return null;
  const grantId = entry.grantId;
  const [grant] = await executor.select({ amount: creditGrant.amount, remaining: creditGrant.remaining }).from(creditGrant).where(eq(creditGrant.id, grantId));
  if (!grant) return null;
  const open = await openPayoutsOn(executor, grantId);
  const part = (allocations: unknown) => sql<number>`(select coalesce(sum((a->>'amount')::bigint), 0) from jsonb_array_elements(${allocations}) a where a->>'grantId' = ${grantId})::bigint`;
  const [paid] = await executor
    .select({ n: sql<number>`coalesce(sum(${part(creditHold.allocations)}), 0)::bigint` })
    .from(payout)
    .innerJoin(creditHold, eq(creditHold.id, payout.holdId))
    .where(and(eq(payout.status, 'paid'), sql`${creditHold.allocations} @> ${JSON.stringify([{ grantId }])}::jsonb`));
  const [converted] = await executor
    .select({ n: sql<number>`coalesce(sum(${part(creditEntry.allocations)}), 0)::bigint` })
    .from(creditEntry)
    .where(and(eq(creditEntry.reason, 'earned_convert'), sql`${creditEntry.allocations} @> ${JSON.stringify([{ grantId }])}::jsonb`));
  const inPayouts = open.reduce((sum, row) => sum + Number(row.part), 0);
  return {
    reward: grant.amount,
    remaining: grant.remaining,
    inPayouts,
    payouts: open.map((row) => ({ id: row.id, status: row.status as 'pending' | 'approved', credits: row.credits })),
    paidOut: Number(paid?.n ?? 0),
    converted: Math.abs(Number(converted?.n ?? 0)),
    clawedBack: entry.clawedBack,
    reclaim: grant.remaining + inPayouts,
  };
}

/** Whether the reward was taken back already. Stable while the caller holds the entry's lock: both takebacks take it first. */
async function takenBack(executor: Executor, grantId: string): Promise<boolean> {
  const [grant] = await executor.select({ clawedBackEntryId: creditGrant.clawedBackEntryId }).from(creditGrant).where(eq(creditGrant.id, grantId));
  return Boolean(grant?.clawedBackEntryId);
}

/**
 * Bars the account (bounty-bans.ts `writeBan`): its payout requests waiting
 * for review are rejected, and an approved one whose hold draws on this
 * reward is failed, their holds released back to the balance; approved
 * payouts drawing only on other earnings stay for an administrator. Then
 * what is left of the reward is taken back, the part those payouts held
 * included, and the bounty's `awarded_credits` is set again from its
 * entries (credits.ts `recountAwarded`). The caller holds the bounty's lock,
 * then the entry's. The ban takes the account's payout lock first, so a
 * payout request runs wholly before or after this one; then the open payout
 * rows, then, in one pass, the reward's grant and every grant the released
 * holds give back to (credits.ts `lockGrants`). A reward taken back already
 * has nothing left to take: the bar is written, and a payout still holding
 * part of it is failed (what comes back is taken back again).
 */
async function takeBack(tx: Tx, administratorId: string, won: Pick<WonEntry, 'entryId' | 'bountyId' | 'userId' | 'grantId'>, why: 'violation' | 'multi_account', reason: string, now: Date) {
  const already = await takenBack(tx, won.grantId);
  const { payoutsReleased } = await writeBan(tx, { userId: won.userId, reason: why, entryId: won.entryId, createdBy: administratorId, note: reason }, now, { alsoLock: [won.grantId], failHolding: won.grantId });
  const before = await rewardStanding(tx, won.entryId);
  const reclaimed = already ? 0 : await clawBackReward(tx, won.entryId, why === 'violation' ? 'taken down for a violation' : 'a second reward in one bounty', now);
  /* Taken back before: a payout failed above may have brought some of it back, taken back again on the entry only. */
  if (already) await recountAwarded(tx, won.bountyId);
  return { reclaimed, payoutsReleased, paidOut: before?.paidOut ?? 0, converted: before?.converted ?? 0 };
}

/**
 * A winner's takedown, inside `takeDownRee`'s transaction (which holds the
 * bounty's lock, then the Ree's): `violation` takes back what is left of the
 * reward and bars the account (audited `bounty.takedown_clawback`), `other`
 * takes nothing (`bounty.takedown_keep`). Returns the takedown notice's
 * extra params (§10.1) and the account to settle once it commits.
 */
export async function takedownWinner(tx: Tx, administratorId: string, won: WonEntry, category: TakedownCategory, reason: string, now: Date): Promise<{ params: Record<string, string | number | null>; banned: string | null }> {
  await tx.select({ id: bountyEntry.id }).from(bountyEntry).where(eq(bountyEntry.id, won.entryId)).for('update');
  const head = { ...noticeHead({ id: won.bountyId, title: won.title }) };
  if (category === 'other') {
    await audit(tx, { administratorId, action: 'bounty.takedown_keep', target: won.bountyId, before: { entry: won.entryId }, after: { category, reason } });
    return { params: { ...head, bountyClawback: null }, banned: null };
  }
  const result = await takeBack(tx, administratorId, won, 'violation', reason, now);
  await audit(tx, { administratorId, action: 'bounty.takedown_clawback', target: won.bountyId, before: { entry: won.entryId, paidOut: result.paidOut, converted: result.converted }, after: { category, reason, reclaimed: result.reclaimed, payoutsReleased: result.payoutsReleased } });
  return { params: { ...head, bountyClawback: result.reclaimed, paidOut: result.paidOut, payoutRejected: result.payoutsReleased > 0 ? 1 : 0 }, banned: won.userId };
}

/* ------------------------------------------------- one person, two rewards */

export interface PayoutReward {
  entryId: string;
  bountyId: string;
  title: BountyText;
  ree: string;
  reward: number;
  /** How much of this payout request this reward makes up. */
  inPayout: number;
  awardedAt: Date | null;
  clawedBack: number;
  banned: boolean;
}

/** The bounty rewards a payout request draws on (§5.2: "其中 n 来自悬赏「…」"), for its review page. */
export async function payoutRewards(payoutId: string): Promise<PayoutReward[]> {
  const [row] = await db().select({ allocations: creditHold.allocations }).from(payout).innerJoin(creditHold, eq(creditHold.id, payout.holdId)).where(eq(payout.id, payoutId));
  if (!row) return [];
  const byGrant = new Map<string, number>();
  for (const allocation of row.allocations) byGrant.set(allocation.grantId, (byGrant.get(allocation.grantId) ?? 0) + allocation.amount);
  if (byGrant.size === 0) return [];
  const entries = await db()
    .select({ entryId: bountyEntry.id, bountyId: bountyEntry.bountyId, title: bounty.title, ree: schema.ree.name, reward: bounty.rewardCredits, grantId: bountyEntry.awardGrantId, awardedAt: bountyEntry.awardedAt, clawedBack: bountyEntry.clawedBackCredits, banned: schema.bountyBan.userId })
    .from(bountyEntry)
    .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
    .innerJoin(schema.ree, eq(schema.ree.id, bountyEntry.reeId))
    .leftJoin(schema.bountyBan, eq(schema.bountyBan.userId, bountyEntry.userId))
    .where(inArray(bountyEntry.awardGrantId, [...byGrant.keys()]));
  return entries.map(({ grantId, banned, ...entry }) => ({ ...entry, inPayout: byGrant.get(grantId!) ?? 0, banned: banned !== null }));
}

/**
 * §5.4 B: a reward found to be one person's second in one bounty, through
 * another account. The payout requests holding it are rejected (pending) or
 * failed (approved), what is left of it is taken back, and the account is
 * barred (`multi_account`); audited
 * `bounty.duplicate_clawback`. How the accounts were matched is the
 * administrator's call, recorded in the reason (3–300 characters).
 */
export async function clawBackDuplicate(administratorId: string, entryId: string, rawReason: unknown, now = new Date()): Promise<{ reclaimed: number; payoutsReleased: number }> {
  const reason = parseAdminReason(rawReason);
  if (!reason) throw new AdminInputError('reason');
  const result = await db().transaction(async (tx) => {
    await actingAdministrator(tx, administratorId);
    const locked = await lockEntry(tx, entryId);
    if (!locked) throw new AdminInputError('not_found');
    const { entry, row } = locked;
    if (entry.status !== 'awarded' || !entry.awardGrantId) throw new AdminInputError('stale');
    if (await takenBack(tx, entry.awardGrantId)) throw new AdminInputError('stale');
    const done = await takeBack(tx, administratorId, { entryId: entry.id, bountyId: entry.bountyId, userId: entry.userId, grantId: entry.awardGrantId }, 'multi_account', reason, now);
    await audit(tx, { administratorId, action: 'bounty.duplicate_clawback', target: row.id, before: { entry: entry.id, user: entry.userId, paidOut: done.paidOut }, after: { reason, reclaimed: done.reclaimed, payoutsReleased: done.payoutsReleased } });
    return { reclaimed: done.reclaimed, payoutsReleased: done.payoutsReleased, userId: entry.userId };
  });
  await settleBan(result.userId, now);
  return { reclaimed: result.reclaimed, payoutsReleased: result.payoutsReleased };
}
