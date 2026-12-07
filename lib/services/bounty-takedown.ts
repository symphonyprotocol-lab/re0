/**
 * Taking back a bounty reward (docs/design/bounties.md §5.4): after a
 * takedown for a violation (A), or when one person won one bounty twice
 * through several accounts (B). Only the reward's own grant, only what has
 * not been withdrawn: a payout request not paid yet that holds part of it is
 * rejected (pending) or failed (approved) first, its whole hold released,
 * and then everything left in the grant is taken back. What was paid out,
 * converted to Pack credits (O18) or spent on re0 is not pursued, and the
 * owner's other earnings are not touched. The account is barred from
 * bounties.
 *
 * Takedowns for any other reason take nothing back and bar nobody.
 */
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { parseAdminReason } from '@/lib/domain/adjustments';
import { isUuid } from '@/lib/domain/list';
import type { BountyText } from '@/lib/domain/bounty';
import { db, schema, type Executor, type Tx } from '@/lib/infra/db';
import { AdminInputError, assertConsole, audit, type Administrator } from '@/lib/services/admin';
import { writeBan, settleBan } from '@/lib/services/bounty-bans';
import { clawBackReward } from '@/lib/services/bounty-ledger';
import { actingAdministrator, lockEntry, noticeHead } from '@/lib/services/bounty-places';
import { lockGrants, releaseHold } from '@/lib/services/credits';
import { lockPayoutsOf, type PayoutRow } from '@/lib/services/payouts';
import { notify } from '@/lib/services/notices';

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
  /** Held by payout requests not paid yet: rejected first, then taken back. */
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

/**
 * Rejects (pending) or fails (approved) these payout requests, locked by the
 * caller, releasing each whole hold back to the grants it came from; each is
 * audited and its owner told why. Returns how many there were.
 */
async function releasePayouts(tx: Tx, administratorId: string, rows: PayoutRow[], reason: string, now: Date): Promise<number> {
  let released = 0;
  for (const row of rows) {
    if ((row.status !== 'pending' && row.status !== 'approved') || !row.holdId) continue;
    await releaseHold(tx, row.holdId, { note: `${row.status === 'pending' ? 'rejected' : 'failed'} · ${reason}` }, now);
    const status = row.status === 'pending' ? ('rejected' as const) : ('failed' as const);
    await tx
      .update(payout)
      .set(status === 'rejected' ? { status, reviewNote: reason, reviewedBy: administratorId, reviewedAt: now, resolvedBy: administratorId, resolvedAt: now } : { status, failureReason: reason, reviewNote: reason, resolvedBy: administratorId, resolvedAt: now })
      .where(eq(payout.id, row.id));
    await audit(tx, {
      administratorId,
      action: status === 'rejected' ? 'payout.rejected' : 'payout.failed',
      target: row.id,
      before: { status: row.status, user: row.userId, credits: row.credits },
      after: { status, note: reason, released: row.credits, bountyReward: true },
    });
    await notify(tx, { userId: row.userId, kind: 'payout', text: reason, params: { status, credits: row.credits }, refId: row.id });
    released += 1;
  }
  return released;
}

/** Whether the reward was taken back already. Stable while the caller holds the entry's lock: both takebacks take it first. */
async function takenBack(executor: Executor, grantId: string): Promise<boolean> {
  const [grant] = await executor.select({ clawedBackEntryId: creditGrant.clawedBackEntryId }).from(creditGrant).where(eq(creditGrant.id, grantId));
  return Boolean(grant?.clawedBackEntryId);
}

/**
 * Releases the payouts holding the reward, takes back what is left, bars the
 * account. The caller holds the entry's lock. The account's payout lock is
 * taken first, so a payout request runs wholly before or after this one; then
 * the open payouts on the reward, then, in one pass, the reward's grant and
 * every grant their holds give back to (credits.ts `lockGrants`). A reward
 * taken back already has nothing left to take: only the bar is written.
 */
async function takeBack(tx: Tx, administratorId: string, won: Pick<WonEntry, 'entryId' | 'userId' | 'grantId'>, why: 'violation' | 'multi_account', reason: string, now: Date) {
  const ban = { userId: won.userId, reason: why, entryId: won.entryId, createdBy: administratorId };
  if (await takenBack(tx, won.grantId)) {
    const before = await rewardStanding(tx, won.entryId);
    await writeBan(tx, ban, now);
    return { reclaimed: 0, payoutsReleased: 0, paidOut: before?.paidOut ?? 0, converted: before?.converted ?? 0 };
  }
  await lockPayoutsOf(tx, won.userId);
  const open = await openPayoutsOn(tx, won.grantId);
  const rows = open.length ? await tx.select().from(payout).where(inArray(payout.id, open.map((item) => item.id))).orderBy(asc(payout.id)).for('update') : [];
  const holdIds = rows.map((row) => row.holdId).filter((id): id is string => id !== null);
  const holds = holdIds.length ? await tx.select({ allocations: creditHold.allocations }).from(creditHold).where(inArray(creditHold.id, holdIds)) : [];
  await lockGrants(tx, [won.grantId, ...holds.flatMap((hold) => hold.allocations.map((entry) => entry.grantId))]);
  const before = await rewardStanding(tx, won.entryId);
  const payoutsReleased = await releasePayouts(tx, administratorId, rows, reason, now);
  const reclaimed = await clawBackReward(tx, won.entryId, why === 'violation' ? 'taken down for a violation' : 'a second reward in one bounty', now);
  await writeBan(tx, ban, now);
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
 * another account. The payout requests holding it are rejected, what is left
 * of it is taken back, and the account is barred (`multi_account`); audited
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
    const done = await takeBack(tx, administratorId, { entryId: entry.id, userId: entry.userId, grantId: entry.awardGrantId }, 'multi_account', reason, now);
    await audit(tx, { administratorId, action: 'bounty.duplicate_clawback', target: row.id, before: { entry: entry.id, user: entry.userId, paidOut: done.paidOut }, after: { reason, reclaimed: done.reclaimed, payoutsReleased: done.payoutsReleased } });
    return { reclaimed: done.reclaimed, payoutsReleased: done.payoutsReleased, userId: entry.userId };
  });
  await settleBan(result.userId, now);
  return { reclaimed: result.reclaimed, payoutsReleased: result.payoutsReleased };
}
