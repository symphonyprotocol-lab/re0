/**
 * Blind tests (docs/design/bounties.md §3): starting one, an administrator's
 * trial run, and the cron that takes every run through answering, grading
 * and its end, with the sweeps beside it -- bounties past their deadline,
 * queued runs nobody can finish any more, places a pass holds too long, and
 * runs stuck past the six hours a grader may take.
 *
 * Locks are always taken bounty first, then the Ree (starting a run), then
 * the run, then the entry; a bounty that ends or is cancelled closes its
 * entries with no run going right after its own row. Money
 * moves in the same transaction as the run's status: a run's fee is held
 * when it starts, charged when it is graded, refunded when re0 could not
 * finish it. A run's place moves from `held` once, so a sweep that runs
 * twice never gives a place back twice.
 *
 * The questions never leave this module except to the models: logs carry the
 * run id, the question's position and an error name, nothing else (§3.6).
 */
import { and, asc, count, eq, gt, inArray, isNotNull, isNull, lt, lte, max, notInArray, or, sql } from 'drizzle-orm';
import {
  BOUNTY_LIMITS,
  COOLDOWN_NOTICE_WAIT_MS,
  COUNTED_RUN_STATUSES,
  OPEN_RUN_STATUSES,
  OVER_BOUNTY_STATUSES,
  PLACE_ENTRY_STATUSES,
  cooldownNoticeDecision,
  needsThirdGrading,
  newRunSeed,
  questionVerdict,
  runPasses,
  runPlan,
  runRefusal,
  runScore,
  passedCount,
  runsLeft,
  statusForPlaces,
  type BountyCitation,
  type BountyStatus,
  type QuestionResult,
  type RunRefusal,
  type RunSource,
  type StoredGrade,
} from '@/lib/domain/bounty';
import { citedIndexes, type Passage } from '@/lib/domain/answer';
import type { ReferenceGradeInput } from '@/lib/domain/answer-grade';
import { db, schema, type Executor, type Tx } from '@/lib/infra/db';
import { audit } from '@/lib/services/admin';
import { settleBan } from '@/lib/services/bounty-bans';
import { closeOpenEntries, isBountyStaff, noRunGoing, noticeHead, runCreatedAt } from '@/lib/services/bounty-places';
import { chargeRunFee, holdRunFee, refundRunFee } from '@/lib/services/bounty-ledger';
import { gradeReference } from '@/lib/services/answer-grader';
import { bountyModel, type BountyModel } from '@/lib/services/bounty-grader';
import { questionsForRun, wordingOf, type RunQuestion } from '@/lib/services/bounty-questions';
import { settleGoneRee } from '@/lib/services/bounty-keep-public';
import { takeSnapshot, unchangedSources } from '@/lib/services/bounty-snapshot';
import { publicRee } from '@/lib/services/explore';
import { streamGroundedAnswer } from '@/lib/services/grounded-answer';
import { answerable, retrieve } from '@/lib/services/retrieval';
import { notify } from '@/lib/services/notices';

const { bounty, bountyRun, bountyRunAnswer, bountyEntry, bountyBan, ree, knowledge } = schema;

/** A claimed run is someone's for this long; a runner that died lets it go after it. */
export const RUN_LEASE_MS = 10 * 60_000;

type RunRow = typeof bountyRun.$inferSelect;
type BountyRow = typeof bounty.$inferSelect;

/** The bounty's name in the ledger and notices: its title in its own language, else the other. */
function titleOf(row: Pick<BountyRow, 'title' | 'lang'>): string {
  return row.title[row.lang] || row.title[row.lang === 'zh' ? 'en' : 'zh'];
}

/** One place back: the run's place held, now released. Callers have locked the bounty; it is read again, so several in one transaction count right. */
async function givePlaceBack(tx: Tx, bountyId: string, now: Date): Promise<void> {
  const [row] = await tx.select({ status: bounty.status, maxWinners: bounty.maxWinners, slotsTaken: bounty.slotsTaken }).from(bounty).where(eq(bounty.id, bountyId));
  if (!row) return;
  const slotsTaken = Math.max(0, row.slotsTaken - 1);
  await tx
    .update(bounty)
    .set({ slotsTaken, status: statusForPlaces(row.status, { maxWinners: row.maxWinners, slotsTaken }), updatedAt: now })
    .where(eq(bounty.id, bountyId));
}

/** Why a run's Ree can no longer answer: deleted by its owner, or taken down by re0 (§11.3). Null while it can. */
type ReeGone = 'ree_gone' | 'ree_taken_down';
async function reeGone(executor: Executor, reeId: string): Promise<ReeGone | null> {
  const [row] = await executor.select({ deletedAt: ree.deletedAt, moderatedAt: ree.moderatedAt }).from(ree).where(eq(ree.id, reeId));
  if (!row || row.deletedAt) return 'ree_gone';
  return row.moderatedAt ? 'ree_taken_down' : null;
}

/** The entry a run belonged to, out of the bounty: withdrawn (its Ree deleted) or disqualified (taken down). Only while still `entered`. */
async function leaveEntry(tx: Tx, entryId: string | null, to: 'withdrawn' | 'disqualified', now: Date): Promise<void> {
  if (!entryId) return;
  await tx
    .update(bountyEntry)
    .set(to === 'withdrawn' ? { status: 'withdrawn', withdrawnAt: now } : { status: 'disqualified' })
    .where(and(eq(bountyEntry.id, entryId), eq(bountyEntry.status, 'entered')));
}

const isOver = (row: Pick<BountyRow, 'status'>) => (OVER_BOUNTY_STATUSES as readonly BountyStatus[]).includes(row.status);

/** A run that ended without a pass, in a bounty that is over: its entry closes, if still `entered` (`closeOpenEntries`). Callers have locked the bounty, then the run. */
async function closeIfOver(tx: Tx, row: Pick<BountyRow, 'status'>, entryId: string | null): Promise<void> {
  if (!entryId || !isOver(row)) return;
  await tx
    .update(bountyEntry)
    .set({ status: 'closed' })
    .where(and(eq(bountyEntry.id, entryId), eq(bountyEntry.status, 'entered')));
}

const lockBounty = async (tx: Tx, id: string) => (await tx.select().from(bounty).where(eq(bounty.id, id)).for('update'))[0] ?? null;
const lockRun = async (tx: Tx, id: string) => (await tx.select().from(bountyRun).where(eq(bountyRun.id, id)).for('update'))[0] ?? null;

/* ---------------------------------------------------------------- start */

export type StartRunResult = { ok: true; runId: string } | { ok: false; reason: RunRefusal | 'not_found' };

/**
 * Starts a blind test for the person's entry (§3.1), in one transaction:
 * locks the bounty and the entry, checks every rule, takes a place, holds
 * the fee and writes the queued run with its knowledge snapshot and the
 * order and wording of its questions. A balance too small throws
 * `InsufficientCredits`, and nothing is written.
 */
