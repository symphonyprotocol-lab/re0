/**
 * What review, appeals, payouts and takedowns share (docs/design/bounties.md
 * §2.2, §4, §5.3): locking a bounty and an entry (bounty, then Ree, then
 * entry), taking a place or giving one back, and the place an appeal adds
 * when every place is taken, inside the site-wide budget cap.
 *
 * The lock orders, as the code takes them (§2.2):
 * - review, award, request more, appeals, a duplicate's takeback: bounty →
 *   Ree → entry (`lockEntry`), then the appeal, the run, or the owner's
 *   grants and the payouts drawing on the reward;
 * - an administrator's takedown: the won entry's bounty → Ree → entry → the
 *   owner's grants with credits left, oldest first, → the reward's grant →
 *   the payouts on it;
 * - starting a run: bounty → Ree → entry; the runner's steps and sweeps:
 *   bounty → run → entry; a ban or a Ree gone, settled after it commits:
 *   bounty → (Ree →) entry, one entry per transaction;
 * - the owner making a winning Ree private, unpublished or deleted: Ree →
 *   its awarded entry (no bounty);
 * - disabling an account: the user row (`no key update`) → per entry as
 *   `lockEntry`, bounties in id order;
 * - a payout request: a per-account advisory lock → the user row (`no key
 *   update`) → the account's grants with credits left, oldest first.
 * Every path that takes a bounty takes it first, so what follows it is
 * serialised by it; the paths that skip it take Ree before entry and grants
 * in one order. Rows that only refer to an account (notices, ledger lines,
 * bans) take a key-share lock on it, which `no key update` lets through.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { BOUNTY_DEFAULTS, budgetOf, statusForPlaces, type BountyStatus } from '@/lib/domain/bounty';
import { schema, type Tx } from '@/lib/infra/db';
import { AdminInputError, audit } from '@/lib/services/admin';

const { bounty, bountyEntry, bountyBan, bountySettings } = schema;

export type BountyRow = typeof bounty.$inferSelect;
export type EntryRow = typeof bountyEntry.$inferSelect;
export type ReeRow = typeof schema.ree.$inferSelect;

/** Statuses whose budget counts against the cap until they end (§5.3), as publishing counts it. */
const OPEN_BUDGET_STATUSES = ['live', 'paused', 'full'] as const satisfies readonly BountyStatus[];
/** The lock publishing takes (admin-bounties.ts), so a place added here and a publish cannot both fit under the cap. */
const BUDGET_LOCK = sql`hashtext('bounty:budget')`;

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
