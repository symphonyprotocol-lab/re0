/**
 * A winning Ree's keep-public period (docs/design/bounties.md §5.2, §11.3,
 * Q7, O11): for `keep_public_days` after its reward was paid, its owner
 * making it private, unpublishing it or deleting it bars the account from
 * bounties. The reward is not taken back. On the web the owner is warned
 * first and goes ahead only when they confirm; MCP refuses all three, since
 * a bar from bounties is not an agent's call to make.
 *
 * Also what happens to a Ree's entries when it goes away: deleted by its
 * owner, an entry still running is withdrawn and a pass is rejected with its
 * place given back (§2.2, §11.3); taken down by an administrator, every open
 * entry is disqualified and gives back any place it held.
 */
import { and, eq, gt, inArray, isNull } from 'drizzle-orm';
import { keepPublicDaysLeft } from '@/lib/domain/bounty';
import { db, schema, type Tx } from '@/lib/infra/db';
import { writeBan } from '@/lib/services/bounty-bans';
import { givePlace, noticeHead } from '@/lib/services/bounty-places';
import { notify } from '@/lib/services/notices';

const { bounty, bountyEntry, ree } = schema;

/** Whether a change may break the period: `confirm` goes ahead and bars the account, `refuse` throws `KeepPublicError`. */
export type KeepPublicMode = 'confirm' | 'refuse';

export interface KeepPublicHold {
  entryId: string;
  userId: string;
  reeId: string;
  reeName: string;
  bountyId: string;
  title: { zh: string; en: string };
  reward: number;
  awardedAt: Date;
  until: Date;
  keepPublicDays: number;
  daysLeft: number;
}

/** A change that would break a keep-public period, refused (§11.3, O11); the web shows the warning from it. */
export class KeepPublicError extends Error {
  readonly code = 'bounty_keep_public';
  constructor(readonly hold: KeepPublicHold) {
    super('bounty_keep_public');
    this.name = 'KeepPublicError';
  }
}

/** What the web's warning needs, as JSON: no ids beyond the Ree's and the bounty's. */
export function keepPublicDetails(hold: KeepPublicHold) {
  return {
    ree: hold.reeName,
    reeId: hold.reeId,
    bounty: hold.bountyId,
    titleZh: hold.title.zh,
    titleEn: hold.title.en,
    reward: hold.reward,
    awardedAt: hold.awardedAt.toISOString(),
    until: hold.until.toISOString(),
    keepPublicDays: hold.keepPublicDays,
    daysLeft: hold.daysLeft,
  };
}

/**
 * The Ree's keep-public period still running and not yet broken, with its
 * winning entry locked; null when there is none. The caller holds the Ree's
 * lock: Ree before entry, as every path that takes both (bounty-places.ts).
 */
export async function keepPublicHold(tx: Tx, reeId: string, now: Date): Promise<KeepPublicHold | null> {
  const [found] = await tx
    .select({ entry: bountyEntry, title: bounty.title, reward: bounty.rewardCredits, days: bounty.keepPublicDays, name: ree.name })
    .from(bountyEntry)
    .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
    .innerJoin(ree, eq(ree.id, bountyEntry.reeId))
    .where(and(eq(bountyEntry.reeId, reeId), eq(bountyEntry.status, 'awarded'), gt(bountyEntry.keepPublicUntil, now), isNull(bountyEntry.keepPublicBrokenAt)))
    .limit(1);
  if (!found) return null;
  await tx.select({ id: bountyEntry.id }).from(bountyEntry).where(eq(bountyEntry.id, found.entry.id)).for('update');
  const until = found.entry.keepPublicUntil!;
  return {
    entryId: found.entry.id,
    userId: found.entry.userId,
    reeId,
    reeName: found.name,
    bountyId: found.entry.bountyId,
    title: found.title,
    reward: found.reward,
    awardedAt: found.entry.awardedAt ?? now,
    until,
    keepPublicDays: found.days,
    daysLeft: keepPublicDaysLeft(until, now),
  };
}

/**
 * Before a change that takes this Ree out of public view (private,
 * unpublished or deleted): refuses while its period runs, unless the owner
 * confirmed; then records when the period was broken and bars the account
 * (`keep_public`). Returns the barred account, for `settleBan` once the
 * change commits; null when nothing was broken. Only a Ree public and
 * published now can break it: one an administrator took down already is
 * not public.
 */
export async function guardKeepPublic(tx: Tx, current: { id: string; isPublic: boolean; isPublished: boolean; moderatedAt: Date | null }, mode: KeepPublicMode, now: Date): Promise<string | null> {
  if (!current.isPublic || !current.isPublished || current.moderatedAt) return null;
  const hold = await keepPublicHold(tx, current.id, now);
  if (!hold) return null;
  if (mode !== 'confirm') throw new KeepPublicError(hold);
  await tx.update(bountyEntry).set({ keepPublicBrokenAt: now }).where(eq(bountyEntry.id, hold.entryId));
  await writeBan(tx, { userId: hold.userId, reason: 'keep_public', entryId: hold.entryId, createdBy: null }, now);
  return hold.userId;
}

/**
 * The open entries of a Ree that went away, each in its own transaction
 * (bounty, then entry): deleted by its owner, `entered` is withdrawn and a
 * pass is rejected with its place back and a notice (§11.3); taken down,
 * every open entry is disqualified and a pass gives its place back (§2.2).
 * A run still going finishes as the runner decides; again, it does nothing.
 */
export async function settleGoneRee(reeId: string, why: 'deleted' | 'taken_down', now = new Date()): Promise<number> {
  const open = await db()
    .select({ id: bountyEntry.id, bountyId: bountyEntry.bountyId })
    .from(bountyEntry)
    .where(and(eq(bountyEntry.reeId, reeId), inArray(bountyEntry.status, ['entered', 'pending_review', 'approved'])));
  let settled = 0;
  for (const item of open) {
    const done = await db().transaction(async (tx) => {
      const [row] = await tx.select().from(bounty).where(eq(bounty.id, item.bountyId)).for('update');
      const [target] = await tx.select({ name: ree.name, deletedAt: ree.deletedAt, moderatedAt: ree.moderatedAt }).from(ree).where(eq(ree.id, reeId)).for('update');
      const [entry] = await tx.select().from(bountyEntry).where(eq(bountyEntry.id, item.id)).for('update');
      if (!row || !target || !entry) return false;
      if (why === 'deleted' ? !target.deletedAt : !target.moderatedAt) return false;
      const pass = entry.status === 'pending_review' || entry.status === 'approved';
      if (!pass && entry.status !== 'entered') return false;
      if (why === 'taken_down') {
        await tx.update(bountyEntry).set({ status: 'disqualified', slotHeldUntil: null, reviewDueAt: null }).where(eq(bountyEntry.id, entry.id));
      } else if (pass) {
        await tx
          .update(bountyEntry)
          .set({ status: 'rejected', rejections: entry.rejections + 1, slotHeldUntil: null, reviewDueAt: null, reviewedAt: now })
          .where(eq(bountyEntry.id, entry.id));
        await notify(tx, { userId: entry.userId, kind: 'bounty_rejected', refId: entry.id, params: { ...noticeHead(row), ree: target.name, reason: 'ree_deleted' } });
      } else {
        await tx.update(bountyEntry).set({ status: 'withdrawn', withdrawnAt: now }).where(eq(bountyEntry.id, entry.id));
      }
      if (pass) await givePlace(tx, row, now);
      return true;
    });
    if (done) settled += 1;
  }
  return settled;
}