export async function startBountyRun(
  userId: string,
  entryId: string,
  input: { feeShown: number; via?: RunSource; apiKeyId?: string | null },
  now = new Date(),
): Promise<StartRunResult> {
  const [found] = await db().select({ bountyId: bountyEntry.bountyId, reeId: bountyEntry.reeId }).from(bountyEntry).where(eq(bountyEntry.id, entryId)).limit(1);
  if (!found) return { ok: false, reason: 'not_found' };
  return db().transaction(async (tx) => {
    /* Bounty, Ree, entry: the order entering and awarding take too, so deleting or taking down the Ree waits for this. */
    const row = await lockBounty(tx, found.bountyId);
    const [target] = await tx.select({ id: ree.id, deletedAt: ree.deletedAt, moderatedAt: ree.moderatedAt, systemPrompt: ree.systemPrompt }).from(ree).where(eq(ree.id, found.reeId)).for('update');
    const [entry] = await tx.select().from(bountyEntry).where(eq(bountyEntry.id, entryId)).for('update');
    if (!row || !entry || entry.userId !== userId || !target || entry.reeId !== target.id) return { ok: false, reason: 'not_found' } as const;
    const [ready] = await tx.select({ n: count() }).from(knowledge).where(and(eq(knowledge.reeId, target.id), ...answerable()));
    const [banned] = await tx.select({ userId: bountyBan.userId }).from(bountyBan).where(eq(bountyBan.userId, userId)).limit(1);
    const staff = await isBountyStaff(tx, userId);
    const mine = and(eq(bountyRun.bountyId, row.id), eq(bountyRun.userId, userId));
    const [used] = await tx.select({ n: count() }).from(bountyRun).where(and(mine, inArray(bountyRun.status, [...COUNTED_RUN_STATUSES])));
    const [open] = await tx.select({ id: bountyRun.id }).from(bountyRun).where(and(mine, inArray(bountyRun.status, [...OPEN_RUN_STATUSES]))).limit(1);
    const [failed] = await tx.select({ at: max(bountyRun.finishedAt) }).from(bountyRun).where(and(mine, eq(bountyRun.status, 'failed')));
    const refusal = runRefusal(
      {
        bounty: row,
        entry,
        ree: { ...target, readySources: ready?.n ?? 0 },
        staff,
        banned: Boolean(banned),
        runsUsed: used?.n ?? 0,
        hasOpenRun: Boolean(open),
        lastFailedAt: failed?.at ?? null,
        feeShown: input.feeShown,
      },
      now,
    );
    if (refusal) return { ok: false, reason: refusal } as const;
    const runId = await writeRun(tx, row, { reeId: target.id, systemPrompt: target.systemPrompt, entryId, userId, via: input.via ?? 'web', apiKeyId: input.apiKeyId ?? null }, now);
    if (row.runFeeCredits > 0) {
      const holdId = await holdRunFee(tx, { userId, runId, reeId: target.id, fee: row.runFeeCredits, bountyTitle: titleOf(row) }, now);
      await tx.update(bountyRun).set({ holdId }).where(eq(bountyRun.id, runId));
    }
    const slotsTaken = row.slotsTaken + 1;
    await tx
      .update(bounty)
      .set({ slotsTaken, status: statusForPlaces(row.status, { maxWinners: row.maxWinners, slotsTaken }), lockedAt: row.lockedAt ?? now, updatedAt: now })
      .where(eq(bounty.id, row.id));
    return { ok: true, runId } as const;
  });
}

/** The run row and one answer row per question, in the run's own order and wording. */
async function writeRun(
  tx: Tx,
  row: BountyRow,
  input: { reeId: string; systemPrompt: string; entryId: string | null; userId: string | null; via: RunSource; apiKeyId: string | null; trialBy?: string },
  now: Date,
): Promise<string> {
  const questions = await questionsForRun(tx, row.id);
  const seed = newRunSeed();
  const plan = runPlan(
    seed,
    questions.map((question) => ({ id: question.id, variants: question.variants.flatMap((variant, at) => (variant.draft || !variant.text.trim() ? [] : [at + 1])) })),
  );
  const snapshot = await takeSnapshot(tx, input.reeId, input.systemPrompt, now);
  const trial = Boolean(input.trialBy);
  const [run] = await tx
    .insert(bountyRun)
    .values({
      bountyId: row.id,
      entryId: input.entryId,
      reeId: input.reeId,
      userId: input.userId,
      trialBy: input.trialBy ?? null,
      status: 'queued',
      slotState: trial ? 'none' : 'held',
      feeCredits: trial ? 0 : row.runFeeCredits,
      seed,
      snapshot,
      systemPrompt: input.systemPrompt,
      totalCount: questions.length,
      via: input.via,
      apiKeyId: trial ? null : input.apiKeyId,
      createdAt: now,
    })
    .returning({ id: bountyRun.id });
  if (plan.length) await tx.insert(bountyRunAnswer).values(plan.map((item) => ({ runId: run!.id, questionId: item.id, position: item.position, variant: item.variant })));
  return run!.id;
}

export type TrialRefusal = 'not_found' | 'closed' | 'ree_not_found' | 'ree_private' | 'ree_not_ready' | 'no_questions' | 'questions_incomplete' | 'trial_running';

/**
 * An administrator's trial run (§2.3, §9): a public, published Ree, against
 * a draft or a published bounty, paid by re0 -- no entry, no place, no fee.
 * Only one at a time per bounty. Its answers, with the passages they cite,
 * are for the console alone; a private Ree is refused so a trial never shows
 * knowledge its owner kept to themselves.
 */
export async function startTrialRun(administratorId: string, bountyId: string, reeRef: string, now = new Date()): Promise<{ ok: true; runId: string } | { ok: false; reason: TrialRefusal }> {
  const ref = reeRef.trim();
  if (!ref) return { ok: false, reason: 'ree_not_found' };
  const byId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref);
  return db().transaction(async (tx) => {
    const row = await lockBounty(tx, bountyId);
    if (!row) return { ok: false, reason: 'not_found' } as const;
    if (row.status === 'ended' || row.status === 'cancelled') return { ok: false, reason: 'closed' } as const;
    const [target] = await tx
      .select({ id: ree.id, systemPrompt: ree.systemPrompt })
      .from(ree)
      .where(and(byId ? eq(ree.id, ref) : eq(ree.slug, ref.replace(/^@/, '')), isNull(ree.deletedAt)))
      .limit(1);
    if (!target) return { ok: false, reason: 'ree_not_found' } as const;
    if (!(await isPublicRee(tx, target.id))) return { ok: false, reason: 'ree_private' } as const;
    const [ready] = await tx.select({ n: count() }).from(knowledge).where(and(eq(knowledge.reeId, target.id), ...answerable()));
    if (!ready?.n) return { ok: false, reason: 'ree_not_ready' } as const;
    const questions = await questionsForRun(tx, row.id);
    if (questions.length === 0) return { ok: false, reason: 'no_questions' } as const;
    if (questions.some((question) => !question.question.trim() || (question.kind === 'answer' && (!question.referenceAnswer.trim() || question.rubric.length === 0)))) {
      return { ok: false, reason: 'questions_incomplete' } as const;
    }
    const [running] = await tx
      .select({ id: bountyRun.id })
      .from(bountyRun)
      .where(and(eq(bountyRun.bountyId, row.id), isNotNull(bountyRun.trialBy), inArray(bountyRun.status, [...OPEN_RUN_STATUSES])))
      .limit(1);
    if (running) return { ok: false, reason: 'trial_running' } as const;
    const runId = await writeRun(tx, row, { reeId: target.id, systemPrompt: target.systemPrompt, entryId: null, userId: null, via: 'web', apiKeyId: null, trialBy: administratorId }, now);
    await audit(tx, { administratorId, action: 'bounty.trial', target: row.id, after: { run: runId, ree: target.id, questions: questions.length } });
    return { ok: true, runId } as const;
  });
}

