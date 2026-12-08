/**
 * 奖励发放 (docs/design/bounties.md §5.2, §9 admin-payout): the confirmed
 * passes waiting for their reward, the rewards paid this month, and the two
 * decisions -- pay (批准发放), or hold with a reason (暂缓).
 *
 * Paying re-checks everything under the locks (bounty, Ree, entry): the
 * entry is still confirmed, the account is not barred and not disabled, the
 * Ree is still public and published, and the reward fits the bounty's
 * budget. The reward is a new earned grant, withdrawable at once and marked
 * `bounty_funded`; an entry is paid once, and a person has one paid entry
 * per bounty (`bounty_entry_user_key`). KYC is not needed to be paid; it is
 * asked for at withdrawal.
 */
import { aliasedTable, and, asc, desc, eq, gte, or, sql } from 'drizzle-orm';
import { parseAdminReason } from '@/lib/domain/adjustments';
import { keepPublicUntil, type BountyText } from '@/lib/domain/bounty';
import { kycState, type KycState } from '@/lib/domain/kyc';
import { db, schema } from '@/lib/infra/db';
import { AdminInputError, assertConsole, audit, type Administrator } from '@/lib/services/admin';
import { grantReward } from '@/lib/services/bounty-ledger';
import { actingAdministrator, bountyTitle, closeOpenEntries, isBanned, isBountyStaff, lockEntry, noticeHead, reeIsPublic } from '@/lib/services/bounty-places';
import { latestKyc } from '@/lib/services/kyc';
import { notify } from '@/lib/services/notices';
import { effectivePayoutMinimum } from '@/lib/services/payout-minimum';

const { bounty, bountyEntry, ree, user, administrator } = schema;

/** The start of this month in Singapore time (UTC+8), as the console's figures count months. */
const MONTH_START = sql`date_trunc('month', now() at time zone 'Asia/Singapore') at time zone 'Asia/Singapore'`;

export interface PayoutItem {
  entryId: string;
  bountyId: string;
  title: BountyText;
  user: { id: string; name: string };
  ree: { id: string; name: string };
  reward: number;
  kyc: KycState;
  status: 'approved' | 'awarded';
  /** Who confirmed the pass and when; for a paid one, who paid it and when. */
  by: string | null;
  at: Date | null;
  holdNote: string | null;
}

export interface PayoutBoard {
  items: PayoutItem[];
  toApprove: number;
  paidThisMonth: number;
  /** The budget of each bounty with a reward waiting: paid so far of the pool. */
  budgets: { bountyId: string; title: BountyText; awarded: number; budget: number }[];
}

/** The confirmed passes waiting for payment, then the rewards paid this month, newest first. */
export async function payoutBoard(admin: Administrator): Promise<PayoutBoard> {
  assertConsole(admin);
  const approver = aliasedTable(administrator, 'approver');
  const awarder = aliasedTable(administrator, 'awarder');
  const rows = await db()
    .select({
      entryId: bountyEntry.id,
      bountyId: bountyEntry.bountyId,
      title: bounty.title,
      userId: user.id,
      userName: user.name,
      reeId: ree.id,
      reeName: ree.name,
      reward: bounty.rewardCredits,
      awardedCredits: bounty.awardedCredits,
      budget: bounty.budgetCredits,
      status: bountyEntry.status,
      approvedBy: approver.name,
      approvedAt: bountyEntry.approvedAt,
      awardedBy: awarder.name,
      awardedAt: bountyEntry.awardedAt,
      holdNote: bountyEntry.payoutHoldNote,
    })
    .from(bountyEntry)
    .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
    .innerJoin(user, eq(user.id, bountyEntry.userId))
    .innerJoin(ree, eq(ree.id, bountyEntry.reeId))
    .leftJoin(approver, eq(approver.id, bountyEntry.approvedBy))
    .leftJoin(awarder, eq(awarder.id, bountyEntry.awardedBy))
    .where(or(eq(bountyEntry.status, 'approved'), and(eq(bountyEntry.status, 'awarded'), gte(bountyEntry.awardedAt, MONTH_START))))
    .orderBy(sql`case when ${bountyEntry.status} = 'approved' then 0 else 1 end`, asc(bountyEntry.approvedAt), desc(bountyEntry.awardedAt), asc(bountyEntry.id));
  const items: PayoutItem[] = [];
  for (const row of rows) {
    const awarded = row.status === 'awarded';
    items.push({
      entryId: row.entryId,
      bountyId: row.bountyId,
      title: row.title,
      user: { id: row.userId, name: row.userName },
      ree: { id: row.reeId, name: row.reeName },
      reward: row.reward,
      kyc: kycState(await latestKyc(db(), row.userId)),
      status: awarded ? 'awarded' : 'approved',
      by: awarded ? row.awardedBy : row.approvedBy,
      at: awarded ? row.awardedAt : row.approvedAt,
      holdNote: awarded ? null : row.holdNote,
    });
  }
  const [paid] = await db()
    .select({ n: sql<number>`coalesce(sum(${schema.creditEntry.delta}), 0)::bigint` })
    .from(schema.creditEntry)
    .where(and(eq(schema.creditEntry.reason, 'bounty_reward'), gte(schema.creditEntry.createdAt, MONTH_START)));
  const budgets = new Map<string, PayoutBoard['budgets'][number]>();
  for (const row of rows) if (row.status === 'approved' && !budgets.has(row.bountyId)) budgets.set(row.bountyId, { bountyId: row.bountyId, title: row.title, awarded: row.awardedCredits, budget: row.budget });
  return {
    items,
    toApprove: items.filter((item) => item.status === 'approved').reduce((sum, item) => sum + item.reward, 0),
    paidThisMonth: Number(paid?.n ?? 0),
    budgets: [...budgets.values()],
  };
}

