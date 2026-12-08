/**
 * Manual PayPal payouts against the database (rebuild-proposal.md 2.3, 2.5
 * "提现审核" / "提现记录", 8.4 step 6). The user sets a PayPal address after
 * identity verification and requests earned credits, which are held at once
 * (`payout_hold`, earned grants only); an administrator approves or rejects
 * (rejection releases: `payout_release`), sends the money in PayPal outside
 * this system, then records the transfer id and the amount that arrived
 * (the hold is settled in full: `payout_paid`, the shortfall is the fee) or
 * marks it failed (released once). No PayPal API is called.
 *
 * Each step takes the payout row `FOR UPDATE` and acts only from the status
 * it expects, so two administrators pressing at once decide it once; the
 * audit row and the user's notice are written in the same transaction.
 */
import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { parseAdminReason } from '@/lib/domain/adjustments';
import { CREDITS_PER_CENT, FINANCE_SERIES, financeRange, financeUnit, type FinanceSeries, type FinanceTrend } from '@/lib/domain/admin-finance';
import type { PayoutHistoryView, PayoutQueueView } from '@/lib/domain/admin-lists';
import { kycState, type KycState } from '@/lib/domain/kyc';
import { clampPage, isUuid, likePattern, type ListResult } from '@/lib/domain/list';
import {
  canMove,
  formatCentsUsd,
  formatCreditsUsd,
  normalizePaypalEmail,
  OPEN_PAYOUT_STATUSES,
  parsePaidAmount,
  parsePayoutCredits,
  parseTransferId,
  payoutStage,
  paypalHoldUntil,
  releasesHold,
  STAGE_REFUSALS,
  type PayoutStage,
  type PayoutStatus,
} from '@/lib/domain/payouts';
import type { UserRole } from '@/lib/domain/roles';
import { isWithdrawable } from '@/lib/domain/credits';
import { banBlocksPayouts } from '@/lib/domain/bounty';
import { db, schema, type Executor, type Tx } from '@/lib/infra/db';
import { AdminInputError, audit } from '@/lib/services/admin';
import { bucketStart, trendOf } from '@/lib/services/admin-finance';
import { effectivePayoutMinimum } from '@/lib/services/payout-minimum';
import { grantsOf, lockGrants, placeHold, releaseHold, settleHold } from '@/lib/services/credits';
import { latestKyc } from '@/lib/services/kyc';
import { notify } from '@/lib/services/notices';

export type PayoutRow = typeof schema.payout.$inferSelect;

/** A refusal on the user's side, answered as `{ error: code }`. */
export class PayoutRefused extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'PayoutRefused';
  }
}

/**
 * Earned credits not yet spent or held that a payout may draw on: paid for
 * by the askers (not from free credits) and past `EARNED_MATURITY_DAYS`
 * (review H2). The most a payout may ask for.
 */
export async function withdrawable(executor: Executor, userId: string, lock = false, now = new Date()): Promise<number> {
  const grants = await grantsOf(executor, userId, lock);
  return grants.filter((grant) => isWithdrawable(grant, now)).reduce((sum, grant) => sum + grant.remaining, 0);
}

/**
 * The per-account lock a payout request takes first, and a bounty ban that
 * stops payouts (a takeback writes one) before it looks for the account's
 * open payouts: the two run one after the other (bounty-places.ts lists the
 * lock orders).
 */