/* --------------------------------------------------------------- endings */

const isOpen = (run: Pick<RunRow, 'status'>) => (OPEN_RUN_STATUSES as readonly string[]).includes(run.status);

/**
 * A run re0 could not finish (`error`), or one that never started and no
 * longer can (`cancelled`): the fee back, the place back, not counted; with
 * `entryTo`, the entry leaves the bounty too. Does nothing to a run already
 * over. Callers have locked the bounty, then the run.
 */
async function closeRun(tx: Tx, row: BountyRow, run: RunRow, status: 'error' | 'cancelled', code: string, now: Date, entryTo?: 'withdrawn' | 'disqualified'): Promise<boolean> {
  if (!isOpen(run) || (status === 'cancelled' && run.status !== 'queued')) return false;
  if (run.holdId) await refundRunFee(tx, { holdId: run.holdId, runId: run.id, reeId: run.reeId, bountyTitle: titleOf(row) }, now);
  const held = run.slotState === 'held';
  await tx
    .update(bountyRun)
    .set({ status, errorCode: code, slotState: held ? 'released' : run.slotState, claimedAt: null, finishedAt: now })
    .where(eq(bountyRun.id, run.id));
  if (held) await givePlaceBack(tx, row.id, now);
  if (entryTo) await leaveEntry(tx, run.entryId, entryTo, now);
  await closeIfOver(tx, row, run.entryId);
  if (run.userId && status === 'error') {
    await notify(tx, { userId: run.userId, kind: 'bounty_run_error', refId: run.id, params: { bounty: row.id, titleZh: row.title.zh, titleEn: row.title.en, fee: run.feeCredits } });
  }
  return true;
}

export async function abandonRun(runId: string, status: 'error' | 'cancelled', code: string, now = new Date(), entryTo?: 'withdrawn' | 'disqualified'): Promise<boolean> {
  const [head] = await db().select({ bountyId: bountyRun.bountyId }).from(bountyRun).where(eq(bountyRun.id, runId)).limit(1);
  if (!head) return false;
  return db().transaction(async (tx) => {
    const row = await lockBounty(tx, head.bountyId);
    const run = await lockRun(tx, runId);
    if (!row || !run) return false;
    return closeRun(tx, row, run, status, code, now, entryTo);
  });
}

/** Cancelling a bounty (§2.1): its queued runs are cancelled and refunded in the same transaction. The bounty is locked. */
export async function cancelQueuedRuns(tx: Tx, bountyId: string, now: Date): Promise<number> {
  const [row] = await tx.select().from(bounty).where(eq(bounty.id, bountyId));
  if (!row) return 0;
  const queued = await tx.select().from(bountyRun).where(and(eq(bountyRun.bountyId, bountyId), eq(bountyRun.status, 'queued'))).orderBy(asc(bountyRun.createdAt)).for('update');
  let done = 0;
  for (const run of queued) if (await closeRun(tx, row, run, 'cancelled', 'cancelled', now)) done += 1;
  return done;
}

/**
 * A started run whose Ree went away (§11.3). Deleted by its owner: the run
 * fails (`ree_gone`), the fee is kept, the place goes back and the entry is
 * withdrawn. Taken down by re0: an error, refunded, the place back, the
 * entry disqualified. Callers have locked the bounty, then the run.
 */
async function endForRee(tx: Tx, row: BountyRow, run: RunRow, gone: ReeGone, now: Date): Promise<boolean> {
  if (!isOpen(run)) return false;
  if (gone === 'ree_taken_down') return closeRun(tx, row, run, 'error', gone, now, 'disqualified');
  if (run.holdId) await chargeRunFee(tx, { holdId: run.holdId, runId: run.id, reeId: run.reeId, bountyTitle: titleOf(row) }, now);
  const held = run.slotState === 'held';
  await tx
    .update(bountyRun)
    .set({ status: 'failed', errorCode: gone, slotState: held ? 'released' : run.slotState, claimedAt: null, finishedAt: now })
    .where(eq(bountyRun.id, run.id));
  if (held) await givePlaceBack(tx, row.id, now);
  await leaveEntry(tx, run.entryId, 'withdrawn', now);
  return true;
}

async function endRunForRee(runId: string, now: Date): Promise<boolean> {
  const [head] = await db().select({ bountyId: bountyRun.bountyId }).from(bountyRun).where(eq(bountyRun.id, runId)).limit(1);
  if (!head) return false;
  return db().transaction(async (tx) => {
    const row = await lockBounty(tx, head.bountyId);
    const run = await lockRun(tx, runId);
    if (!row || !run) return false;
    const gone = await reeGone(tx, run.reeId);
    return gone ? endForRee(tx, row, run, gone, now) : false;
  });
}

/** Whether the Ree may be reviewed now: public, published, not taken down, not deleted. */
async function isPublicRee(tx: Tx, reeId: string): Promise<boolean> {
  const [row] = await tx.select({ id: ree.id }).from(ree).where(and(eq(ree.id, reeId), publicRee())).limit(1);
  return Boolean(row);
}

/**
 * A graded run's end (§3.5): the fee charged, the score and count written;
 * a pass keeps its place and sends the entry to review (or to wait for the
 * Ree to go public), a failure gives the place back and starts the cooldown.
 */
