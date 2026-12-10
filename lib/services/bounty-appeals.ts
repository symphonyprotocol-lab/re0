/**
 * 申诉 (docs/design/bounties.md §2.4, §4): an entrant appeals a failed run,
 * or a rejection, once each, within 14 days, at most three times in one
 * bounty; an administrator keeps the decision, or overturns it.
 *
 * Overturning a failed run marks single questions as passed (each recorded
 * on its answer, `override`); when every question then passes, the run
 * passes: it takes a place again and its entry goes to review as any pass
 * does (`partial` when some still fail). Overturning a rejection sends the
 * entry straight to 奖励发放 (`approved`, O17). When every place is taken,
 * the administrator first adds one (`addPlace`), in the same transaction,
 * and it opens to nobody else. An overturn that would give the person a
 * second active entry in the bounty, or the Ree a second bounty, is refused
 * and changes nothing (§4).
 *
 * The entrant gets the outcome and the administrator's note only, never a
 * question or an answer; no audit entry carries one either.
 */
import { and, asc, count, eq, inArray, lte, ne, sql } from 'drizzle-orm';
import { BOUNTY_LIMITS, COUNTED_RUN_STATUSES, placesLeft, type AppealKind, type AppealStatus, type BountyStatus, type BountyText, type EntryStatus, type PassRule } from '@/lib/domain/bounty';
import { isUuid } from '@/lib/domain/list';
import { db, schema, type Tx } from '@/lib/infra/db';
import { AdminInputError, assertConsole, audit, type Administrator } from '@/lib/services/admin';
import { openBountyRun, type RunAnswerView } from '@/lib/services/admin-bounty-runs';
import { actingAdministrator, addPlace, isBanned, lockEntry, noticeHead, reeIsPublic, reviewClock, runCreatedAt, takePlace } from '@/lib/services/bounty-places';
import { overlapReport, type OverlapFlag } from '@/lib/services/bounty-overlap';
import { notify } from '@/lib/services/notices';

const { bounty, bountyAppeal, bountyEntry, bountyRun, bountyRunAnswer, ree, user, administrator } = schema;

const DAY = 86_400_000;

/* ----------------------------------------------------------- the entrant */

export type AppealRefusal = 'not_found' | 'invalid_note' | 'not_appealable' | 'too_late' | 'too_many' | 'already_appealed';

export class AppealError extends Error {
  constructor(readonly code: AppealRefusal) {
    super(code);
    this.name = 'AppealError';
  }
}

/** The appeal's reason: 1–1,000 characters, trimmed. */
function noteOf(raw: unknown): string | null {
  const note = typeof raw === 'string' ? raw.trim() : '';
  const length = Array.from(note).length;
  return length >= 1 && length <= BOUNTY_LIMITS.appealChars ? note : null;
}

/**
 * Files an appeal of the caller's failed run (`runId`) or rejected entry
 * (`entryId`), with a reason of up to 1,000 characters (§4). Refuses with
 * `not_found` (not the caller's, or neither given), `not_appealable` (the run
 * did not fail, the entry is not rejected), `too_late` (past 14 days),
 * `already_appealed` (this run, or this rejection, was appealed) and
 * `too_many` (three in this bounty already). Free.
 */
