/**
 * 盲测审核 (docs/design/bounties.md §2.2, §9 admin-review): the passes
 * waiting for a person, and the three decisions on one -- confirm the pass
 * (it goes on to 奖励发放, O2), reject it with a reason its entrant sees (the
 * place goes back; the fee is not refunded and the run still counts), or ask
 * for more (the place is kept for at most 14 days, then the pass lapses).
 *
 * Every decision locks the bounty, the Ree and the entry in that order and
 * checks the entry is still where the page saw it (`stale` otherwise), so
 * two tabs never decide one pass twice. Opening a pass shows its hidden
 * questions, so it is audited (`bounty.run.view`); no audit entry carries a
 * question.
 */
import { asc, count, eq, sql } from 'drizzle-orm';
import { parseAdminReason } from '@/lib/domain/adjustments';
import { BOUNTY_LIMITS, COUNTED_RUN_STATUSES, type BountyText } from '@/lib/domain/bounty';
import { db, schema } from '@/lib/infra/db';
import { AdminInputError, assertConsole, audit, type Administrator } from '@/lib/services/admin';
import { openBountyRun, type RunView } from '@/lib/services/admin-bounty-runs';
import { actingAdministrator, givePlace, isBanned, lockEntry, noticeHead, reeIsPublic } from '@/lib/services/bounty-places';
import { overlapReport, type OverlapFlag } from '@/lib/services/bounty-overlap';
import { unchangedSources } from '@/lib/services/bounty-snapshot';
import { notify } from '@/lib/services/notices';

const { bounty, bountyEntry, bountyRun, ree, user } = schema;

export interface ReviewItem {
  entryId: string;
  bountyId: string;
  title: BountyText;
  user: { id: string; name: string };
  ree: { id: string; name: string; slug: string };
  runId: string;
  /** Which of this person's runs in this bounty passed: 1 for the first. */
  runNo: number;
  score: number | null;
  passedCount: number | null;
  totalCount: number;
  passedAt: Date | null;
  /** Due by then (7 days from when the Ree was public); null while it waits for its Ree, or for more. */
  reviewDueAt: Date | null;
  /** The place is kept until then: the Ree is still private, or more was asked for. */
  slotHeldUntil: Date | null;
  /** What was asked for, if more was. */
  reviewNote: string | null;
  overdue: boolean;
}

/** A pass's run number: the person's counted runs in this bounty up to and including it. */
const runNo = sql<number>`(select count(*)::int from ${bountyRun} r where r.bounty_id = ${bountyEntry.bountyId} and r.user_id = ${bountyEntry.userId} and r.trial_by is null and r.status in (${sql.raw(COUNTED_RUN_STATUSES.map((s) => `'${s}'`).join(', '))}) and r.created_at <= ${bountyRun.createdAt})`;

/** The passes waiting for review: overdue first, then by due date; passes still waiting for their Ree after. */
export async function reviewQueue(administrator: Administrator, now = new Date()): Promise<ReviewItem[]> {
  assertConsole(administrator);
  const rows = await db()
    .select({
      entryId: bountyEntry.id,
      bountyId: bountyEntry.bountyId,
      title: bounty.title,
      userId: user.id,
      userName: user.name,
      reeId: ree.id,
      reeName: ree.name,
      reeSlug: ree.slug,
      runId: bountyRun.id,
      runNo,
      score: bountyRun.score,
      passedCount: bountyRun.passedCount,
      totalCount: bountyRun.totalCount,
      passedAt: bountyRun.finishedAt,
      reviewDueAt: bountyEntry.reviewDueAt,
      slotHeldUntil: bountyEntry.slotHeldUntil,
      reviewNote: bountyEntry.reviewNote,
    })
    .from(bountyEntry)
    .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
    .innerJoin(user, eq(user.id, bountyEntry.userId))
    .innerJoin(ree, eq(ree.id, bountyEntry.reeId))
    .innerJoin(bountyRun, eq(bountyRun.id, bountyEntry.passingRunId))
    .where(eq(bountyEntry.status, 'pending_review'))
    .orderBy(sql`${bountyEntry.reviewDueAt} asc nulls last`, asc(bountyEntry.slotHeldUntil), asc(bountyEntry.id));
  return rows.map((row) => ({
    entryId: row.entryId,
    bountyId: row.bountyId,
    title: row.title,
    user: { id: row.userId, name: row.userName },
    ree: { id: row.reeId, name: row.reeName, slug: row.reeSlug },
    runId: row.runId,
    runNo: row.runNo,
    score: row.score,
    passedCount: row.passedCount,
    totalCount: row.totalCount,
    passedAt: row.passedAt,
    reviewDueAt: row.reviewDueAt,
    slotHeldUntil: row.slotHeldUntil,
    reviewNote: row.reviewNote,
    overdue: row.reviewDueAt !== null && row.reviewDueAt.getTime() < now.getTime(),
  }));
}