async function finishRun(runId: string, now: Date): Promise<boolean> {
  const [head] = await db().select({ bountyId: bountyRun.bountyId }).from(bountyRun).where(eq(bountyRun.id, runId)).limit(1);
  if (!head) return false;
  return db().transaction(async (tx) => {
    const row = await lockBounty(tx, head.bountyId);
    const run = await lockRun(tx, runId);
    if (!row || !run || run.status !== 'grading') return false;
    /* Read again under the lock: a Ree deleted or taken down while it was graded neither passes nor keeps a place. */
    const gone = await reeGone(tx, run.reeId);
    if (gone) return endForRee(tx, row, run, gone, now);
    const answers = await tx
      .select({ passed: bountyRunAnswer.passed, grades: bountyRunAnswer.grades, kind: schema.bountyQuestion.kind })
      .from(bountyRunAnswer)
      .innerJoin(schema.bountyQuestion, eq(schema.bountyQuestion.id, bountyRunAnswer.questionId))
      .where(eq(bountyRunAnswer.runId, run.id));
    if (answers.some((answer) => answer.passed === null)) return false;
    const results: QuestionResult[] = answers.map((answer) => ({ kind: answer.kind, passed: answer.passed === true, accuracies: answer.grades.map((grade) => grade.accuracy) }));
    const passed = runPasses(results);
    const counts = { passedCount: passedCount(results), score: runScore(results), finishedAt: now, claimedAt: null };
    if (run.trialBy) {
      await tx.update(bountyRun).set({ ...counts, status: passed ? 'passed' : 'failed' }).where(eq(bountyRun.id, run.id));
      return true;
    }
    if (run.holdId) await chargeRunFee(tx, { holdId: run.holdId, runId: run.id, reeId: run.reeId, bountyTitle: titleOf(row) }, now);
    const [entry] = run.entryId ? await tx.select().from(bountyEntry).where(eq(bountyEntry.id, run.entryId)).for('update') : [];
    const [target] = await tx.select({ name: ree.name }).from(ree).where(eq(ree.id, run.reeId));
    const params = { bounty: row.id, titleZh: row.title.zh, titleEn: row.title.en, ree: target?.name ?? '', score: counts.score, passed: counts.passedCount, total: run.totalCount };
    if (passed && entry?.status === 'entered') {
      const open = await isPublicRee(tx, run.reeId);
      const holdUntil = new Date(now.getTime() + BOUNTY_LIMITS.holdDays * 86_400_000);
      await tx.update(bountyRun).set({ ...counts, status: 'passed', slotState: 'kept' }).where(eq(bountyRun.id, run.id));
      await tx
        .update(bountyEntry)
        .set({
          status: 'pending_review',
          passingRunId: run.id,
          slotHeldUntil: open ? null : holdUntil,
          reviewDueAt: open ? new Date(now.getTime() + BOUNTY_LIMITS.reviewDays * 86_400_000) : null,
        })
        .where(eq(bountyEntry.id, entry.id));
      await notify(tx, { userId: run.userId!, kind: 'bounty_run_passed', refId: run.id, params: { ...params, public: open ? 1 : 0, until: open ? null : holdUntil.toISOString() } });
      return true;
    }
    /* A failure, or a pass whose entry was withdrawn or disqualified meanwhile: the place goes back either way. */
    const failedRun = !passed;
    await tx
      .update(bountyRun)
      .set({ ...counts, status: passed ? 'passed' : 'failed', slotState: 'released', cooldownNotice: failedRun && row.runCooldownMinutes > 0 ? 'pending' : null })
      .where(eq(bountyRun.id, run.id));
    await givePlaceBack(tx, row.id, now);
    await closeIfOver(tx, row, run.entryId);
    if (failedRun) {
      const [used] = await tx
        .select({ n: count() })
        .from(bountyRun)
        .where(and(eq(bountyRun.bountyId, row.id), eq(bountyRun.userId, run.userId!), inArray(bountyRun.status, [...COUNTED_RUN_STATUSES])));
      const left = runsLeft(row.maxRunsPerUser, used?.n ?? 0);
      const after = left > 0 && row.runCooldownMinutes > 0 ? new Date(now.getTime() + row.runCooldownMinutes * 60_000).toISOString() : null;
      await notify(tx, { userId: run.userId!, kind: 'bounty_run_failed', refId: run.id, params: { ...params, left, after } });
    }
    return true;
  });
}

/* ---------------------------------------------------------------- sweeps */

const RUNNING: readonly BountyStatus[] = ['live', 'paused', 'full'];

/**
 * Bounties past their deadline end (§2.1); runs already started finish, and
 * entries with none going close in the same transaction. One bounty per
 * transaction, each locked and read again first: two ticks at once never
 * hold one bounty while waiting for another, and the second finds it ended.
 */
export async function endPastDeadlines(now = new Date()): Promise<number> {
  const due = await db()
    .select({ id: bounty.id })
    .from(bounty)
    .where(and(inArray(bounty.status, [...RUNNING]), lt(bounty.deadlineAt, now)))
    .orderBy(asc(bounty.id));
  let ended = 0;
  for (const { id } of due) {
    const done = await db().transaction(async (tx) => {
      const row = await lockBounty(tx, id);
      if (!row || !RUNNING.includes(row.status) || row.deadlineAt >= now) return false;
      await tx.update(bounty).set({ status: 'ended', endedAt: now, featuredAt: null, updatedAt: now, revision: row.revision + 1 }).where(eq(bounty.id, id));
      await closeOpenEntries(tx, [id]);
      return true;
    });
    if (done) ended += 1;
  }
  return ended;
}

/**
 * A backstop for entries a bounty that is over should have closed (§2.2):
 * `entered`, no run going, in a bounty ended or cancelled -- left by the
 * version running while migration 0111 was applied, say. A batch of bounties
 * at a time, each locked first, then its entries (`closeOpenEntries`).
 * Idempotent: a bounty with nothing left to close is not picked again.
 */
export async function closeLeftoverEntries(limit = 50): Promise<number> {
  const rows = await db()
    .selectDistinct({ bountyId: bountyEntry.bountyId })
    .from(bountyEntry)
    .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
    .where(and(eq(bountyEntry.status, 'entered'), inArray(bounty.status, [...OVER_BOUNTY_STATUSES]), noRunGoing))
    .limit(limit);
  let closed = 0;
  for (const { bountyId } of rows) {
    closed += await db().transaction(async (tx) => {
      const row = await lockBounty(tx, bountyId);
      return row && isOver(row) ? closeOpenEntries(tx, [row.id]) : 0;
    });
  }
  return closed;
}

/**
 * Queued runs that can no longer run: their bounty was cancelled, or their
 * Ree deleted or taken down (§2.3). Refunded; an entry whose Ree went away
 * leaves the bounty as a started run's would (withdrawn, or disqualified).
 */
export async function cancelStrandedRuns(now = new Date(), limit = 50): Promise<number> {
  const rows = await db()
    .select({ id: bountyRun.id, deletedAt: ree.deletedAt, moderatedAt: ree.moderatedAt })
    .from(bountyRun)
    .innerJoin(bounty, eq(bounty.id, bountyRun.bountyId))
    .innerJoin(ree, eq(ree.id, bountyRun.reeId))
    .where(and(eq(bountyRun.status, 'queued'), sql`(${bounty.status} = 'cancelled' or ${ree.deletedAt} is not null or ${ree.moderatedAt} is not null)`))
    .limit(limit);
  let done = 0;
  for (const row of rows) {
    const entryTo = row.deletedAt ? 'withdrawn' : row.moderatedAt ? 'disqualified' : undefined;
    if (await abandonRun(row.id, 'cancelled', 'cancelled', now, entryTo)) done += 1;
  }
  return done;
}