export async function fileAppeal(userId: string, input: { runId?: unknown; entryId?: unknown; note?: unknown }, now = new Date()): Promise<{ appealId: string }> {
  const note = noteOf(input.note);
  const runId = typeof input.runId === 'string' && isUuid(input.runId) ? input.runId : null;
  const entryId = typeof input.entryId === 'string' && isUuid(input.entryId) ? input.entryId : null;
  if ((runId === null) === (entryId === null)) throw new AppealError('not_found');
  if (!note) throw new AppealError('invalid_note');
  const [head] = runId
    ? await db().select({ bountyId: bountyRun.bountyId, userId: bountyRun.userId }).from(bountyRun).where(eq(bountyRun.id, runId)).limit(1)
    : await db().select({ bountyId: bountyEntry.bountyId, userId: bountyEntry.userId }).from(bountyEntry).where(eq(bountyEntry.id, entryId!)).limit(1);
  if (!head || head.userId !== userId) throw new AppealError('not_found');
  try {
    return await db().transaction(async (tx) => {
      /* The bounty's lock first, as everywhere: it also keeps two appeals at once from both fitting under the three. */
      await tx.select({ id: bounty.id }).from(bounty).where(eq(bounty.id, head.bountyId)).for('update');
      let values: typeof bountyAppeal.$inferInsert;
      if (runId) {
        const [run] = await tx.select().from(bountyRun).where(eq(bountyRun.id, runId)).for('update');
        if (!run || run.userId !== userId || run.trialBy || !run.entryId) throw new AppealError('not_found');
        if (run.status !== 'failed') throw new AppealError('not_appealable');
        if (!run.finishedAt || now.getTime() > run.finishedAt.getTime() + BOUNTY_LIMITS.appealDays * DAY) throw new AppealError('too_late');
        const [done] = await tx.select({ id: bountyAppeal.id }).from(bountyAppeal).where(and(eq(bountyAppeal.runId, run.id), eq(bountyAppeal.kind, 'run'))).limit(1);
        if (done) throw new AppealError('already_appealed');
        values = { bountyId: run.bountyId, entryId: run.entryId, runId: run.id, userId, kind: 'run', note, createdAt: now };
      } else {
        const [entry] = await tx.select().from(bountyEntry).where(eq(bountyEntry.id, entryId!)).for('update');
        if (!entry || entry.userId !== userId) throw new AppealError('not_found');
        if (entry.status !== 'rejected') throw new AppealError('not_appealable');
        if (!entry.reviewedAt || now.getTime() > entry.reviewedAt.getTime() + BOUNTY_LIMITS.appealDays * DAY) throw new AppealError('too_late');
        const [done] = await tx
          .select({ id: bountyAppeal.id })
          .from(bountyAppeal)
          .where(and(eq(bountyAppeal.entryId, entry.id), eq(bountyAppeal.kind, 'rejection'), eq(bountyAppeal.rejectionNo, entry.rejections)))
          .limit(1);
        if (done) throw new AppealError('already_appealed');
        values = { bountyId: entry.bountyId, entryId: entry.id, userId, kind: 'rejection', rejectionNo: entry.rejections, note, createdAt: now };
      }
      const [made] = await tx.select({ n: count() }).from(bountyAppeal).where(and(eq(bountyAppeal.bountyId, head.bountyId), eq(bountyAppeal.userId, userId)));
      if ((made?.n ?? 0) >= BOUNTY_LIMITS.appealsPerBounty) throw new AppealError('too_many');
      const [row] = await tx.insert(bountyAppeal).values(values).returning({ id: bountyAppeal.id });
      return { appealId: row!.id };
    });
  } catch (error) {
    /* `bounty_appeal_run_key` / `bounty_appeal_rejection_key`: the same appeal sent twice at once. */
    if ((error as { cause?: { code?: string } } | null)?.cause?.code === '23505') throw new AppealError('already_appealed');
    throw error;
  }
}

/* ------------------------------------------------------------- the console */

export interface AppealItem {
  id: string;
  kind: AppealKind;
  status: AppealStatus;
  bountyId: string;
  title: BountyText;
  user: { id: string; name: string };
  ree: { id: string; name: string };
  run: { id: string; passedCount: number | null; totalCount: number } | null;
  createdAt: Date;
  /** Days left of the 14 the console has to answer. */
  daysLeft: number;
}

function itemsQuery() {
  return db()
    .select({
      id: bountyAppeal.id,
      kind: bountyAppeal.kind,
      status: bountyAppeal.status,
      bountyId: bountyAppeal.bountyId,
      title: bounty.title,
      userId: user.id,
      userName: user.name,
      reeId: ree.id,
      reeName: ree.name,
      runId: bountyRun.id,
      passedCount: bountyRun.passedCount,
      totalCount: bountyRun.totalCount,
      createdAt: bountyAppeal.createdAt,
    })
    .from(bountyAppeal)
    .innerJoin(bounty, eq(bounty.id, bountyAppeal.bountyId))
    .innerJoin(bountyEntry, eq(bountyEntry.id, bountyAppeal.entryId))
    .innerJoin(user, eq(user.id, bountyAppeal.userId))
    .innerJoin(ree, eq(ree.id, bountyEntry.reeId))
    .leftJoin(bountyRun, eq(bountyRun.id, sql`coalesce(${bountyAppeal.runId}, ${bountyEntry.passingRunId})`));
}

