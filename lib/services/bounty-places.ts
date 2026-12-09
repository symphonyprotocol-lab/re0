/**
 * What review, appeals, payouts and takedowns share (docs/design/bounties.md
 * §2.2, §4, §5.3): locking a bounty and an entry (bounty, then Ree, then
 * entry), taking a place or giving one back, and the place an appeal adds
 * when every place is taken, inside the site-wide budget cap.
 *
 * The lock orders, as the code takes them (§2.2):
 * - review, award, request more, appeals: bounty → Ree → entry
 *   (`lockEntry`), then the appeal or the run;
 * - taking a reward back (a violation takedown, a second reward): the won
 *   entry's bounty → Ree → entry → the ban (bounty-bans.ts `writeBan`): the
 *   account's payout lock (payouts.ts `lockPayoutsOf`) → its open payout
 *   rows (pending and approved) → in one pass, the reward's grant and the
 *   grants the released holds give back to (the pending ones, and approved
 *   ones drawing on the reward); then the reward is taken back and the
 *   bounty's `awarded_credits` set again from its entries (credits.ts
 *   `recountAwarded`; the bounty is held already);
 * - any ban that stops payouts (`violation`, `multi_account`) is written
 *   that way: the payout lock → the open payout rows → the released
 *   payouts' grants, then the ban row;
 * - credits coming back into a reward taken back: a refund or chargeback
 *   (billing.ts `lockAdjustmentGrants`), a new checkout replacing one that
 *   held earned credits (before `lockUserGrants`) and the sweep of unpaid
 *   checkouts (`abandonCheckout`) lock the bounties of the rewards taken back
 *   among the grants they may give back to first, in id order (credits.ts
 *   `lockClawedBounties`), before any grant or debt; then the grants, then
 *   the entry, where what is taken back again is counted; then they recount
 *   `awarded_credits`. On the replacing-checkout path the bounty stays
 *   locked across the Paddle call that cancels the old checkout
 *   (`abandonCheckout`): rare (an open earned checkout, its reward taken
 *   back since) and acceptable. A released payout or other hold reaches the grants
 *   first (the payout row is locked after the bounty by a takedown) and so
 *   only counts it on the entry (grants → entry), leaving the bounty for
 *   its next recount;
 * - starting a run: bounty → Ree → entry → the fee's grants; the runner's
 *   steps and sweeps: bounty → run → entry; a bounty ending or cancelled
 *   (the deadline sweep, the console, the last reward): bounty → its
 *   entries with no run going (`closeOpenEntries`); a ban or a Ree gone, settled
 *   after it commits: bounty → (Ree →) entry, one entry per transaction;
 * - the owner making a winning Ree private, unpublished or deleted: Ree →
 *   its awarded entry (no bounty);
 * - disabling an account: the user row (`no key update`) → per entry as
 *   `lockEntry`, bounties in id order;
 * - a payout request: the account's payout lock → the user row (`no key
 *   update`), where the ban is read → its grants with credits left;
 *   deciding, paying or failing one: the payout → its hold → its grants
 *   (approving reads the ban; paying checks no grant was taken back).
 * Every path that takes a bounty takes it first, so what follows it is
 * serialised by it; the paths that skip it take Ree before entry. A payout
 * request and a ban meet at the payout lock, a payout decision and a ban at
 * the payout row, both before any grant. Every other change to
 * an account's earned credits (holds, refunds, checkouts, conversions,
 * adjustments) locks all the grants it touches in one pass in the grant
 * lock order (credits.ts), as the takeback does, so the two wait for each
 * other without crossing. Rows that only refer to an account (notices,
 * ledger lines, bans) take a key-share lock on it, which the `no key update`
 * locks on it let through.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { BOUNTY_DEFAULTS, OPEN_RUN_STATUSES, budgetOf, statusForPlaces, type BountyStatus } from '@/lib/domain/bounty';
import { schema, type Executor, type Tx } from '@/lib/infra/db';
import { AdminInputError, audit } from '@/lib/services/admin';

const { bounty, bountyEntry, bountyBan, bountySettings } = schema;

export type BountyRow = typeof bounty.$inferSelect;
export type EntryRow = typeof bountyEntry.$inferSelect;
export type ReeRow = typeof schema.ree.$inferSelect;

/** Statuses whose budget counts against the cap until they end (§5.3), as publishing counts it. */
const OPEN_BUDGET_STATUSES = ['live', 'paused', 'full'] as const satisfies readonly BountyStatus[];
/** The lock publishing takes (admin-bounties.ts), so a place added here and a publish cannot both fit under the cap. */
const BUDGET_LOCK = sql`hashtext('bounty:budget')`;