/** Started runs whose Ree was deleted or taken down (§11.3); the runner also checks before each step. */
export async function endRunsForGoneRees(now = new Date(), limit = 50): Promise<number> {
  const rows = await db()
    .select({ id: bountyRun.id })
    .from(bountyRun)
    .innerJoin(ree, eq(ree.id, bountyRun.reeId))
    .where(and(inArray(bountyRun.status, ['running', 'grading']), sql`(${ree.deletedAt} is not null or ${ree.moderatedAt} is not null)`))
    .limit(limit);
  let done = 0;
  for (const row of rows) if (await endRunForRee(row.id, now)) done += 1;
  return done;
}

/**
 * Runs past the six hours answering and grading may take (§2.3, §3.4), and
 * runs still queued six hours after they were started (a cron that stopped
 * must not hold fees and places for ever): an error, refunded.
 */
export async function failStaleRuns(now = new Date(), limit = 50): Promise<number> {
  const before = new Date(now.getTime() - BOUNTY_LIMITS.gradingWaitHours * 3_600_000);
  const rows = await db()
    .select({ id: bountyRun.id, status: bountyRun.status })
    .from(bountyRun)
    .where(or(and(inArray(bountyRun.status, ['running', 'grading']), lt(bountyRun.startedAt, before)), and(eq(bountyRun.status, 'queued'), lt(bountyRun.createdAt, before))))
    .limit(limit);
  let done = 0;
  for (const row of rows) if (await abandonRun(row.id, 'error', row.status === 'queued' ? 'queue_timeout' : 'timeout', now)) done += 1;
  return done;
}

/**
 * A backstop for what a ban or a Ree going away settles once it commits
 * (`settleBan`, `settleGoneRee`, each in transactions of its own): open
 * entries still standing for a barred account, or for a Ree deleted or
 * taken down, are settled here, should the process have stopped in between.
 * Both are idempotent; a ban lifted meanwhile settles nothing. Entries a
 * bounty that is over left `entered` are closed too (`closeLeftoverEntries`).
 */
export async function settleLeftovers(now = new Date(), limit = 50): Promise<number> {
  const open = inArray(bountyEntry.status, ['entered', 'pending_review', 'approved']);
  const barred = await db()
    .selectDistinct({ userId: bountyEntry.userId })
    .from(bountyEntry)
    .innerJoin(schema.bountyBan, eq(schema.bountyBan.userId, bountyEntry.userId))
    .where(open)
    .limit(limit);
  const gone = await db()
    .selectDistinct({ reeId: bountyEntry.reeId, deletedAt: ree.deletedAt })
    .from(bountyEntry)
    .innerJoin(ree, eq(ree.id, bountyEntry.reeId))
    .where(and(open, or(isNotNull(ree.deletedAt), isNotNull(ree.moderatedAt))))
    .limit(limit);
  let settled = 0;
  for (const { userId } of barred) {
    const done = await settleBan(userId, now);
    settled += done.disqualified + done.rejected;
  }
  for (const item of gone) settled += await settleGoneRee(item.reeId, item.deletedAt ? 'deleted' : 'taken_down', now);
  settled += await closeLeftoverEntries(limit);
  return settled;
}

/**
 * Passes waiting for their Ree to go public (§2.2): once it is public and
 * published, the seven days of review start; after 14 days still private,
 * the entry is rejected and the place goes back. A pass held because more
 * was asked for (`review_note`) waits for review either way.
 */
export async function sweepHeldPlaces(now = new Date(), limit = 50): Promise<{ opened: number; lapsed: number }> {
  const opened = await db()
    .update(bountyEntry)
    .set({ slotHeldUntil: null, reviewDueAt: new Date(now.getTime() + BOUNTY_LIMITS.reviewDays * 86_400_000) })
    .where(
      and(
        eq(bountyEntry.status, 'pending_review'),
        isNotNull(bountyEntry.slotHeldUntil),
        isNull(bountyEntry.reviewNote),
        sql`${bountyEntry.slotHeldUntil} >= ${now}`,
        /* A typed subquery: its columns are named with their table, so none can resolve to the entry's by accident. */
        inArray(bountyEntry.reeId, db().select({ id: ree.id }).from(ree).where(publicRee())),
      ),
    )
    .returning({ id: bountyEntry.id });
  const lapsed = await db()
    .select({ id: bountyEntry.id, bountyId: bountyEntry.bountyId })
    .from(bountyEntry)
    .where(and(eq(bountyEntry.status, 'pending_review'), lt(bountyEntry.slotHeldUntil, now)))
    .orderBy(asc(bountyEntry.slotHeldUntil))
    .limit(limit);
  let rejected = 0;
  for (const item of lapsed) {
    const done = await db().transaction(async (tx) => {
      const row = await lockBounty(tx, item.bountyId);
      const [entry] = await tx.select().from(bountyEntry).where(eq(bountyEntry.id, item.id)).for('update');
      if (!row || !entry || entry.status !== 'pending_review' || !entry.slotHeldUntil || entry.slotHeldUntil >= now) return false;
      await tx
        .update(bountyEntry)
        .set({ status: 'rejected', rejections: entry.rejections + 1, slotHeldUntil: null, reviewDueAt: null, reviewedAt: now })
        .where(eq(bountyEntry.id, entry.id));
      await givePlaceBack(tx, row.id, now);
      const [target] = await tx.select({ name: ree.name }).from(ree).where(eq(ree.id, entry.reeId));
      await notify(tx, { userId: entry.userId, kind: 'bounty_rejected', refId: entry.id, params: { bounty: row.id, titleZh: row.title.zh, titleEn: row.title.en, ree: target?.name ?? '', reason: entry.reviewNote ? 'more_lapsed' : 'not_public' } });
      return true;
    });
    if (done) rejected += 1;
  }
  return { opened: opened.length, lapsed: rejected };
}

/* ------------------------------------------------------ cooldown notices */

/** The cooldown sweep's own limits per tick (§10.2): how many runs it looks at, and for how long. */
export const COOLDOWN_SWEEP = { limit: 50, ms: 10_000 } as const;

export type CooldownOutcome = 'sent' | 'skipped' | 'waiting' | 'none';

/**
 * Failed runs whose cooldown is over (§10.2, O15): one `bounty_cooldown_over`
 * notice each, only when the person really may run again. A paused or full
 * bounty is waited for, up to 24 hours from when the cooldown was first seen
 * over; anything that rules the next run out drops the notice for good.
 * Picks only the runs that may move now: unseen, sendable, closed, or past
 * the wait. One run failing to settle is logged by id and left for the next
 * tick.
 */