function itemOf(row: Awaited<ReturnType<ReturnType<typeof itemsQuery>['where']>>[number], now: Date): AppealItem {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    bountyId: row.bountyId,
    title: row.title,
    user: { id: row.userId, name: row.userName },
    ree: { id: row.reeId, name: row.reeName },
    run: row.runId ? { id: row.runId, passedCount: row.passedCount, totalCount: row.totalCount ?? 0 } : null,
    createdAt: row.createdAt,
    daysLeft: Math.max(0, BOUNTY_LIMITS.appealDays - Math.floor((now.getTime() - row.createdAt.getTime()) / DAY)),
  };
}

/** The open appeals, oldest first. */
export async function appealQueue(administrator: Administrator, now = new Date()): Promise<AppealItem[]> {
  assertConsole(administrator);
  const rows = await itemsQuery().where(eq(bountyAppeal.status, 'open')).orderBy(asc(bountyAppeal.createdAt), asc(bountyAppeal.id));
  return rows.map((row) => itemOf(row, now));
}

export interface AppealDetail extends AppealItem {
  note: string;
  entryStatus: EntryStatus;
  bounty: { status: BountyStatus; maxWinners: number; slotsTaken: number; rewardCredits: number; budgetCredits: number; runFeeCredits: number; passRule: PassRule };
  /** Which run of the person's in this bounty it was. */
  runNo: number | null;
  runFinishedAt: Date | null;
  /** A run's appeal: its questions that did not pass, with their gradings. */
  failed: RunAnswerView[];
  /** A rejection's appeal: why, by whom, when, and what the passing run's snapshot held. */
  rejection: { reason: string | null; by: string | null; at: Date | null; snapshot: { sources: number; chars: number; kinds: Record<string, number> } } | null;
  /** Whether overturning needs a place first (§4): the overturn would take one and none is free. */
  needsPlace: boolean;
  /** 查重 (§11.2) on the run's snapshot, for the administrator only. */
  overlap: OverlapFlag[];
  /** Whether a reference-answer threshold is set (§11.2). */
  overlapThresholdSet: boolean;
}

