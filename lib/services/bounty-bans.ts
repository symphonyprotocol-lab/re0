/**
 * Accounts barred from bounties (docs/design/bounties.md §11.1): written when
 * an owner breaks the keep-public period (`keep_public`), when a winner is
 * taken down for a violation (`violation`), and when one person won twice
 * through several accounts (`multi_account`). A barred account may not enter
 * or start a run (the runner and entering check the row); its open entries
 * are settled here: an entry still running is disqualified, a pass waiting
 * for review or payout is rejected and gives its place back. An
 * administrator may lift a ban, with a reason (`bounty.unban`).
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { parseAdminReason } from '@/lib/domain/adjustments';
import type { BanReason, EntryStatus } from '@/lib/domain/bounty';
import { db, schema, type Tx } from '@/lib/infra/db';
import { AdminInputError, audit } from '@/lib/services/admin';
import { actingAdministrator, givePlace, lockEntry, noticeHead } from '@/lib/services/bounty-places';
import { notify } from '@/lib/services/notices';

const { bounty, bountyBan, bountyEntry, ree } = schema;

/**
 * Bars the account. An account already barred keeps its first reason, except
 * that a `keep_public` ban becomes the graver `violation` or `multi_account`
 * one, which also keeps the account's bounty rewards from being withdrawn
 * (§5.4). True when this wrote or raised the row.
 */
export async function writeBan(tx: Tx, input: { userId: string; reason: BanReason; entryId: string | null; createdBy: string | null }, now: Date): Promise<boolean> {
  const values = { userId: input.userId, reason: input.reason, entryId: input.entryId, createdBy: input.createdBy, createdAt: now };
  const written =
    input.reason === 'keep_public'
      ? await tx.insert(bountyBan).values(values).onConflictDoNothing().returning({ userId: bountyBan.userId })
      : await tx
          .insert(bountyBan)
          .values(values)
          .onConflictDoUpdate({
            target: bountyBan.userId,
            set: { reason: input.reason, entryId: input.entryId, createdBy: input.createdBy, createdAt: now },
            setWhere: eq(bountyBan.reason, 'keep_public'),
          })
          .returning({ userId: bountyBan.userId });
  return written.length > 0;
}

const OPEN: EntryStatus[] = ['entered', 'pending_review', 'approved'];

/**
 * A barred account's open entries, each in its own transaction (bounty, then
 * entry): `entered` is disqualified (a run going on finishes, and a pass
 * then gives its place back); `pending_review` and `approved` are rejected,
 * give their place back and tell the owner why. Runs after the ban is
 * committed, so nothing can enter or be paid meanwhile; again, it does
 * nothing.
 */
export async function settleBan(userId: string, now = new Date()): Promise<{ disqualified: number; rejected: number }> {
  const open = await db()
    .select({ id: bountyEntry.id, bountyId: bountyEntry.bountyId })
    .from(bountyEntry)
    .where(and(eq(bountyEntry.userId, userId), inArray(bountyEntry.status, OPEN)));
  let disqualified = 0;
  let rejected = 0;
  for (const item of open) {
    const done = await db().transaction(async (tx) => {
      const [row] = await tx.select().from(bounty).where(eq(bounty.id, item.bountyId)).for('update');
      const [entry] = await tx.select().from(bountyEntry).where(eq(bountyEntry.id, item.id)).for('update');
      if (!row || !entry) return null;
      const [banned] = await tx.select({ userId: bountyBan.userId }).from(bountyBan).where(eq(bountyBan.userId, entry.userId));
      if (!banned) return null;
      if (entry.status === 'entered') {
        await tx.update(bountyEntry).set({ status: 'disqualified' }).where(eq(bountyEntry.id, entry.id));
        return 'disqualified' as const;
      }
      if (entry.status !== 'pending_review' && entry.status !== 'approved') return null;
      await tx
        .update(bountyEntry)
        .set({ status: 'rejected', rejections: entry.rejections + 1, slotHeldUntil: null, reviewDueAt: null, reviewedAt: now })
        .where(eq(bountyEntry.id, entry.id));
      await givePlace(tx, row, now);
      const [target] = await tx.select({ name: ree.name }).from(ree).where(eq(ree.id, entry.reeId));
      await notify(tx, { userId: entry.userId, kind: 'bounty_rejected', refId: entry.id, params: { ...noticeHead(row), ree: target?.name ?? '', reason: 'banned' } });
      return 'rejected' as const;
    });
    if (done === 'disqualified') disqualified += 1;
    if (done === 'rejected') rejected += 1;
  }
  return { disqualified, rejected };
}

/**
 * An account being disabled (§11.3), inside the caller's transaction: its
 * passes waiting for review or payout are rejected, give their place back
 * and tell the owner (`account_disabled`). Each is locked bounty, then Ree,
 * then entry, as everywhere else; bounties in id order, so two of these
 * never cross. A run still going finishes as usual, and an award to a
 * disabled account is refused. Returns how many were rejected.
 */
export async function settleDisabledAccount(tx: Tx, userId: string, now: Date): Promise<number> {
  const open = await tx
    .select({ id: bountyEntry.id })
    .from(bountyEntry)
    .where(and(eq(bountyEntry.userId, userId), inArray(bountyEntry.status, ['pending_review', 'approved'])))
    .orderBy(asc(bountyEntry.bountyId), asc(bountyEntry.id));
  let rejected = 0;
  for (const item of open) {
    const locked = await lockEntry(tx, item.id);
    if (!locked || (locked.entry.status !== 'pending_review' && locked.entry.status !== 'approved')) continue;
    const { row, entry } = locked;
    await tx
      .update(bountyEntry)
      .set({ status: 'rejected', rejections: entry.rejections + 1, slotHeldUntil: null, reviewDueAt: null, reviewedAt: now })
      .where(eq(bountyEntry.id, entry.id));
    await givePlace(tx, row, now);
    await notify(tx, { userId: entry.userId, kind: 'bounty_rejected', refId: entry.id, params: { ...noticeHead(row), ree: locked.ree.name, reason: 'account_disabled' } });
    rejected += 1;
  }
  return rejected;
}

/** The ban on one account, if any: why, when and from which entry. */
export async function banOf(userId: string) {
  const [row] = await db().select().from(bountyBan).where(eq(bountyBan.userId, userId)).limit(1);
  return row ?? null;
}

/** Lifts a ban with a 3–300 character reason (§11.1); entries it settled stay as they are. */
export async function liftBan(administratorId: string, userId: string, rawReason: unknown, now = new Date()): Promise<void> {
  const reason = parseAdminReason(rawReason);
  if (!reason) throw new AdminInputError('reason');
  await db().transaction(async (tx) => {
    await actingAdministrator(tx, administratorId);
    const [row] = await tx.delete(bountyBan).where(eq(bountyBan.userId, userId)).returning();
    if (!row) throw new AdminInputError('stale');
    await audit(tx, { administratorId, action: 'bounty.unban', target: userId, before: { reason: row.reason, entry: row.entryId, since: row.createdAt.toISOString() }, after: { reason, at: now.toISOString() } });
  });
}