export async function sendCooldownNotices(now = new Date(), limits: { limit: number; ms: number } = COOLDOWN_SWEEP): Promise<{ sent: number; skipped: number; waiting: number }> {
  const started = Date.now();
  const waited = new Date(now.getTime() - COOLDOWN_NOTICE_WAIT_MS);
  const rows = await db()
    .select({ id: bountyRun.id, bountyId: bountyRun.bountyId })
    .from(bountyRun)
    .innerJoin(bounty, eq(bounty.id, bountyRun.bountyId))
    .where(
      and(
        eq(bountyRun.cooldownNotice, 'pending'),
        sql`${bountyRun.finishedAt} + make_interval(mins => ${bounty.runCooldownMinutes}) <= ${now}`,
        or(
          isNull(bountyRun.cooldownOverAt),
          lte(bountyRun.cooldownOverAt, waited),
          and(eq(bounty.status, 'live'), lt(bounty.slotsTaken, bounty.maxWinners)),
          notInArray(bounty.status, ['live', 'full', 'paused']),
          lt(bounty.deadlineAt, now),
        ),
      ),
    )
    .orderBy(asc(bountyRun.finishedAt))
    .limit(limits.limit);
  const done = { sent: 0, skipped: 0, waiting: 0 };
  for (const row of rows) {
    if (Date.now() - started > limits.ms) break;
    try {
      const outcome = await settleCooldownNotice(row.id, row.bountyId, now);
      if (outcome !== 'none') done[outcome] += 1;
    } catch (error) {
      console.warn(`bounty run ${row.id} cooldown notice failed: ${error instanceof Error ? error.name : 'unknown'}`);
    }
  }
  return done;
}

/**
 * One failed run's notice, decided again under the locks a run's start takes
 * first (the bounty, then this run), so it never races a start, a finish or
 * another tick: whichever comes second sees what the first did, and only one
 * notice is ever written.
 */
export async function settleCooldownNotice(runId: string, bountyId: string, now = new Date()): Promise<CooldownOutcome> {
  return db().transaction(async (tx) => {
    const row = await lockBounty(tx, bountyId);
    const run = await lockRun(tx, runId);
    if (!row || !run || run.bountyId !== row.id || run.status !== 'failed' || run.cooldownNotice !== 'pending' || !run.userId || !run.finishedAt) return 'none';
    const userId = run.userId;
    const mine = and(eq(bountyRun.bountyId, row.id), eq(bountyRun.userId, userId));
    const [entry] = run.entryId ? await tx.select({ status: bountyEntry.status }).from(bountyEntry).where(eq(bountyEntry.id, run.entryId)) : [];
    const [target] = await tx.select({ name: ree.name, deletedAt: ree.deletedAt, moderatedAt: ree.moderatedAt }).from(ree).where(eq(ree.id, run.reeId));
    const [ready] = await tx.select({ n: count() }).from(knowledge).where(and(eq(knowledge.reeId, run.reeId), ...answerable()));
    const [account] = await tx.select({ disabledAt: schema.user.disabledAt }).from(schema.user).where(eq(schema.user.id, userId));
    const [banned] = await tx.select({ userId: bountyBan.userId }).from(bountyBan).where(eq(bountyBan.userId, userId)).limit(1);
    const [passed] = await tx.select({ id: bountyRun.id }).from(bountyRun).where(and(mine, eq(bountyRun.status, 'passed'))).limit(1);
    const [placed] = await tx
      .select({ id: bountyEntry.id })
      .from(bountyEntry)
      .where(and(eq(bountyEntry.bountyId, row.id), eq(bountyEntry.userId, userId), inArray(bountyEntry.status, [...PLACE_ENTRY_STATUSES])))
      .limit(1);
    const [used] = await tx.select({ n: count() }).from(bountyRun).where(and(mine, inArray(bountyRun.status, [...COUNTED_RUN_STATUSES])));
    const [later] = await tx.select({ id: bountyRun.id }).from(bountyRun).where(and(mine, gt(bountyRun.createdAt, runCreatedAt(run.id)))).limit(1);
    const decision = cooldownNoticeDecision(
      {
        bounty: row,
        run: { finishedAt: run.finishedAt, cooldownOverAt: run.cooldownOverAt },
        entry: entry ?? null,
        /* A Ree that is gone reads as deleted. */
        ree: target ? { deletedAt: target.deletedAt, moderatedAt: target.moderatedAt, readySources: ready?.n ?? 0 } : { deletedAt: now, moderatedAt: null, readySources: 0 },
        staff: await isBountyStaff(tx, userId),
        banned: Boolean(banned),
        disabled: !account || Boolean(account.disabledAt),
        passedHere: Boolean(passed || placed),
        runsUsed: used?.n ?? 0,
        laterRun: Boolean(later),
      },
      now,
    );
    if (decision === 'early') return 'none';
    const seen = run.cooldownOverAt ?? now;
    if (decision === 'wait') {
      if (!run.cooldownOverAt) await tx.update(bountyRun).set({ cooldownOverAt: seen }).where(eq(bountyRun.id, run.id));
      return 'waiting';
    }
    await tx
      .update(bountyRun)
      .set({ cooldownNotice: decision === 'send' ? 'sent' : 'skipped', cooldownOverAt: seen })
      .where(eq(bountyRun.id, run.id));
    if (decision === 'skip') return 'skipped';
    const left = runsLeft(row.maxRunsPerUser, used?.n ?? 0);
    await notify(tx, { userId, kind: 'bounty_cooldown_over', refId: run.id, params: { ...noticeHead(row), ree: target?.name ?? '', left, fee: row.runFeeCredits } });
    return 'sent';
  });
}

/* ---------------------------------------------------------------- runner */

/** Answers one question (§3.3); the runner's model calls, replaceable in tests. */
export type AnswerQuestion = (input: { reeId: string; reeName: string; systemPrompt: string; lang: 'zh' | 'en'; wording: string; sources: readonly string[]; model: BountyModel }) => Promise<{ state: 'answered'; text: string; citations: BountyCitation[] } | { state: 'no_answer' }>;
/** Grades one answer once (§3.4). */
export type GradeAnswer = (input: ReferenceGradeInput, model: BountyModel, swap: boolean) => Promise<StoredGrade>;

export const answerQuestion: AnswerQuestion = async ({ reeId, reeName, systemPrompt, lang, wording, sources, model }) => {
  const found = await retrieve(reeId, wording, undefined, { sources });
  if (!found.evidence || found.passages.length === 0) return { state: 'no_answer' };
  const { declined, text } = await streamGroundedAnswer({ generation: model, ree: { id: reeId, name: reeName, systemPrompt }, lang, subject: wording, passages: found.passages, turns: [] }, () => undefined);
  if (declined || !text.trim()) return { state: 'no_answer' };
  return { state: 'answered', text: text.trim(), citations: citationsOf(text, found.passages) };
};