/** One appeal; null when there is none. A run's appeal shows its hidden questions, so opening it is audited (`bounty.run.view`). */
export async function openAppeal(admin: Administrator, appealId: string, now = new Date()): Promise<AppealDetail | null> {
  assertConsole(admin);
  if (!isUuid(appealId)) return null;
  const [row] = await itemsQuery().where(eq(bountyAppeal.id, appealId)).limit(1);
  if (!row) return null;
  const [extra] = await db()
    .select({ note: bountyAppeal.note, entry: bountyEntry, bounty })
    .from(bountyAppeal)
    .innerJoin(bountyEntry, eq(bountyEntry.id, bountyAppeal.entryId))
    .innerJoin(bounty, eq(bounty.id, bountyAppeal.bountyId))
    .where(eq(bountyAppeal.id, appealId));
  if (!extra) return null;
  const item = itemOf(row, now);
  const [run] = row.runId ? await db().select().from(bountyRun).where(eq(bountyRun.id, row.runId)) : [];
  const [nth] = run
    ? await db()
        .select({ n: count() })
        .from(bountyRun)
        .where(and(eq(bountyRun.bountyId, run.bountyId), eq(bountyRun.userId, item.user.id), inArray(bountyRun.status, [...COUNTED_RUN_STATUSES]), sql`${bountyRun.trialBy} is null`, lte(bountyRun.createdAt, runCreatedAt(run.id))))
    : [];
  let failed: RunAnswerView[] = [];
  let rejection: AppealDetail['rejection'] = null;
  if (item.kind === 'run' && run) {
    const view = await openBountyRun(admin, item.bountyId, run.id);
    failed = view ? view.answers.filter((answer) => answer.passed !== true) : [];
  } else {
    const [by] = extra.entry.reviewedBy ? await db().select({ name: administrator.name }).from(administrator).where(eq(administrator.id, extra.entry.reviewedBy)) : [];
    const kinds: Record<string, number> = {};
    let chars = 0;
    for (const source of run?.snapshot.knowledge ?? []) {
      kinds[source.kind] = (kinds[source.kind] ?? 0) + 1;
      chars += source.chars;
    }
    rejection = { reason: extra.entry.reviewNote, by: by?.name ?? null, at: extra.entry.reviewedAt, snapshot: { sources: run?.snapshot.knowledge.length ?? 0, chars, kinds } };
  }
  const takesPlace = item.kind === 'rejection' ? extra.entry.status === 'rejected' : extra.entry.status === 'entered' || extra.entry.status === 'closed';
  return {
    ...item,
    note: extra.note,
    entryStatus: extra.entry.status,
    bounty: {
      status: extra.bounty.status,
      maxWinners: extra.bounty.maxWinners,
      slotsTaken: extra.bounty.slotsTaken,
      rewardCredits: extra.bounty.rewardCredits,
      budgetCredits: extra.bounty.budgetCredits,
      runFeeCredits: extra.bounty.runFeeCredits,
      passRule: extra.bounty.passRule,
    },
    runNo: nth?.n ?? null,
    runFinishedAt: run?.finishedAt ?? null,
    failed,
    rejection,
    needsPlace: item.status === 'open' && takesPlace && placesLeft(extra.bounty) === 0,
    ...(await appealOverlap(run?.id ?? null)),
  };
}

async function appealOverlap(runId: string | null): Promise<Pick<AppealDetail, 'overlap' | 'overlapThresholdSet'>> {
  const report = runId ? await overlapReport(runId) : null;
  return { overlap: report?.flags ?? [], overlapThresholdSet: report?.thresholdSet ?? false };
}

/* ------------------------------------------------------------ the decision */

export type AppealOutcome = 'upheld' | 'passed' | 'partial' | 'overturned';

/** The administrator's note to the entrant: 3–1,000 characters, and never a question or a reference answer (the page says so). */
function decisionNote(raw: unknown): string | null {
  const note = typeof raw === 'string' ? raw.trim() : '';
  const length = Array.from(note).length;
  return length >= 3 && length <= BOUNTY_LIMITS.appealChars ? note : null;
}

/** Locks an appeal after its bounty, Ree and entry; refuses one already decided (`stale`). */
/**
 * An overturn that would put the entry back in the running refuses a Ree
 * deleted or taken down since (`ree_gone`), a barred account (`banned`) and
 * a disabled one (`disabled`). Read under the entry's lock: a takedown or a
 * disabling that got there first is committed by now, and one that comes
 * after settles the entry this puts back.
 */
async function refuseClosedOwner(tx: Tx, userId: string, ree: { deletedAt: Date | null; moderatedAt: Date | null }): Promise<void> {
  if (ree.deletedAt || ree.moderatedAt) throw new AdminInputError('ree_gone');
  if (await isBanned(tx, userId)) throw new AdminInputError('banned');
  const [owner] = await tx.select({ disabledAt: user.disabledAt }).from(user).where(eq(user.id, userId));
  if (!owner || owner.disabledAt) throw new AdminInputError('disabled');
}

/**
 * An entry that ended (rejected, or closed with its bounty) and would count
 * again: refused while its person has another active entry in this bounty
 * (`person_has_other_entry`, `bounty_entry_user_key`), or its Ree another
 * open entry or a win (`ree_in_other_bounty`, `bounty_entry_ree_open_key`).
 */