/** An entry with no run of it queued, running or being graded; for a query on `bounty_entry`. */
export const noRunGoing = sql`not exists (select 1 from ${schema.bountyRun} r where r.entry_id = ${bountyEntry}.id and r.status in (${sql.join(
  OPEN_RUN_STATUSES.map((status) => sql`${status}`),
  sql`, `,
)}))`;

/**
 * A run's own creation time, read in the database. Its microseconds are kept:
 * a Date read back into JavaScript keeps only milliseconds, so comparing a
 * column with one would put the run itself on the wrong side.
 */
export function runCreatedAt(runId: string) {
  return sql`(select r0.created_at from ${schema.bountyRun} r0 where r0.id = ${runId})`;
}

/**
 * A bounty that ended or was cancelled (§2.2): its `entered` entries with no
 * run going are closed, in the transaction that changed its status, so their
 * Rees may enter another bounty. One with a run going stays `entered` until
 * the run ends: a pass goes to review as usual (§11.3), anything else closes
 * it then (bounty-runs.ts `closeIfOver`). Passes go on through review and
 * payout. Callers have locked the bounties; the entries are locked after
 * them, as every path that takes a bounty does.
 */
export async function closeOpenEntries(tx: Tx, bountyIds: readonly string[]): Promise<number> {
  if (bountyIds.length === 0) return 0;
  const closed = await tx
    .update(bountyEntry)
    .set({ status: 'closed' })
    .where(and(inArray(bountyEntry.bountyId, [...bountyIds]), eq(bountyEntry.status, 'entered'), noRunGoing))
    .returning({ id: bountyEntry.id });
  return closed.length;
}

/** The bounty's name in the ledger and notices: its title in its own language, else the other. */
export function bountyTitle(row: Pick<BountyRow, 'title' | 'lang'>): string {
  return row.title[row.lang] || row.title[row.lang === 'zh' ? 'en' : 'zh'];
}

/** The acting administrator, held still for the transaction: a disabled one may not change anything. */
export async function actingAdministrator(tx: Tx, administratorId: string): Promise<void> {
  const [row] = await tx.select().from(schema.administrator).where(eq(schema.administrator.id, administratorId)).for('share');
  if (!row || row.disabledAt || row.passwordHash === '') throw new AdminInputError('unauthorized');
}

/**
 * An entry with its bounty and Ree, locked bounty first, then the Ree, then
 * the entry (§2.2; the orders are in this file's header). Null when the
 * entry is gone.
 */
export async function lockEntry(tx: Tx, entryId: string): Promise<{ row: BountyRow; entry: EntryRow; ree: ReeRow } | null> {
  const [head] = await tx.select({ bountyId: bountyEntry.bountyId, reeId: bountyEntry.reeId }).from(bountyEntry).where(eq(bountyEntry.id, entryId)).limit(1);
  if (!head) return null;
  const [row] = await tx.select().from(bounty).where(eq(bounty.id, head.bountyId)).for('update');
  const [ree] = await tx.select().from(schema.ree).where(eq(schema.ree.id, head.reeId)).for('update');
  const [entry] = await tx.select().from(bountyEntry).where(eq(bountyEntry.id, entryId)).for('update');
  if (!row || !ree || !entry) return null;
  return { row, entry, ree };
}

/** Whether this account may no longer enter bounties (§11.1). */
export async function isBanned(tx: Tx, userId: string): Promise<boolean> {
  const [row] = await tx.select({ userId: bountyBan.userId }).from(bountyBan).where(eq(bountyBan.userId, userId)).limit(1);
  return Boolean(row);
}

/**
 * re0's own accounts may not enter, run or be paid (O7): an official
 * account, one the console lists in `bounty_settings.excluded_user_ids`, or,
 * as a second check, one whose email an active administrator signs in with.
 * A missing account counts as staff, so nothing goes ahead for it.
 */
export async function isBountyStaff(executor: Executor, userId: string): Promise<boolean> {
  const { user, administrator } = schema;
  const [row] = await executor
    .select({
      role: user.role,
      listed: sql<boolean>`exists (select 1 from ${bountySettings} s where ${user}.id = any(s.excluded_user_ids))`,
      admin: sql<boolean>`exists (select 1 from ${administrator} a where lower(a.email) = lower(${user}.email) and a.disabled_at is null)`,
    })
    .from(user)
    .where(eq(user.id, userId));
  return !row || row.role === 'official' || Boolean(row.listed) || Boolean(row.admin);
}