/** The passages the answer cites, under its numbers, with their text for the grader and review. */
function citationsOf(text: string, passages: readonly Passage[]): BountyCitation[] {
  return citedIndexes(text, passages.length)
    .sort((a, b) => a - b)
    .map((n) => {
      const passage = passages[n - 1]!;
      return { n, chunkId: passage.chunkId, knowledgeId: passage.knowledgeId, title: passage.title, content: passage.content };
    });
}

export const gradeAnswer: GradeAnswer = (input, model, swap) => gradeReference(input, model, swap);

export interface RunnerDeps {
  answer?: AnswerQuestion;
  grade?: GradeAnswer;
  now?: () => Date;
}

/** Thrown inside a run's step when the grader is not there: the run waits in `grading`, up to six hours. */
class GraderAway extends Error {}

/**
 * Claims one open run nobody holds (or whose runner's lease ran out); a
 * queued one starts running. Never one the sweeps are about to close: a
 * queued run of a cancelled bounty, or any run whose Ree was deleted or
 * taken down. (A started run of a cancelled bounty finishes, §11.3.)
 */
async function claimRun(now: Date): Promise<RunRow | null> {
  const stale = new Date(now.getTime() - RUN_LEASE_MS);
  const rows = await db().execute<{ id: string }>(sql`
    update ${bountyRun} set
      claimed_at = ${now},
      status = case when ${bountyRun.status} = 'queued' then 'running' else ${bountyRun.status} end,
      started_at = coalesce(${bountyRun.startedAt}, ${now}),
      attempts = ${bountyRun.attempts} + 1
    where ${bountyRun.id} = (
      select r.id from ${bountyRun} r
      join ${bounty} b on b.id = r.bounty_id
      join ${ree} e on e.id = r.ree_id
      where r.status in ('queued', 'running', 'grading') and (r.claimed_at is null or r.claimed_at < ${stale})
        and not (r.status = 'queued' and b.status = 'cancelled')
        and e.deleted_at is null and e.moderated_at is null
      order by r.created_at
      limit 1
      for update of r skip locked
    )
    returning ${bountyRun.id} as id`);
  const id = rows.rows[0]?.id;
  if (!id) return null;
  const [run] = await db().select().from(bountyRun).where(eq(bountyRun.id, id));
  return run ?? null;
}

/** The claim a worker holds on a run: its `claimed_at`, renewed before every step. */
interface Lease {
  at: Date;
}

/**
 * Renews the claim for one more step, if it is still this worker's and the
 * run still open. False when the lease ran out and another worker took the
 * run, or the run was closed meanwhile: then this worker stops.
 */
async function renew(runId: string, lease: Lease, at: Date): Promise<boolean> {
  const renewed = await db()
    .update(bountyRun)
    .set({ claimedAt: at })
    .where(and(eq(bountyRun.id, runId), eq(bountyRun.claimedAt, lease.at), inArray(bountyRun.status, ['running', 'grading'])))
    .returning({ id: bountyRun.id });
  if (renewed.length === 0) return false;
  lease.at = at;
  return true;
}

/**
 * Takes one claimed run as far as it goes before `until`: answers its
 * questions one at a time, then grades them, then ends it. Every step is
 * written before the next, so a run cut off goes on from there next time.
 * Before each step the claim is renewed and the Ree read again; each write
 * only lands on the state it was computed from, so two workers that both
 * think they hold the run never both answer or both grade.
 */
async function advanceRun(run: RunRow, lease: Lease, until: number, deps: Required<RunnerDeps>): Promise<'finished' | 'paused' | 'error' | 'lost'> {
  const [row] = await db().select().from(bounty).where(eq(bounty.id, run.bountyId));
  const [target] = await db().select({ name: ree.name }).from(ree).where(eq(ree.id, run.reeId));
  if (!row || !target) {
    await abandonRun(run.id, 'error', 'missing', deps.now());
    return 'error';
  }
  const questions = new Map((await questionsForRun(db(), row.id)).map((question) => [question.id, question]));
  let status = run.status;
  let answerModel: BountyModel | null = null;
  let gradeModel: BountyModel | null = null;
  /* Null to go on; otherwise why this worker stops here. */
  const step = async (): Promise<'error' | 'lost' | null> => {
    if (!(await renew(run.id, lease, deps.now()))) return 'lost';
    if (!(await reeGone(db(), run.reeId))) return null;
    return (await endRunForRee(run.id, deps.now())) ? 'error' : 'lost';
  };
  try {
    while (status === 'running' && Date.now() < until) {
      const stop = await step();
      if (stop) return stop;
      const [next] = await db()
        .select()
        .from(bountyRunAnswer)
        .where(and(eq(bountyRunAnswer.runId, run.id), inArray(bountyRunAnswer.state, ['queued', 'answering'])))
        .orderBy(asc(bountyRunAnswer.position))
        .limit(1);
      if (!next) {
        await db().update(bountyRun).set({ status: 'grading' }).where(and(eq(bountyRun.id, run.id), eq(bountyRun.status, 'running')));
        status = 'grading';
        break;
      }
      const question = questions.get(next.questionId);
      if (!question || next.attempts >= BOUNTY_LIMITS.attemptsPerQuestion) {
        await db().update(bountyRunAnswer).set({ state: 'failed' }).where(and(eq(bountyRunAnswer.runId, run.id), eq(bountyRunAnswer.questionId, next.questionId)));
        await abandonRun(run.id, 'error', question ? 'answer_failed' : 'question_missing', deps.now());
        return 'error';
      }
      const where = and(eq(bountyRunAnswer.runId, run.id), eq(bountyRunAnswer.questionId, next.questionId));
      /* This attempt is ours only if nobody moved the row since it was read. */
      const taken = await db()
        .update(bountyRunAnswer)
        .set({ state: 'answering', attempts: next.attempts + 1 })
        .where(and(where, eq(bountyRunAnswer.state, next.state), eq(bountyRunAnswer.attempts, next.attempts)))
        .returning({ id: bountyRunAnswer.questionId });
      if (taken.length === 0) return 'lost';
      const ours = and(where, eq(bountyRunAnswer.state, 'answering'), eq(bountyRunAnswer.attempts, next.attempts + 1));
      try {
        answerModel ??= await bountyModel(row.answerModel, 'bounty_answer', run.userId);
        const sources = await unchangedSources(db(), run.reeId, run.snapshot);
        const result = await deps.answer({ reeId: run.reeId, reeName: target.name, systemPrompt: run.systemPrompt, lang: row.lang, wording: wordingOf(question, next.variant), sources, model: answerModel });
        await db()
          .update(bountyRunAnswer)
          .set(result.state === 'answered' ? { state: 'answered', text: result.text, citations: result.citations } : { state: 'no_answer', text: null, citations: [] })
          .where(ours);
      } catch (error) {
        console.warn(`bounty run ${run.id} q${next.position} answer failed: ${error instanceof Error ? error.name : 'unknown'}`);
        await db().update(bountyRunAnswer).set({ state: 'queued' }).where(ours);
      }
    }
    while (status === 'grading' && Date.now() < until) {
      const stop = await step();
      if (stop) return stop;
      const pending = await db()
        .select()
        .from(bountyRunAnswer)
        .where(and(eq(bountyRunAnswer.runId, run.id), isNull(bountyRunAnswer.passed)))
        .orderBy(asc(bountyRunAnswer.position))
        .limit(1);
      const next = pending[0];
      if (!next) {
        await finishRun(run.id, deps.now());
        return 'finished';
      }
      const question = questions.get(next.questionId);
      if (!question) {
        await abandonRun(run.id, 'error', 'question_missing', deps.now());
        return 'error';
      }
      /* Lands only on the gradings it was computed from: a second worker's write makes this one a no-op. */
      const where = and(
        eq(bountyRunAnswer.runId, run.id),
        eq(bountyRunAnswer.questionId, next.questionId),
        isNull(bountyRunAnswer.passed),
        sql`jsonb_array_length(${bountyRunAnswer.grades}) = ${next.grades.length}`,
      );
      const settled = settledWithoutGrader(question, next.state);
      if (settled !== null) {
        await db().update(bountyRunAnswer).set({ passed: settled }).where(where);
        continue;
      }
      gradeModel ??= await bountyModel(row.gradeModel, 'bounty_grade', run.userId);
      let grade: StoredGrade;
      try {
        grade = await deps.grade(gradeInput(question, next, row.lang), gradeModel, next.grades.length === 1);
      } catch (error) {
        console.warn(`bounty run ${run.id} q${next.position} grading failed: ${error instanceof Error ? error.name : 'unknown'}`);
        throw new GraderAway();
      }
      const grades = [...next.grades, grade];
      const verdict = verdictOf(question, grades, row.passRule);
      await db().update(bountyRunAnswer).set({ grades, passed: verdict }).where(where);
    }
    return 'paused';
  } catch (error) {
    if (error instanceof GraderAway) return 'paused';
    throw error;
  }
}