async function refuseClash(tx: Tx, entry: { id: string; bountyId: string; userId: string; reeId: string }): Promise<void> {
  const [mine] = await tx
    .select({ id: bountyEntry.id })
    .from(bountyEntry)
    .where(and(eq(bountyEntry.bountyId, entry.bountyId), eq(bountyEntry.userId, entry.userId), ne(bountyEntry.id, entry.id), inArray(bountyEntry.status, ['entered', 'pending_review', 'approved', 'awarded'])))
    .limit(1);
  if (mine) throw new AdminInputError('person_has_other_entry');
  const [elsewhere] = await tx
    .select({ id: bountyEntry.id })
    .from(bountyEntry)
    .where(and(eq(bountyEntry.reeId, entry.reeId), ne(bountyEntry.id, entry.id), inArray(bountyEntry.status, ['entered', 'pending_review', 'approved', 'awarded'])))
    .limit(1);
  if (elsewhere) throw new AdminInputError('ree_in_other_bounty');
}

async function lockAppeal(tx: Tx, appealId: string) {
  const [head] = await tx.select({ entryId: bountyAppeal.entryId }).from(bountyAppeal).where(eq(bountyAppeal.id, appealId)).limit(1);
  if (!head) throw new AdminInputError('not_found');
  const locked = await lockEntry(tx, head.entryId);
  const [appeal] = await tx.select().from(bountyAppeal).where(eq(bountyAppeal.id, appealId)).for('update');
  if (!locked || !appeal) throw new AdminInputError('not_found');
  if (appeal.status !== 'open') throw new AdminInputError('stale');
  return { ...locked, appeal };
}

/**
 * `{ decision: 'uphold' | 'overturn', note, questions?, addPlace? }`. Keep the
 * decision, or overturn it: a run's appeal names the questions to mark
 * passed (`questions`, ids of questions that failed), a rejection's appeal
 * overturns the rejection. An overturn that needs a place when none is free
 * answers `places_full` unless `addPlace` is set (§4); `entry_left` when
 * the entry was withdrawn or disqualified (not `closed`, which may come back); `ree_gone`, `banned` and
 * `disabled` as `refuseClosedOwner`; `person_has_other_entry` and
 * `ree_in_other_bounty` when it would clash with another active entry
 * (`refuseClash`). A run of an entry closed with its bounty passes as one
 * still `entered` would.
 */