export async function lockPayoutsOf(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`payout:${userId}`}))`);
}

/**
 * Whether the account has a bounty ban that stops its payouts (`violation`
 * or `multi_account`, docs/design/bounties.md §5.4). A payout request reads
 * it under the payout lock, which a ban takes before it is written, so a
 * request either sees the ban or is there for the ban to reject.
 */
export async function payoutsBlocked(executor: Executor, userId: string): Promise<boolean> {
  const [row] = await executor.select({ reason: schema.bountyBan.reason }).from(schema.bountyBan).where(eq(schema.bountyBan.userId, userId)).limit(1);
  return banBlocksPayouts(row?.reason);
}

/**
 * A bounty ban that stops payouts, inside the ban's transaction (§5.4 C):
 * the account's payout lock, then its open payouts (`pending` and
 * `approved`, the rows an approval or a payment takes first), then in one
 * pass the grants the released holds draw on with `alsoLock` (a reward being
 * taken back). Every `pending` payout is rejected with `note`. An `approved`
 * one whose hold draws on `failHolding` (the reward being taken back) is
 * failed with `note`, so no part of that reward is paid out; any other
 * `approved` payout is left as it is: its transfer may have gone already,
 * and an administrator still records it as paid or failed by hand. Each
 * released hold goes back to the balance whole, audited, and its owner is
 * told why. Returns how many were rejected or failed.
 */
export async function releasePayoutsForBan(
  tx: Tx,
  input: { userId: string; administratorId: string; note: string; alsoLock?: readonly string[]; failHolding?: string },
  now: Date,
): Promise<number> {
  await lockPayoutsOf(tx, input.userId);
  const rows = await tx
    .select()
    .from(schema.payout)
    .where(and(eq(schema.payout.userId, input.userId), inArray(schema.payout.status, ['pending', 'approved'])))
    .orderBy(asc(schema.payout.id))
    .for('update');
  const holdIds = rows.map((row) => row.holdId).filter((id): id is string => id !== null);
  const holds = holdIds.length ? await tx.select({ id: schema.creditHold.id, allocations: schema.creditHold.allocations }).from(schema.creditHold).where(inArray(schema.creditHold.id, holdIds)) : [];
  const allocationsOf = new Map(holds.map((hold) => [hold.id, hold.allocations]));
  const drawsOnReward = (row: PayoutRow) => Boolean(input.failHolding && row.holdId && allocationsOf.get(row.holdId)?.some((entry) => entry.grantId === input.failHolding && entry.amount > 0));
  const released = rows.filter((row) => row.status === 'pending' || drawsOnReward(row));
  await lockGrants(tx, [...(input.alsoLock ?? []), ...released.flatMap((row) => (row.holdId ? (allocationsOf.get(row.holdId) ?? []) : []).map((entry) => entry.grantId))]);
  const note = input.note;
  for (const row of released) {
    const status = row.status === 'pending' ? ('rejected' as const) : ('failed' as const);
    if (row.holdId) await releaseHold(tx, row.holdId, { note: `${status} · ${note}` }, now);
    await tx
      .update(schema.payout)
      .set(
        status === 'rejected'
          ? { status, reviewNote: note, reviewedBy: input.administratorId, reviewedAt: now, resolvedBy: input.administratorId, resolvedAt: now }
          : { status, failureReason: note, resolvedBy: input.administratorId, resolvedAt: now },
      )
      .where(eq(schema.payout.id, row.id));
    await audit(tx, {
      administratorId: input.administratorId,
      action: status === 'rejected' ? 'payout.rejected' : 'payout.failed',
      target: row.id,
      before: { status: row.status, user: row.userId, credits: row.credits },
      after: status === 'rejected' ? { status, note, released: row.credits, bountyBan: true } : { status, reason: note, released: row.credits, bountyBan: true, rewardTakenBack: true },
    });
    await notify(tx, { userId: row.userId, kind: 'payout', text: note, params: { status, credits: row.credits, bountyBanned: 1 }, refId: row.id });
  }
  return released.length;
}

/**
 * Whether a payout's hold draws on a bounty reward that was taken back
 * (`clawed_back_entry_id`), with those grants locked: such a payout is never
 * recorded as paid, only failed (its credits are then taken back again).
 */
async function drawsOnClawedBack(tx: Tx, holdId: string | null): Promise<boolean> {
  if (!holdId) return false;
  const [hold] = await tx.select({ allocations: schema.creditHold.allocations }).from(schema.creditHold).where(eq(schema.creditHold.id, holdId)).for('update');
  const grants = await lockGrants(tx, (hold?.allocations ?? []).filter((entry) => entry.amount > 0).map((entry) => entry.grantId));
  return grants.some((grant) => grant.clawedBackEntryId !== null);
}

/**
 * The earned credits a payout cannot draw on yet, for the earnings card:
 * paid-for earnings still in their maturity period (and when the next of
 * them matures), and earnings paid from free credits, which never can be.
 */
export async function earnedBreakdown(executor: Executor, userId: string, now = new Date()): Promise<{ maturing: number; locked: number; nextMaturesAt: Date | null; nextMaturing: number }> {
  const grants = (await grantsOf(executor, userId, false)).filter((grant) => grant.source === 'earned');
  const pending = grants.filter((grant) => grant.withdrawableAt && grant.withdrawableAt.getTime() > now.getTime());
  const next = pending.reduce<Date | null>((soonest, grant) => (!soonest || grant.withdrawableAt!.getTime() < soonest.getTime() ? grant.withdrawableAt! : soonest), null);
  /* Grants maturing on the same calendar day show as one amount. */
  const sameDay = (date: Date) => next !== null && date.toISOString().slice(0, 10) === next.toISOString().slice(0, 10);
  return {
    maturing: pending.reduce((sum, grant) => sum + grant.remaining, 0),
    locked: grants.filter((grant) => !grant.withdrawableAt).reduce((sum, grant) => sum + grant.remaining, 0),
    nextMaturesAt: next,
    nextMaturing: pending.filter((grant) => sameDay(grant.withdrawableAt!)).reduce((sum, grant) => sum + grant.remaining, 0),
  };
}

/**
 * What the user still owes from refunds or chargebacks that found the credits
 * spent (2.3): the debts that hold back a payout. A usage debt (storage, a
 * knowledge run's overrun, a late supplier bill: no purchase) is paid from
 * spendable credits only and does not (review S3).
 */
export async function openDebt(executor: Executor, userId: string): Promise<number> {
  const [row] = await executor
    .select({ owed: sql<string>`coalesce(sum(${schema.creditDebt.remaining}), 0)` })
    .from(schema.creditDebt)
    .where(and(eq(schema.creditDebt.userId, userId), sql`${schema.creditDebt.remaining} > 0`, sql`${schema.creditDebt.purchaseId} is not null`));
  return Number(row?.owed ?? 0);
}

async function openPayout(executor: Executor, userId: string): Promise<PayoutRow | null> {
  const [row] = await executor
    .select()
    .from(schema.payout)
    .where(and(eq(schema.payout.userId, userId), inArray(schema.payout.status, [...OPEN_PAYOUT_STATUSES])))
    .limit(1);
  return row ?? null;
}

async function standing(executor: Executor, userId: string, now: Date, lock = false) {
  const query = executor.select().from(schema.user).where(eq(schema.user.id, userId));
  /* `no key update`: it keeps other writers of the account out without blocking rows that only refer to it (a notice, a credit entry), which a bounty takedown writes while it holds the reward's grant. */
  const [account] = lock ? await query.for('no key update') : await query.limit(1);
  if (!account) throw new PayoutRefused('not_found');
  const latest = await latestKyc(executor, userId);
  const open = await openPayout(executor, userId);
  const available = await withdrawable(executor, userId, lock, now);
  const minimum = await effectivePayoutMinimum(executor, account.payoutMinCredits);
  const kyc = kycState(latest);
  const stage = payoutStage({
    official: account.role === 'official',
    kyc,
    open: open?.status ?? null,
    bountyBanned: await payoutsBlocked(executor, userId),
    paypalEmail: account.paypalEmail,
    paypalChangedAt: account.paypalEmailChangedAt,
    withdrawable: available,
    minimum: minimum.credits,
    now,
  });
  return { account, latest, kyc, open, available, stage, minimum };
}

/* ------------------------------------------------------------- the user */

/** Where the user stands, without the history: the dashboard's guide. */
export async function payoutStanding(userId: string, now = new Date()): Promise<{ stage: PayoutStage; kyc: KycState; held: number; minimum: number }> {
  const { stage, kyc, open, minimum } = await standing(db(), userId, now);
  return { stage, kyc, held: open?.credits ?? 0, minimum: minimum.credits };
}

export interface PayoutOverview {
  stage: PayoutStage;
  kyc: KycState;
  official: boolean;
  paypalEmail: string | null;
  paypalHoldUntil: Date | null;
  withdrawable: number;
  /** The account's effective payout minimum, and whether it is the account's own rather than the site-wide one. */
  minimum: number;
  minimumOverride: boolean;
  /** Paid-for earnings still maturing, and when the next of them can be withdrawn (review H2). */
  maturing: number;
  nextMaturesAt: Date | null;
  nextMaturing: number;
  /** Earnings paid from askers' free credits: spendable, never withdrawable. */
  locked: number;
  open: PayoutRow | null;
  history: PayoutRow[];
}

/** The billing card, the dashboard guide and `GET /api/billing/payouts`. */
export async function payoutOverview(userId: string, now = new Date()): Promise<PayoutOverview> {
  const database = db();
  const { account, kyc, open, available, stage, minimum } = await standing(database, userId, now);
  const history = await database.select().from(schema.payout).where(eq(schema.payout.userId, userId)).orderBy(desc(schema.payout.createdAt)).limit(50);
  const holdUntil = paypalHoldUntil(account.paypalEmailChangedAt);
  const earned = await earnedBreakdown(database, userId, now);
  return {
    ...earned,
    stage,
    kyc,
    official: account.role === 'official',
    paypalEmail: account.paypalEmail,
    paypalHoldUntil: holdUntil && holdUntil.getTime() > now.getTime() ? holdUntil : null,
    withdrawable: available,
    minimum: minimum.credits,
    minimumOverride: minimum.override,
    open,
    history,
  };
}

/**
 * Sets the PayPal personal account's address, only once identity is
 * verified. The first address starts no wait; changing it starts the
 * seven-day hold on requests (a payout already requested keeps the address
 * it was requested to).
 */
export async function setPaypalEmail(userId: string, raw: unknown, now = new Date()): Promise<{ email: string; holdUntil: Date | null }> {
  const email = normalizePaypalEmail(raw);
  if (!email) throw new PayoutRefused('invalid_email');
  return db().transaction(async (tx) => {
    const [account] = await tx.select().from(schema.user).where(eq(schema.user.id, userId)).for('update');
    if (!account) throw new PayoutRefused('not_found');
    if (account.role === 'official') throw new PayoutRefused('official');
    const kyc = kycState(await latestKyc(tx, userId));
    if (kyc !== 'verified') throw new PayoutRefused(kyc === 'pending' ? 'kyc_pending' : 'kyc_required');
    if (account.paypalEmail === email) return { email, holdUntil: paypalHoldUntil(account.paypalEmailChangedAt) };
    const changedAt = account.paypalEmail ? now : null;
    await tx.update(schema.user).set({ paypalEmail: email, paypalEmailChangedAt: changedAt }).where(eq(schema.user.id, userId));
    return { email, holdUntil: paypalHoldUntil(changedAt) };
  });
}

/**
 * Requests a payout of `credits` (default: all withdrawable). Every gate is
 * checked again here under a per-user lock: not official, no bounty ban
 * that stops payouts (read under the payout lock the ban takes too),
 * identity verified, an address past its hold, no payout in progress, a whole number
 * from the account's effective minimum up to the earned balance. The credits leave the earned grants
 * in the same transaction (`payout_hold`).
 */
export async function requestPayout(userId: string, rawCredits: unknown, now = new Date()): Promise<PayoutRow> {
  try {
    return await db().transaction(async (tx) => {
      await lockPayoutsOf(tx, userId);
      /* The minimum is read here, in the request's own transaction: a change applies to the next request. */
      const { account, latest, available, stage, minimum } = await standing(tx, userId, now, true);
      if (stage !== 'eligible' && stage !== 'threshold') throw new PayoutRefused(STAGE_REFUSALS[stage]);
      if (account.disabledAt) throw new PayoutRefused('disabled');
      /* A refund that found the credits spent is owed first; it is not paid out of the platform's pocket (review M10). */
      if ((await openDebt(tx, userId)) > 0) throw new PayoutRefused('debt_open');
      const credits = parsePayoutCredits(rawCredits, available, minimum.credits);
      if (typeof credits !== 'number') throw new PayoutRefused(credits.error);
      const id = crypto.randomUUID();
      const holdId = await placeHold(tx, { userId, kind: 'payout', amount: credits, refId: id, note: `PayPal ${account.paypalEmail}`, sources: ['earned'], withdrawableOnly: true }, now);
      const [row] = await tx
        .insert(schema.payout)
        .values({ id, userId, credits, paypalEmail: account.paypalEmail!, holdId, kycRecordId: latest!.id, createdAt: now })
        .returning();
      return row!;
    });
  } catch (error) {
    /* The one-open-payout index, should two requests race past the lock. */
    if ((error as { cause?: { code?: string } } | null)?.cause?.code === '23505') throw new PayoutRefused('payout_open');
    throw error;
  }
}

/* ---------------------------------------------------------- the console */

export interface PayoutListItem {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  credits: number;
  paypalEmail: string;
  status: PayoutStatus;
  kyc: KycState;
  taxForm: 'W-8BEN' | 'W-9' | null;
  reviewer: string | null;
  reviewNote: string | null;
  reviewedAt: Date | null;
  resolver: string | null;
  resolvedAt: Date | null;
  transferId: string | null;
  paidCents: number | null;
  feeCredits: number | null;
  failureReason: string | null;
  createdAt: Date;
}

const reviewer = sql<string | null>`(select a.email from ${schema.administrator} a where a.id = "payout"."reviewed_by")`;
const resolver = sql<string | null>`(select a.email from ${schema.administrator} a where a.id = "payout"."resolved_by")`;
const currentKyc = sql<KycState>`coalesce((select k.status from ${schema.kycRecord} k where k.user_id = "payout"."user_id" order by k.created_at desc, k.id desc limit 1), 'none')`;
const requestTax = sql<'W-8BEN' | 'W-9' | null>`(select k.tax_form from ${schema.kycRecord} k where k.id = "payout"."kyc_record_id")`;

type Scope = 'queue' | 'history';

/** A list's filters, shared by its CSV and its chart: scope, status, the calendar on the request time, search. */
function payoutWhere(view: PayoutQueueView | PayoutHistoryView, scope: Scope): SQL | undefined {
  const conditions: SQL[] = [];
  if (scope === 'queue') conditions.push(inArray(schema.payout.status, [...OPEN_PAYOUT_STATUSES]));
  if (view.status !== 'all') conditions.push(eq(schema.payout.status, view.status));
  const range = financeRange(view);
  if (range) conditions.push(gte(schema.payout.createdAt, new Date(range.start)), lt(schema.payout.createdAt, new Date(range.end)));
  if (view.q) {
    const pattern = likePattern(view.q);
    conditions.push(
      or(
        ilike(schema.user.name, pattern),
        ilike(schema.user.email, pattern),
        ilike(schema.payout.paypalEmail, pattern),
        ilike(schema.payout.transferId, pattern),
        sql`${schema.payout.id}::text ilike ${pattern}`,
        sql`${schema.payout.userId}::text ilike ${pattern}`,
      )!,
    );
  }
  return conditions.length ? and(...conditions) : undefined;
}

function order(sort: PayoutQueueView['sort']) {
  if (sort === 'amount-high') return [desc(schema.payout.credits), asc(schema.payout.createdAt)];
  if (sort === 'amount-low') return [asc(schema.payout.credits), asc(schema.payout.createdAt)];
  return [sort === 'newest' ? desc(schema.payout.createdAt) : asc(schema.payout.createdAt), asc(schema.payout.id)];
}

const listFields = {
  payout: schema.payout,
  name: schema.user.name,
  email: schema.user.email,
  role: schema.user.role,
  kyc: currentKyc,
  taxForm: requestTax,
  reviewer,
  resolver,
};

function listItem(row: { payout: PayoutRow; name: string; email: string; role: UserRole; kyc: KycState; taxForm: 'W-8BEN' | 'W-9' | null; reviewer: string | null; resolver: string | null }): PayoutListItem {
  const { payout: p } = row;
  return {
    id: p.id,
    userId: p.userId,
    name: row.name,
    email: row.email,
    role: row.role,
    credits: p.credits,
    paypalEmail: p.paypalEmail,
    status: p.status,
    kyc: row.kyc,
    taxForm: row.taxForm,
    reviewer: row.reviewer,
    reviewNote: p.reviewNote,
    reviewedAt: p.reviewedAt,
    resolver: row.resolver,
    resolvedAt: p.resolvedAt,
    transferId: p.transferId,
    paidCents: p.paidCents,
    feeCredits: p.feeCredits,
    failureReason: p.failureReason,
    createdAt: p.createdAt,
  };
}

/** Status tallies and the total held across requests in progress (the summary cards). */
async function payoutCounts(): Promise<{ counts: Record<string, number>; held: number }> {
  const tallies = await db()
    .select({ status: schema.payout.status, n: count(), credits: sql<number>`coalesce(sum(${schema.payout.credits}), 0)::bigint` })
    .from(schema.payout)
    .groupBy(schema.payout.status);
  const counts: Record<string, number> = { all: 0, open: 0, pending: 0, approved: 0, paid: 0, failed: 0, rejected: 0 };
  let held = 0;
  for (const tally of tallies) {
    counts[tally.status] = tally.n;
    counts.all! += tally.n;
    if (tally.status === 'pending' || tally.status === 'approved') {
      counts.open! += tally.n;
      held += Number(tally.credits);
    }
  }
  return { counts, held };
}

export async function listPayouts(
  view: PayoutQueueView | PayoutHistoryView,
  scope: Scope,
  options: { all?: boolean } = {},
): Promise<ListResult<PayoutListItem> & { counts: Record<string, number>; held: number }> {
  const database = db();
  const where = payoutWhere(view, scope);
  const [totalRow] = await database.select({ total: count() }).from(schema.payout).innerJoin(schema.user, eq(schema.user.id, schema.payout.userId)).where(where);
  const total = totalRow?.total ?? 0;
  const page = clampPage(view.page, total, view.size);
  let query = database
    .select(listFields)
    .from(schema.payout)
    .innerJoin(schema.user, eq(schema.user.id, schema.payout.userId))
    .where(where)
    .orderBy(...order(view.sort))
    .$dynamic();
  if (!options.all) query = query.limit(view.size).offset((page - 1) * view.size);
  const rows = await query;
  return { items: rows.map(listItem), total, page, size: view.size, ...(await payoutCounts()) };
}

/**
 * A payout list's chart (prototype admin-finance.js): 提现审核 draws the
 * queue (pending, approved), 提现记录 the outcomes (paid, failed, rejected;
 * requests still open stay in its list but not in the chart). Every
 * matching request, not a page, by the UTC+8 hour / day / month it was
 * requested in; amounts are what was requested, in whole cents per request,
 * before PayPal's fee, never the net paid.
 */
export async function payoutTrend<S extends Scope>(
  view: PayoutQueueView | PayoutHistoryView,
  scope: S,
  now = new Date(),
): Promise<FinanceTrend<FinanceSeries<S extends 'queue' ? 'payouts' : 'payout-history'>>> {
  const kind = (scope === 'queue' ? 'payouts' : 'payout-history') as S extends 'queue' ? 'payouts' : 'payout-history';
  const at = bucketStart(schema.payout.createdAt, financeUnit(view));
  const rows = await db()
    .select({
      status: schema.payout.status,
      at,
      count: count(),
      cents: sql<string>`coalesce(sum(round(${schema.payout.credits}::numeric / ${sql.raw(String(CREDITS_PER_CENT))})), 0)::bigint`,
    })
    .from(schema.payout)
    .innerJoin(schema.user, eq(schema.user.id, schema.payout.userId))
    .where(and(inArray(schema.payout.status, [...FINANCE_SERIES[kind]]), payoutWhere(view, scope)))
    .groupBy(schema.payout.status, at);
  return trendOf(kind, view, rows, now);
}

export async function openPayoutCount(): Promise<number> {
  const [row] = await db().select({ n: count() }).from(schema.payout).where(inArray(schema.payout.status, [...OPEN_PAYOUT_STATUSES]));
  return row?.n ?? 0;
}

/** The user page's payouts tab: every request, newest first. */
export async function payoutsOf(userId: string): Promise<PayoutListItem[]> {
  const rows = await db()
    .select(listFields)
    .from(schema.payout)
    .innerJoin(schema.user, eq(schema.user.id, schema.payout.userId))
    .where(eq(schema.payout.userId, userId))
    .orderBy(desc(schema.payout.createdAt));
  return rows.map(listItem);
}

export async function payoutDetail(id: string) {
  const database = db();
  const [row] = await database
    .select({ ...listFields, account: schema.user })
    .from(schema.payout)
    .innerJoin(schema.user, eq(schema.user.id, schema.payout.userId))
    .where(eq(schema.payout.id, id))
    .limit(1);
  if (!row) return null;
  const latest = await latestKyc(database, row.payout.userId);
  const debt = await openDebt(database, row.payout.userId);
  const bountyBanned = await payoutsBlocked(database, row.payout.userId);
  const item = listItem(row);
  const rewardClawedBack = await holdsClawedBack(database, row.payout.holdId);
  const payable = item.kyc === 'verified' && row.account.role !== 'official' && !row.account.disabledAt && debt === 0;
  return {
    payout: item,
    user: {
      id: row.account.id,
      name: row.account.name,
      email: row.account.email,
      role: row.account.role,
      disabled: Boolean(row.account.disabledAt),
      paypalEmail: row.account.paypalEmail,
      /** Credits still owed from refunds or chargebacks; approval and payment wait until it is cleared. */
      debt,
      /** A `violation` or `multi_account` bounty ban: no new request or approval until it is lifted; a payout approved before it is still paid or failed by hand (docs/design/bounties.md §5.4 C). */
      bountyBanned,
    },
    kyc: latest ? { id: latest.id, status: latest.status, taxForm: latest.taxForm, declared: Boolean(latest.taxDeclaredAt), legalName: latest.legalName } : null,
    /** Approval and payment need verified identity, a non-official, active account and no open refund debt (8.4 step 6, review M10). */
    payable: payable && !rewardClawedBack,
    /** The hold draws on a bounty reward taken back (§5.4): it can only be failed. */
    rewardClawedBack,
    /** Approval also needs no bounty ban that stops payouts. */
    approvable: payable && !bountyBanned && !rewardClawedBack,
  };
}

/** Whether a hold draws on a bounty reward that was taken back, read without locks (the detail page). */
async function holdsClawedBack(executor: Executor, holdId: string | null): Promise<boolean> {
  if (!holdId) return false;
  const [hold] = await executor.select({ allocations: schema.creditHold.allocations }).from(schema.creditHold).where(eq(schema.creditHold.id, holdId));
  const ids = [...new Set((hold?.allocations ?? []).filter((entry) => entry.amount > 0).map((entry) => entry.grantId))];
  if (ids.length === 0) return false;
  const [clawed] = await executor
    .select({ id: schema.creditGrant.id })
    .from(schema.creditGrant)
    .where(and(inArray(schema.creditGrant.id, ids), isNotNull(schema.creditGrant.clawedBackEntryId)))
    .limit(1);
  return Boolean(clawed);
}

async function lockPayout(tx: Tx, id: string): Promise<PayoutRow> {
  if (!isUuid(id)) throw new AdminInputError('not_found');
  const [row] = await tx.select().from(schema.payout).where(eq(schema.payout.id, id)).for('update');
  if (!row) throw new AdminInputError('not_found');
  return row;
}

async function assertPayable(tx: Tx, userId: string): Promise<void> {
  const [account] = await tx.select({ role: schema.user.role, disabledAt: schema.user.disabledAt }).from(schema.user).where(eq(schema.user.id, userId)).limit(1);
  if (account?.role === 'official') throw new AdminInputError('official');
  /* A disabled account, or one that still owes a refund, is not paid (review M10); rejecting it stays possible. */
  if (account?.disabledAt) throw new AdminInputError('disabled');
  if ((await openDebt(tx, userId)) > 0) throw new AdminInputError('debt_open');
  if (kycState(await latestKyc(tx, userId)) !== 'verified') throw new AdminInputError('kyc_required');
}

/**
 * Approve (the credits stay held, the request waits for the transfer) or
 * reject with a 3–300 character reason (the hold is released in full).
 */
export async function decidePayout(administratorId: string, id: string, decision: 'approved' | 'rejected', rawNote: unknown, now = new Date()): Promise<PayoutRow> {
  const text = typeof rawNote === 'string' ? rawNote.trim() : '';
  const note = text ? parseAdminReason(text) : '';
  if (note === null || (decision === 'rejected' && !note)) throw new AdminInputError('reason');
  return db().transaction(async (tx) => {
    const payout = await lockPayout(tx, id);
    if (!canMove(payout.status, decision)) throw new AdminInputError('stale');
    if (decision === 'approved') {
      await assertPayable(tx, payout.userId);
      /* Under a bounty ban that stops payouts nothing new is approved (§5.4 C); one approved before the ban is still paid or failed by hand. */
      if (await payoutsBlocked(tx, payout.userId)) throw new AdminInputError('bounty_banned');
    }
    if (releasesHold(decision) && payout.holdId) await releaseHold(tx, payout.holdId, { note: `rejected · ${note}` }, now);
    const [updated] = await tx
      .update(schema.payout)
      .set({ status: decision, reviewNote: note || null, reviewedBy: administratorId, reviewedAt: now, ...(decision === 'rejected' ? { resolvedBy: administratorId, resolvedAt: now } : {}) })
      .where(eq(schema.payout.id, id))
      .returning();
    await audit(tx, {
      administratorId,
      action: decision === 'approved' ? 'payout.approved' : 'payout.rejected',
      target: id,
      before: { status: payout.status, user: payout.userId, credits: payout.credits },
      after: { status: decision, note, released: decision === 'rejected' ? payout.credits : 0 },
    });
    await notify(tx, { userId: payout.userId, kind: 'payout', text: decision === 'rejected' ? note : '', params: { status: decision, credits: payout.credits }, refId: id });
    return updated!;
  });
}

/**
 * The transfer went through: PayPal's transaction id and the dollars that
 * arrived (two decimals, more than 0, not more than requested). The hold is
 * settled in full; requested − paid is the fee, which the user bears.
 */
export async function recordPayment(administratorId: string, id: string, input: { transferId?: unknown; paid?: unknown }, now = new Date()): Promise<PayoutRow> {
  const transferId = parseTransferId(input.transferId);
  if (!transferId) throw new AdminInputError('transfer_id');
  try {
    return await recordPaymentInTx(administratorId, id, transferId, input, now);
  } catch (error) {
    /* `payout_transfer_key`: two requests recorded with one transfer at the same moment. */
    if ((error as { cause?: { code?: string } } | null)?.cause?.code === '23505') throw new AdminInputError('transfer_used');
    throw error;
  }
}

function recordPaymentInTx(administratorId: string, id: string, transferId: string, input: { paid?: unknown }, now: Date): Promise<PayoutRow> {
  return db().transaction(async (tx) => {
    const payout = await lockPayout(tx, id);
    if (!canMove(payout.status, 'paid')) throw new AdminInputError('stale');
    const amount = parsePaidAmount(input.paid, payout.credits);
    if ('error' in amount) throw new AdminInputError(amount.error);
    await assertPayable(tx, payout.userId);
    /* A bounty ban alone does not stop the payment of a payout approved before it (§5.4 C), but no part of a reward taken back is paid out. */
    if (await drawsOnClawedBack(tx, payout.holdId)) throw new AdminInputError('reward_clawed_back');
    const [reused] = await tx
      .select({ id: schema.payout.id })
      .from(schema.payout)
      .where(and(eq(schema.payout.transferId, transferId), ne(schema.payout.id, id)))
      .limit(1);
    if (reused) throw new AdminInputError('transfer_used');
    if (payout.holdId) {
      await settleHold(tx, payout.holdId, payout.credits, { note: `PayPal ${transferId} · paid ${formatCentsUsd(amount.paidCents)} · fee ${formatCreditsUsd(amount.feeCredits)}` }, now);
    }
    const [updated] = await tx
      .update(schema.payout)
      .set({ status: 'paid', transferId, paidCents: amount.paidCents, feeCredits: amount.feeCredits, resolvedBy: administratorId, resolvedAt: now })
      .where(eq(schema.payout.id, id))
      .returning();
    await audit(tx, {
      administratorId,
      action: 'payout.paid',
      target: id,
      before: { status: payout.status, user: payout.userId, credits: payout.credits },
      after: { status: 'paid', transferId, paidCents: amount.paidCents, feeCredits: amount.feeCredits },
    });
    await notify(tx, { userId: payout.userId, kind: 'payout', params: { status: 'paid', credits: payout.credits, paidCents: amount.paidCents }, refId: id });
    return updated!;
  });
}

/** The transfer failed or came back: a 3–300 character reason, and the hold released, once. */
export async function failPayout(administratorId: string, id: string, rawReason: unknown, now = new Date()): Promise<PayoutRow> {
  const reason = parseAdminReason(rawReason);
  if (!reason) throw new AdminInputError('reason');
  return db().transaction(async (tx) => {
    const payout = await lockPayout(tx, id);
    if (!canMove(payout.status, 'failed')) throw new AdminInputError('stale');
    /* What it held of a bounty reward taken back is taken back again as it is released; the owner is told why (§10.1). */
    const clawedBack = await drawsOnClawedBack(tx, payout.holdId);
    if (releasesHold('failed') && payout.holdId) await releaseHold(tx, payout.holdId, { note: `failed · ${reason}` }, now);
    const [updated] = await tx
      .update(schema.payout)
      .set({ status: 'failed', failureReason: reason, resolvedBy: administratorId, resolvedAt: now })
      .where(eq(schema.payout.id, id))
      .returning();
    await audit(tx, {
      administratorId,
      action: 'payout.failed',
      target: id,
      before: { status: payout.status, user: payout.userId, credits: payout.credits },
      after: { status: 'failed', reason, released: payout.credits, ...(clawedBack ? { rewardClawedBack: true } : {}) },
    });
    await notify(tx, { userId: payout.userId, kind: 'payout', text: reason, params: { status: 'failed', credits: payout.credits, ...(clawedBack ? { rewardClawedBack: 1 } : {}) }, refId: id });
    return updated!;
  });
}