/**
 * A question settled without the grader (O3, §3.3): no answer fails an
 * answer question and passes a decline question; a failed answer fails.
 * Null when the grader must read it.
 */
function settledWithoutGrader(question: Pick<RunQuestion, 'kind'>, state: string): boolean | null {
  if (state === 'no_answer') return question.kind === 'decline';
  if (state === 'answered') return null;
  return false;
}

function gradeInput(question: RunQuestion, answer: typeof bountyRunAnswer.$inferSelect, lang: 'zh' | 'en'): ReferenceGradeInput {
  return {
    kind: question.kind,
    question: wordingOf(question, answer.variant),
    reference: question.referenceAnswer,
    rubric: question.rubric,
    answer: answer.text ?? '',
    sources: answer.citations.map((citation) => ({ n: citation.n, title: citation.title, text: citation.content ?? '' })),
    lang,
  };
}

/** Two gradings, a third when they disagree, the majority (Q2); null while undecided. */
function verdictOf(question: RunQuestion, grades: readonly StoredGrade[], rule: BountyRow['passRule']): boolean | null {
  const lines = question.kind === 'decline' ? 1 : question.rubric.length;
  if (grades.length < 2) return null;
  if (grades.length === 2 && needsThirdGrading(grades, question.kind, rule, lines)) return null;
  return questionVerdict(grades, question.kind, rule, lines);
}

export interface RunnerSummary {
  ended: number;
  cancelled: number;
  reeGone: number;
  settled: number;
  timedOut: number;
  opened: number;
  lapsed: number;
  /** Cooldown notices sent, dropped, and still waiting for a paused or full bounty (§10.2). */
  cooldownSent: number;
  cooldownSkipped: number;
  cooldownWaiting: number;
  finished: number;
  errors: number;
  paused: number;
}

/**
 * `/api/cron/bounties` (§3.3), every minute: the sweeps first (cheap, and
 * each one idempotent), then runs, `concurrency` at a time, claiming new
 * ones for `budgetMs`. A run's claim is let go when its step ends, so the
 * next tick picks it up where it stopped.
 */
export async function processBountyRuns(options: { budgetMs: number; concurrency: number }, deps: RunnerDeps = {}): Promise<RunnerSummary> {
  const full: Required<RunnerDeps> = { answer: deps.answer ?? answerQuestion, grade: deps.grade ?? gradeAnswer, now: deps.now ?? (() => new Date()) };
  const started = Date.now();
  const until = started + options.budgetMs;
  const summary: RunnerSummary = { ended: 0, cancelled: 0, reeGone: 0, settled: 0, timedOut: 0, opened: 0, lapsed: 0, cooldownSent: 0, cooldownSkipped: 0, cooldownWaiting: 0, finished: 0, errors: 0, paused: 0 };
  summary.ended = await endPastDeadlines(full.now());
  summary.cancelled = await cancelStrandedRuns(full.now());
  summary.reeGone = await endRunsForGoneRees(full.now());
  summary.timedOut = await failStaleRuns(full.now());
  summary.settled = await settleLeftovers(full.now());
  const held = await sweepHeldPlaces(full.now());
  summary.opened = held.opened;
  summary.lapsed = held.lapsed;
  /* With limits of its own; whatever goes wrong there, answering and grading go on. */
  try {
    const notices = await sendCooldownNotices(full.now());
    summary.cooldownSent = notices.sent;
    summary.cooldownSkipped = notices.skipped;
    summary.cooldownWaiting = notices.waiting;
  } catch (error) {
    console.warn(`bounty cooldown notices failed: ${error instanceof Error ? error.name : 'unknown'}`);
  }
  /* A run left waiting (for the grader, or out of time) keeps its claim until every worker stops, so nobody takes it again this tick. */
  const waiting: { id: string; lease: Lease }[] = [];
  const worker = async () => {
    while (Date.now() < until) {
      const run = await claimRun(full.now());
      if (!run) return;
      const lease: Lease = { at: run.claimedAt! };
      let outcome: 'finished' | 'paused' | 'error' | 'lost' = 'paused';
      try {
        outcome = await advanceRun(run, lease, until, full);
      } catch (error) {
        console.error(`bounty run ${run.id} step failed: ${error instanceof Error ? error.name : 'unknown'}`);
      }
      /* A lost run is another worker's now (or closed): counted as waiting, and its claim left alone. */
      summary[outcome === 'finished' ? 'finished' : outcome === 'error' ? 'errors' : 'paused'] += 1;
      if (outcome === 'paused') waiting.push({ id: run.id, lease });
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, options.concurrency) }, worker));
  for (const { id, lease } of waiting) await release(id, lease);
  return summary;
}

/** Lets a run's claim go, if it is still this worker's, so the next tick may take it again. */
async function release(runId: string, lease: Lease): Promise<void> {
  await db()
    .update(bountyRun)
    .set({ claimedAt: null })
    .where(and(eq(bountyRun.id, runId), eq(bountyRun.claimedAt, lease.at), inArray(bountyRun.status, [...OPEN_RUN_STATUSES])));
}