/**
 * 批准发放 (§5.2): pays a confirmed entry its reward. Refuses with `stale`
 * when it is no longer confirmed (paid, rejected meanwhile), `banned`,
 * `disabled`, `staff` (an account made official or listed since, O7),
 * `ree_not_public` and `over_budget` when the reward would not
 * fit what is left of the pool (an admin who lowered the places adds one
 * first). The bounty ends once every place is paid.
 */
export async function awardEntry(administratorId: string, entryId: string, now = new Date()): Promise<{ grantId: string; reward: number }> {
  return db().transaction(async (tx) => {
    await actingAdministrator(tx, administratorId);
    const locked = await lockEntry(tx, entryId);
    if (!locked) throw new AdminInputError('not_found');
    const { row, entry } = locked;
    if (entry.status !== 'approved') throw new AdminInputError('stale');
    if (await isBanned(tx, entry.userId)) throw new AdminInputError('banned');
    if (await isBountyStaff(tx, entry.userId)) throw new AdminInputError('staff');
    const [account] = await tx.select({ disabledAt: user.disabledAt, payoutMinCredits: user.payoutMinCredits }).from(user).where(eq(user.id, entry.userId));
    if (!account || account.disabledAt) throw new AdminInputError('disabled');
    if (!reeIsPublic(locked.ree)) throw new AdminInputError('ree_not_public');
    const reward = row.rewardCredits;
    if (row.awardedCredits + reward > row.budgetCredits) throw new AdminInputError('over_budget');
    const { grantId } = await grantReward(tx, { userId: entry.userId, entryId: entry.id, reeId: entry.reeId, amount: reward, bountyTitle: bountyTitle(row) }, now);
    const until = keepPublicUntil(now, row.keepPublicDays);
    await tx
      .update(bountyEntry)
      .set({ status: 'awarded', awardGrantId: grantId, awardedBy: administratorId, awardedAt: now, keepPublicUntil: until, payoutHoldNote: null })
      .where(eq(bountyEntry.id, entry.id));
    const awardedCredits = row.awardedCredits + reward;
    const [winners] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(bountyEntry)
      .where(and(eq(bountyEntry.bountyId, row.id), eq(bountyEntry.status, 'awarded')));
    const allPaid = (winners?.n ?? 0) >= row.maxWinners && (row.status === 'live' || row.status === 'full' || row.status === 'paused');
    await tx
      .update(bounty)
      .set({ awardedCredits, updatedAt: now, ...(allPaid ? { status: 'ended' as const, endedAt: now, featuredAt: null, revision: row.revision + 1 } : {}) })
      .where(eq(bounty.id, row.id));
    /* Every place paid: entries still waiting for a run close with the bounty (§2.2). */
    if (allPaid) await closeOpenEntries(tx, [row.id]);
    await audit(tx, {
      administratorId,
      action: 'bounty.award',
      target: row.id,
      before: { entry: entry.id, status: entry.status, awardedCredits: row.awardedCredits },
      after: { status: 'awarded', reward, grant: grantId, awardedCredits, keepPublicUntil: until.toISOString(), ...(allPaid ? { bounty: 'ended' } : {}) },
    });
    const minimum = await effectivePayoutMinimum(tx, account.payoutMinCredits);
    await notify(tx, { userId: entry.userId, kind: 'bounty_awarded', refId: entry.id, params: { ...noticeHead(row), ree: locked.ree.name, reward, minimum: minimum.credits, until: until.toISOString() } });
    return { grantId, reward };
  });
}

/** 暂缓: a confirmed entry's payment waits, with a 3–300 character reason; it stays confirmed and may be paid or rejected later. */
export async function holdAward(administratorId: string, entryId: string, rawNote: unknown): Promise<void> {
  const note = parseAdminReason(rawNote);
  if (!note) throw new AdminInputError('reason');
  await db().transaction(async (tx) => {
    await actingAdministrator(tx, administratorId);
    const locked = await lockEntry(tx, entryId);
    if (!locked) throw new AdminInputError('not_found');
    if (locked.entry.status !== 'approved') throw new AdminInputError('stale');
    await tx.update(bountyEntry).set({ payoutHoldNote: note }).where(eq(bountyEntry.id, entryId));
    await audit(tx, { administratorId, action: 'bounty.payout_hold', target: locked.row.id, before: { entry: entryId, note: locked.entry.payoutHoldNote }, after: { note } });
  });
}