export async function decideAppeal(administratorId: string, appealId: string, raw: Record<string, unknown>, now = new Date()): Promise<{ outcome: AppealOutcome }> {
  if (!isUuid(appealId)) throw new AdminInputError('not_found');
  const decision = raw.decision;
  if (decision !== 'uphold' && decision !== 'overturn') throw new AdminInputError('invalid_decision');
  const note = decisionNote(raw.note);
  if (!note) throw new AdminInputError('reason');
  try {
    return await db().transaction(async (tx) => {
      await actingAdministrator(tx, administratorId);
      const locked = await lockAppeal(tx, appealId);
      const { appeal, entry } = locked;
      let row = locked.row;
      let outcome: AppealOutcome = 'upheld';
      let addedPlace = false;
      let marked = 0;
      if (decision === 'overturn' && appeal.kind === 'run') {
        const [run] = await tx.select().from(bountyRun).where(eq(bountyRun.id, appeal.runId!)).for('update');
        if (!run || run.status !== 'failed') throw new AdminInputError('stale');
        if (entry.status === 'withdrawn' || entry.status === 'disqualified') throw new AdminInputError('entry_left');
        const answers = await tx.select().from(bountyRunAnswer).where(eq(bountyRunAnswer.runId, run.id)).orderBy(asc(bountyRunAnswer.position));
        const effective = (answer: (typeof answers)[number]) => (answer.override ? answer.override.passed : answer.passed) === true;
        const asked = Array.isArray(raw.questions) ? new Set(raw.questions.filter((id): id is string => typeof id === 'string')) : new Set<string>();
        const chosen = answers.filter((answer) => asked.has(answer.questionId) && !effective(answer));
        if (chosen.length === 0 || chosen.length !== asked.size) throw new AdminInputError('invalid_questions');
        const override = { passed: true, by: administratorId, note, at: now.toISOString() };
        for (const answer of chosen) {
          await tx.update(bountyRunAnswer).set({ override }).where(and(eq(bountyRunAnswer.runId, run.id), eq(bountyRunAnswer.questionId, answer.questionId)));
        }
        marked = chosen.length;
        const passedCount = answers.filter((answer) => effective(answer) || asked.has(answer.questionId)).length;
        const allPass = passedCount === answers.length && answers.length > 0;
        outcome = allPass ? 'passed' : 'partial';
        /* A run from before the bounty ended still passes on appeal (§2.1); its entry, closed with the bounty, comes back to review unless its person or Ree moved on. */
        if (allPass && (entry.status === 'entered' || entry.status === 'closed')) {
          await refuseClosedOwner(tx, entry.userId, locked.ree);
          if (entry.status === 'closed') await refuseClash(tx, entry);
          if (placesLeft(row) === 0) {
            if (raw.addPlace !== true) throw new AdminInputError('places_full');
            row = await addPlace(tx, administratorId, row, appeal.id, now);
            addedPlace = true;
          }
          await takePlace(tx, row, now);
          await tx.update(bountyRun).set({ status: 'passed', slotState: 'kept', passedCount, cooldownNotice: null }).where(eq(bountyRun.id, run.id));
          await tx
            .update(bountyEntry)
            .set({ status: 'pending_review', passingRunId: run.id, ...reviewClock(reeIsPublic(locked.ree), now, { review: BOUNTY_LIMITS.reviewDays, hold: BOUNTY_LIMITS.holdDays }) })
            .where(eq(bountyEntry.id, entry.id));
        } else {
          /* Some still fail, or the entry already passed another way: the ruling is recorded, places and states stay. */
          await tx.update(bountyRun).set({ passedCount }).where(eq(bountyRun.id, run.id));
        }
      } else if (decision === 'overturn') {
        if (entry.status !== 'rejected' || appeal.rejectionNo !== entry.rejections) throw new AdminInputError('stale');
        await refuseClosedOwner(tx, entry.userId, locked.ree);
        await refuseClash(tx, entry);
        if (placesLeft(row) === 0) {
          if (raw.addPlace !== true) throw new AdminInputError('places_full');
          row = await addPlace(tx, administratorId, row, appeal.id, now);
          addedPlace = true;
        }
        await takePlace(tx, row, now);
        await tx
          .update(bountyEntry)
          .set({ status: 'approved', approvedBy: administratorId, approvedAt: now, reviewNote: null, slotHeldUntil: null, reviewDueAt: null, payoutHoldNote: null })
          .where(eq(bountyEntry.id, entry.id));
        outcome = 'overturned';
      }
      const status: AppealStatus = outcome === 'upheld' ? 'upheld' : outcome === 'partial' ? 'partial' : 'overturned';
      await tx.update(bountyAppeal).set({ status, decidedBy: administratorId, decisionNote: note, decidedAt: now }).where(eq(bountyAppeal.id, appeal.id));
      await audit(tx, {
        administratorId,
        action: decision === 'uphold' ? 'bounty.appeal.uphold' : 'bounty.appeal.overturn',
        target: row.id,
        before: { appeal: appeal.id, kind: appeal.kind, entry: entry.id, entryStatus: entry.status },
        after: { status, outcome, ...(marked ? { questionsMarked: marked } : {}), ...(addedPlace ? { addedPlace: true } : {}) },
      });
      await notify(tx, { userId: appeal.userId, kind: 'bounty_appeal_decided', text: note, refId: appeal.id, params: { ...noticeHead(row), ree: locked.ree.name, outcome } });
      return { outcome };
    });
  } catch (error) {
    /* The partial unique indexes, should two changes race past the checks above. */
    const constraint = (error as { cause?: { code?: string; constraint?: string } } | null)?.cause;
    if (constraint?.code === '23505' && constraint.constraint === 'bounty_entry_user_key') throw new AdminInputError('person_has_other_entry');
    if (constraint?.code === '23505' && constraint.constraint === 'bounty_entry_ree_open_key') throw new AdminInputError('ree_in_other_bounty');
    throw error;
  }
}