/** How many passes wait for review and appeals for a decision: the console's tab counts and overview line. */
export async function reviewCounts(): Promise<{ review: number; appeals: number; payouts: number }> {
  const [review] = await db().select({ n: count() }).from(bountyEntry).where(eq(bountyEntry.status, 'pending_review'));
  const [payouts] = await db().select({ n: count() }).from(bountyEntry).where(eq(bountyEntry.status, 'approved'));
  const [appeals] = await db().select({ n: count() }).from(schema.bountyAppeal).where(eq(schema.bountyAppeal.status, 'open'));
  return { review: review?.n ?? 0, appeals: appeals?.n ?? 0, payouts: payouts?.n ?? 0 };
}

export interface ReviewDetail extends ReviewItem {
  run: RunView;
  /** When the Ree became public and published, as far as review knows (its 7 days start then). */
  publicSince: Date | null;
  reePublic: boolean;
  /** Sources of the passing snapshot that are gone or whose text changed since (§3.2). */
  changedSince: number;
  /** Sources added or rewritten since the person's previous failed run, and that run's result; null when there was none. */
  addedSinceFailure: { added: number; passedCount: number | null; totalCount: number } | null;
  /** 查重 (§11.2): the snapshot's flagged sources, for the administrator only. */
  overlap: OverlapFlag[];
  /** Whether a reference-answer threshold is set (§11.2). */
  overlapThresholdSet: boolean;
}

/** One pass with its run question by question; null when it is not waiting for review. Audited (`bounty.run.view`). */
export async function openReview(administrator: Administrator, entryId: string, now = new Date()): Promise<ReviewDetail | null> {
  assertConsole(administrator);
  const item = (await reviewQueue(administrator, now)).find((row) => row.entryId === entryId);
  if (!item) return null;
  const [passing] = await db().select({ snapshot: bountyRun.snapshot }).from(bountyRun).where(eq(bountyRun.id, item.runId));
  const [target] = await db().select().from(ree).where(eq(ree.id, item.ree.id));
  const run = await openBountyRun(administrator, item.bountyId, item.runId);
  if (!passing || !target || !run) return null;
  const unchanged = await unchangedSources(db(), item.ree.id, passing.snapshot);
  const overlap = await overlapReport(item.runId);
  return {
    ...item,
    run,
    publicSince: item.reviewDueAt ? new Date(item.reviewDueAt.getTime() - BOUNTY_LIMITS.reviewDays * 86_400_000) : null,
    reePublic: reeIsPublic(target),
    changedSince: passing.snapshot.knowledge.length - unchanged.length,
    addedSinceFailure: overlap.sinceFailure,
    overlap: overlap.flags,
    overlapThresholdSet: overlap.thresholdSet,
  };
}

/* ------------------------------------------------------------- decisions */

/**
 * 确认过关: the pass goes on to 奖励发放 (`approved`, O2) and keeps its
 * place. Only a pass whose Ree is public and published now, of an account
 * not barred from bounties.
 */