/** Public, published, not taken down, not deleted: what review and the award need (§2.2, §5.2). */
export function reeIsPublic(ree: Pick<ReeRow, 'isPublic' | 'isPublished' | 'moderatedAt' | 'deletedAt'>): boolean {
  return ree.isPublic && ree.isPublished && ree.moderatedAt === null && ree.deletedAt === null;
}

/** One place back. The caller holds the bounty's lock and passes the row it read; returns the row as it now is. */
export async function givePlace(tx: Tx, row: BountyRow, now: Date): Promise<BountyRow> {
  const slotsTaken = Math.max(0, row.slotsTaken - 1);
  const status = statusForPlaces(row.status, { maxWinners: row.maxWinners, slotsTaken });
  await tx.update(bounty).set({ slotsTaken, status, updatedAt: now }).where(eq(bounty.id, row.id));
  return { ...row, slotsTaken, status };
}

/** One place taken; the caller has checked one is free. */
export async function takePlace(tx: Tx, row: BountyRow, now: Date): Promise<BountyRow> {
  const slotsTaken = row.slotsTaken + 1;
  if (slotsTaken > row.maxWinners) throw new AdminInputError('places_full');
  const status = statusForPlaces(row.status, { maxWinners: row.maxWinners, slotsTaken });
  await tx.update(bounty).set({ slotsTaken, status, updatedAt: now }).where(eq(bounty.id, row.id));
  return { ...row, slotsTaken, status };
}

/**
 * One more place, for an overturn when every place is taken (§4): the
 * reward pool grows by one reward, inside the site-wide cap, and the
 * revision moves so an open editor sees the change. Audited
 * `bounty.slot.add`. The caller takes the new place in the same
 * transaction, so it opens to nobody else.
 */
export async function addPlace(tx: Tx, administratorId: string, row: BountyRow, appealId: string, now: Date): Promise<BountyRow> {
  const maxWinners = row.maxWinners + 1;
  const budgetCredits = budgetOf(row.rewardCredits, maxWinners);
  await tx.execute(sql`select pg_advisory_xact_lock(${BUDGET_LOCK})`);
  const [others] = await tx
    .select({ n: sql<number>`coalesce(sum(${bounty.budgetCredits} - ${bounty.awardedCredits}), 0)::bigint` })
    .from(bounty)
    .where(and(inArray(bounty.status, [...OPEN_BUDGET_STATUSES]), sql`${bounty.id} <> ${row.id}`));
  const [settings] = await tx.select({ max: bountySettings.maxOpenBudget }).from(bountySettings).where(eq(bountySettings.id, 1));
  const cap = settings?.max ?? BOUNTY_DEFAULTS.maxOpenBudget;
  if (Number(others?.n ?? 0) + budgetCredits - row.awardedCredits > cap) throw new AdminInputError('over_budget');
  await tx.update(bounty).set({ maxWinners, budgetCredits, revision: row.revision + 1, updatedAt: now }).where(eq(bounty.id, row.id));
  await audit(tx, {
    administratorId,
    action: 'bounty.slot.add',
    target: row.id,
    before: { maxWinners: row.maxWinners, budgetCredits: row.budgetCredits },
    after: { maxWinners, budgetCredits, appeal: appealId },
  });
  return { ...row, maxWinners, budgetCredits, revision: row.revision + 1 };
}

/** The review deadline, or the private Ree's hold, a pass starts with (§2.2, §3.5). */
export function reviewClock(isPublic: boolean, now: Date, days: { review: number; hold: number }): { reviewDueAt: Date | null; slotHeldUntil: Date | null } {
  return isPublic
    ? { reviewDueAt: new Date(now.getTime() + days.review * 86_400_000), slotHeldUntil: null }
    : { reviewDueAt: null, slotHeldUntil: new Date(now.getTime() + days.hold * 86_400_000) };
}

/** The notice params every bounty notice carries: the bounty, its title in both languages. */
export function noticeHead(row: Pick<BountyRow, 'id' | 'title'>): { bounty: string; titleZh: string; titleEn: string } {
  return { bounty: row.id, titleZh: row.title.zh, titleEn: row.title.en };
}