export async function approveEntry(administratorId: string, entryId: string, now = new Date()): Promise<void> {
  await db().transaction(async (tx) => {
    await actingAdministrator(tx, administratorId);
    const locked = await lockEntry(tx, entryId);
    if (!locked) throw new AdminInputError('not_found');
    const { entry } = locked;
    if (entry.status !== 'pending_review') throw new AdminInputError('stale');
    if (!reeIsPublic(locked.ree)) throw new AdminInputError('ree_not_public');
    if (await isBanned(tx, entry.userId)) throw new AdminInputError('banned');
    await tx
      .update(bountyEntry)
      .set({ status: 'approved', approvedBy: administratorId, approvedAt: now, reviewedBy: administratorId, reviewedAt: now, reviewNote: null, slotHeldUntil: null, reviewDueAt: null })
      .where(eq(bountyEntry.id, entry.id));
    await audit(tx, { administratorId, action: 'bounty.approve', target: entry.bountyId, before: { entry: entry.id, status: entry.status }, after: { status: 'approved' } });
  });
}

/**
 * 驳回: a pass waiting for review, or one confirmed and waiting for payout,
 * is rejected with a 3–300 character reason its entrant sees. Its place
 * goes back; the fee stays paid and the run still counts; the entrant may
 * appeal once within 14 days (§4).
 */
export async function rejectEntry(administratorId: string, entryId: string, rawReason: unknown, now = new Date()): Promise<void> {
  const reason = parseAdminReason(rawReason);
  if (!reason) throw new AdminInputError('reason');
  await db().transaction(async (tx) => {
    await actingAdministrator(tx, administratorId);
    const locked = await lockEntry(tx, entryId);
    if (!locked) throw new AdminInputError('not_found');
    const { row, entry } = locked;
    if (entry.status !== 'pending_review' && entry.status !== 'approved') throw new AdminInputError('stale');
    await tx
      .update(bountyEntry)
      .set({ status: 'rejected', rejections: entry.rejections + 1, reviewNote: reason, reviewedBy: administratorId, reviewedAt: now, slotHeldUntil: null, reviewDueAt: null, payoutHoldNote: null })
      .where(eq(bountyEntry.id, entry.id));
    await givePlace(tx, row, now);
    await audit(tx, { administratorId, action: 'bounty.reject', target: row.id, before: { entry: entry.id, status: entry.status }, after: { status: 'rejected', reason, rejection: entry.rejections + 1 } });
    await notify(tx, { userId: entry.userId, kind: 'bounty_rejected', text: reason, refId: entry.id, params: { ...noticeHead(row), ree: locked.ree.name, reason: 'review' } });
  });
}

/**
 * 要求补充 (the intro or sample questions fall short): the pass stays
 * waiting, with a 3–300 character note its entrant sees, and keeps its place
 * for at most 14 days from the first request; asking again replaces the note
 * and keeps that deadline. Then it lapses like a Ree left private
 * (bounty-runs.ts `sweepHeldPlaces`). Confirming it later clears the note.
 */
export async function requestMore(administratorId: string, entryId: string, rawNote: unknown, now = new Date()): Promise<{ slotHeldUntil: Date }> {
  const note = parseAdminReason(rawNote);
  if (!note) throw new AdminInputError('reason');
  return db().transaction(async (tx) => {
    await actingAdministrator(tx, administratorId);
    const locked = await lockEntry(tx, entryId);
    if (!locked) throw new AdminInputError('not_found');
    const { entry } = locked;
    if (entry.status !== 'pending_review') throw new AdminInputError('stale');
    /* A request already open keeps its deadline: asking again changes the note, not the 14 days. */
    const asked = entry.reviewNote !== null && entry.slotHeldUntil !== null;
    const slotHeldUntil = asked ? entry.slotHeldUntil! : new Date(now.getTime() + BOUNTY_LIMITS.holdDays * 86_400_000);
    await tx.update(bountyEntry).set({ reviewNote: note, slotHeldUntil, reviewDueAt: null, reviewedBy: administratorId, reviewedAt: now }).where(eq(bountyEntry.id, entry.id));
    await audit(tx, { administratorId, action: 'bounty.request_more', target: entry.bountyId, before: { entry: entry.id }, after: { note, until: slotHeldUntil.toISOString(), ...(asked ? { again: true } : {}) } });
    return { slotHeldUntil };
  });
}
