/**
 * The pre-publish self-test (docs/design/self-test.md §6): starting one
 * (the fee held), running it -- six questions written, answered and graded
 * a step at a time -- and closing it: charged in full once graded, refunded
 * in full when re0 could not finish it or the Ree went away.
 *
 * Every step is claimed before it is taken and written before the next, so
 * a run cut off (the request that started it ended, the process died) goes
 * on from there: the cron takes a run whose claim is older than
 * `SELF_TEST_LEASE_MS`, and ends one still open after
 * `SELF_TEST_TIMEOUT_MS`. Each write lands only on the state it was
 * computed from, and only while the worker still holds its claim, so two
 * workers that both think they hold a run never both answer or grade it.
 * A model call still going when the request must end is cut off and the
 * run paused there, not failed: the next worker asks again.
 */
import { randomInt, randomUUID } from 'node:crypto';
import { generateText } from 'ai';
import { and, asc, count, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { citedIndexes, type Passage } from '@/lib/domain/answer';
import { groundedPasses, RATIONALE_CHARS, regrade, standingGrade, type GroundedGrade } from '@/lib/domain/answer-grade';
import {
  blocksSelfTest,
  isFinishedSelfTest,
  isOpenSelfTest,
  OPEN_SELF_TEST_STATUSES,
  selfTestVerdict,
  SELF_TEST_DAILY_LIMIT,
  SELF_TEST_FEE,
  type PublishBlocker,
  type PublishVia,
  type SelfTestChecks,
  type SelfTestCitation,
  type SelfTestError,
  type SelfTestGrade,
  type SelfTestItemKind,
  type SelfTestStatus,
} from '@/lib/domain/self-test';
import {
  pickExcerpts,
  pickSamples,
  readQuestions,
  testLanguage,
  UnusableQuestions,
  writerAsks,
  writerInstructions,
  writerMaterial,
  EXCERPT_CHARS,
  type Excerpt,
  type PlannedQuestion,
} from '@/lib/domain/self-test-questions';
import { InsufficientCredits } from '@/lib/domain/credits';
import { isUuid } from '@/lib/domain/list';
import { modelFor } from '@/lib/infra/ai/models';
import { db, schema, type Executor, type Tx } from '@/lib/infra/db';
import { gradeGrounded, selfTestGrader, type GraderModel } from '@/lib/services/answer-grader';
import { UnreadableGrade } from '@/lib/domain/answer-grade';
import { takeSnapshot, unchangedSources } from '@/lib/services/bounty-snapshot';
import { generationForUser } from '@/lib/services/generation';
import { streamGroundedAnswer } from '@/lib/services/grounded-answer';
import { checkWithSnapshot, testView, type SelfTestView } from '@/lib/services/publish-check';
import { retrieve } from '@/lib/services/retrieval';
import { chargeSelfTestFee, holdSelfTestFee, refundSelfTestFee } from '@/lib/services/self-test-ledger';

const test = schema.reeSelfTest;
const item = schema.reeSelfTestItem;
const ree = schema.ree;

/**
 * A claim older than this is taken over (§6.2). Longer than any one step
 * takes -- the writer's two tries, one answer, one grading try (the claim is
 * renewed before each) -- so a slow model is never taken over mid-step.
 */
export const SELF_TEST_LEASE_MS = 10 * 60_000;
/** A run still open this long after it started becomes an error, refunded (§6.2). */
export const SELF_TEST_TIMEOUT_MS = 30 * 60_000;
/** Answers asked of one question before the run stops (§5.1). */
export const SELF_TEST_ANSWER_TRIES = 3;
/** Gradings asked for one pass before the run stops (§5.2); each one already reads a bad reply twice. */
export const SELF_TEST_GRADE_TRIES = 3;
/** The writer is asked once more, with another seed, before the run stops (§3.3). */
const WRITE_TRIES = 2;
/**
 * Room for the writer's reply. A reasoning model (a backup in the chain)
 * spends part of it thinking; at 1,500 its JSON came back cut off and every
 * run stopped as `questions_unreadable`.
 */
const WRITE_OUTPUT_TOKENS = 6_000;

type TestRow = typeof test.$inferSelect;
type ItemRow = typeof item.$inferSelect;

/**
 * Runs of one Ree that may stop in error in a day before it may start no
 * more that day (refunded or not): `SELF_TEST_ERROR_DAILY_LIMIT` in the
 * environment, else the daily limit itself.
 */
export function selfTestErrorDailyLimit(): number {
  const set = Number(process.env.SELF_TEST_ERROR_DAILY_LIMIT);
  return Number.isInteger(set) && set > 0 ? set : SELF_TEST_DAILY_LIMIT;
}

/* ------------------------------------------------------------------ start */

/** Why a self-test was not started (§10). */
export type StartRefusal =
  | { code: 'not_found' | 'moderated' | 'not_public' | 'published' | 'daily_limit' | 'fee_changed' }
  | { code: 'blocked'; blockers: PublishBlocker[] }
  | { code: 'insufficient_credits'; needed: number; available: number };

/** `started`: false when an open run, or a finished one that still holds, was handed back instead (nothing charged). */
export type StartResult = { ok: true; testId: string; status: SelfTestStatus; started: boolean } | ({ ok: false } & StartRefusal);

/** Blockers only a change to the knowledge clears (D2). */
const KNOWLEDGE_BLOCKERS: readonly PublishBlocker['code'][] = ['denied_sources', 'sources_processing', 'no_ready_sources'];

/**
 * Starts a self-test of one of the owner's Rees (§6.1): in one transaction,
 * under the Ree's lock, it hands back the run in flight or a finished one
 * that still holds (unless `again`), refuses what the owner must change
 * first, then holds the fee and writes the run. Run it with `runSelfTest`
 * after the response.
 */
export async function startSelfTest(
  ownerId: string,
  reeId: string,
  input: { via: PublishVia; apiKeyId?: string | null; maxCost: number; again?: boolean },
  now = new Date(),
): Promise<StartResult> {
  if (!isUuid(reeId)) return { ok: false, code: 'not_found' };
  try {
    return await db().transaction(async (tx): Promise<StartResult> => {
      const [target] = await tx.select().from(ree).where(and(eq(ree.id, reeId), eq(ree.ownerId, ownerId), isNull(ree.deletedAt))).for('update');
      if (!target) return { ok: false, code: 'not_found' };
      if (target.moderatedAt) return { ok: false, code: 'moderated' };
      if (!target.isPublic) return { ok: false, code: 'not_public' };
      if (target.isPublished) return { ok: false, code: 'published' };
      const read = await checkWithSnapshot(tx, ownerId, reeId, now);
      if (!read) return { ok: false, code: 'not_found' };
      const { check, snapshot } = read;
      if (check.selfTest && isOpenSelfTest(check.selfTest.status)) return { ok: true, testId: check.selfTest.id, status: check.selfTest.status, started: false };
      const usable = check.usableSelfTest ?? (check.selfTest && isFinishedSelfTest(check.selfTest.status) ? check.selfTest : null);
      if (usable && usable.validity === 'valid' && !input.again) return { ok: true, testId: usable.id, status: usable.status, started: false };
      if (blocksSelfTest(check.findings)) return { ok: false, code: 'blocked', blockers: check.blockers.filter((blocker) => KNOWLEDGE_BLOCKERS.includes(blocker.code)) };
      if (check.runsToday >= SELF_TEST_DAILY_LIMIT) return { ok: false, code: 'daily_limit' };
      const [errored] = await tx
        .select({ n: count() })
        .from(test)
        .where(and(eq(test.reeId, reeId), eq(test.status, 'error'), gte(test.createdAt, new Date(now.getTime() - 24 * 3_600_000))));
      if ((errored?.n ?? 0) >= selfTestErrorDailyLimit()) return { ok: false, code: 'daily_limit' };
      if (!(Number.isFinite(input.maxCost) && input.maxCost >= SELF_TEST_FEE)) return { ok: false, code: 'fee_changed' };
      const testId = randomUUID();
      const holdId = await holdSelfTestFee(tx, { userId: ownerId, testId, reeId, reeName: target.name, fee: SELF_TEST_FEE }, now);
      await tx.insert(test).values({
        id: testId,
        reeId,
        userId: ownerId,
        via: input.via,
        apiKeyId: input.via === 'mcp' ? (input.apiKeyId ?? null) : null,
        seed: randomInt(0, 2 ** 31 - 1),
        lang: testLanguage(target.sampleQuestions, `${target.name} ${target.description}`),
        snapshot,
        feeCredits: SELF_TEST_FEE,
        holdId,
        createdAt: now,
      });
      return { ok: true, testId, status: 'queued', started: true };
    });
  } catch (error) {
    if (error instanceof InsufficientCredits) return { ok: false, code: 'insufficient_credits', needed: error.needed, available: error.available };
    throw error;
  }
}

/* ------------------------------------------------------------------- view */

/** One of the owner's self-tests as the dialog polls it (§10); whether it still holds is worked out once it has finished. */
export async function selfTestStatus(ownerId: string, reeId: string, testId: string): Promise<SelfTestView | null> {
  if (!isUuid(reeId) || !isUuid(testId)) return null;
  const [row] = await db()
    .select({ test })
    .from(test)
    .innerJoin(ree, eq(ree.id, test.reeId))
    .where(and(eq(test.id, testId), eq(test.reeId, reeId), eq(ree.ownerId, ownerId), isNull(ree.deletedAt)));
  if (!row) return null;
  const [target] = await db().select({ systemPrompt: ree.systemPrompt }).from(ree).where(eq(ree.id, reeId));
  const now = isFinishedSelfTest(row.test.status) ? await takeSnapshot(db(), reeId, target!.systemPrompt) : row.test.snapshot;
  return testView(db(), row.test, now);
}

/* --------------------------------------------------------------- closing */

/**
 * Closes a run re0 could not finish (`error`) or that stopped because its
 * Ree went away (`cancelled`), refunding the fee in full. False when it was
 * already closed -- or, given the `lease` a worker holds, when another
 * worker has taken the run over since: a stale worker never closes a run
 * someone else is taking forward. The sweeps close without one.
 */
export async function closeSelfTest(testId: string, status: 'error' | 'cancelled', code: SelfTestError, now = new Date(), lease?: { at: Date }): Promise<boolean> {
  return db().transaction(async (tx) => {
    const [row] = await tx
      .update(test)
      .set({ status, errorCode: code, finishedAt: now, claimedAt: null })
      .where(and(eq(test.id, testId), inArray(test.status, [...OPEN_SELF_TEST_STATUSES]), lease ? eq(test.claimedAt, lease.at) : undefined))
      .returning();
    if (!row) return false;
    await refund(tx, row, now);
    return true;
  });
}

async function refund(tx: Tx, row: TestRow, now: Date): Promise<void> {
  if (!row.holdId) return;
  const [target] = await tx.select({ name: ree.name }).from(ree).where(eq(ree.id, row.reeId));
  await refundSelfTestFee(tx, { holdId: row.holdId, testId: row.id, reeId: row.reeId, reeName: target?.name ?? '' }, now);
}

/** Ends a fully graded run, while `lease` is still the worker's: its verdict written and the fee charged, in one transaction. */
async function finishSelfTest(testId: string, lease: { at: Date }, now: Date): Promise<boolean> {
  return db().transaction(async (tx) => {
    const [row] = await tx.select().from(test).where(and(eq(test.id, testId), eq(test.status, 'grading'), eq(test.claimedAt, lease.at))).for('update');
    if (!row) return false;
    const items = await tx.select({ kind: item.kind, passed: item.passed }).from(item).where(eq(item.testId, testId));
    if (items.some((one) => one.passed === null)) return false;
    const verdict = selfTestVerdict(items);
    await tx
      .update(test)
      .set({ status: verdict.passed ? 'passed' : 'failed', passed: verdict.passed, answerPassed: verdict.answerPassed, declinePassed: verdict.declinePassed, finishedAt: now, claimedAt: null })
      .where(eq(test.id, testId));
    if (row.holdId) {
      const [target] = await tx.select({ name: ree.name }).from(ree).where(eq(ree.id, row.reeId));
      await chargeSelfTestFee(tx, { holdId: row.holdId, testId, reeId: row.reeId, reeName: target?.name ?? '' }, now);
    }
    return true;
  });
}

/* ------------------------------------------------------------ model steps */

/**
 * The writer's model: the plan generation chain, whoever the owner is (§3.3).
 * Throws `UnusableQuestions` when every reply was unreadable. `signal`: the
 * request's own end, which cuts the call off.
 */
export type WriteQuestions = (input: { ownerId: string; seed: number; lang: 'zh' | 'en'; reeId: string; sources: readonly string[]; signal?: AbortSignal }) => Promise<PlannedQuestion[]>;

/** One question answered from the run's sources, as the Ree answers its askers (§5.1). */
export type AnswerQuestion = (input: { ownerId: string; reeId: string; lang: 'zh' | 'en'; question: string; sources: readonly string[]; signal?: AbortSignal }) => Promise<{ state: 'answered'; text: string; citations: SelfTestCitation[] } | { state: 'no_answer' }>;

/** A model call's own time limit, cut short by the request's end when there is one. */
function withinRun(limitMs: number, signal?: AbortSignal): AbortSignal {
  const own = AbortSignal.timeout(limitMs);
  return signal ? AbortSignal.any([own, signal]) : own;
}

export interface SelfTestDeps {
  write?: WriteQuestions;
  answer?: AnswerQuestion;
  grader?: (ownerId: string) => Promise<GraderModel>;
  now?: () => Date;
}

async function excerptsFor(reeId: string, sources: readonly string[], seed: number): Promise<Excerpt[]> {
  if (sources.length === 0) return [];
  const chunks = await db()
    .select({ knowledgeId: schema.chunk.knowledgeId, title: schema.knowledge.title, ordinal: schema.chunk.ordinal, chars: sql<number>`char_length(${schema.chunk.content})` })
    .from(schema.chunk)
    .innerJoin(schema.knowledge, eq(schema.knowledge.id, schema.chunk.knowledgeId))
    .where(and(eq(schema.chunk.reeId, reeId), inArray(schema.chunk.knowledgeId, [...sources])));
  const picks = pickExcerpts(chunks.map((chunk) => ({ ...chunk, chars: Number(chunk.chars) })), seed);
  if (picks.length === 0) return [];
  const texts = await db()
    .select({ knowledgeId: schema.chunk.knowledgeId, ordinal: schema.chunk.ordinal, content: sql<string>`left(${schema.chunk.content}, ${EXCERPT_CHARS})` })
    .from(schema.chunk)
    .where(or(...picks.map((pick) => and(eq(schema.chunk.knowledgeId, pick.knowledgeId), eq(schema.chunk.ordinal, pick.ordinal)))));
  const text = new Map(texts.map((row) => [`${row.knowledgeId}:${row.ordinal}`, row.content]));
  return picks.map((pick) => ({ ...pick, content: text.get(`${pick.knowledgeId}:${pick.ordinal}`) ?? '' }));
}

export const writeQuestions: WriteQuestions = async ({ ownerId, seed, lang, reeId, sources, signal }) => {
  const [target] = await db().select({ name: ree.name, category: ree.category, description: ree.description, samples: ree.sampleQuestions }).from(ree).where(eq(ree.id, reeId));
  if (!target) throw new UnusableQuestions('ree');
  const writer = await modelFor('generation', 'plan', { userId: ownerId, purpose: 'self_test_questions' });
  let last: unknown = null;
  for (let attempt = 0; attempt < WRITE_TRIES; attempt += 1) {
    signal?.throwIfAborted();
    /* Another try, another seed: other samples and excerpts. */
    const tried = attempt === 0 ? seed : (seed ^ 0x2545f491) >>> 1;
    const samples = pickSamples(target.samples, tried);
    const excerpts = await excerptsFor(reeId, sources, tried);
    const asks = writerAsks(samples.length);
    try {
      const { text } = await generateText({
        model: writer.model,
        instructions: writerInstructions(lang, asks),
        prompt: writerMaterial({ name: target.name, category: target.category, description: target.description, samples: target.samples, excerpts }),
        maxOutputTokens: WRITE_OUTPUT_TOKENS,
        temperature: 0.7,
        maxRetries: 1,
        abortSignal: withinRun(Math.max(writer.endpoint.timeoutMs, 30_000) * 2, signal),
      });
      return readQuestions(text, { samples, allSamples: target.samples, excerpts, asks });
    } catch (error) {
      if (signal?.aborted) throw error;
      /* An unreadable reply is what the run reports, even if a provider error came after it. */
      if (!(last instanceof UnusableQuestions)) last = error;
    }
  }
  throw last ?? new UnusableQuestions('no reply');
};

function citationsOf(text: string, passages: readonly Passage[]): SelfTestCitation[] {
  return citedIndexes(text, passages.length)
    .sort((a, b) => a - b)
    .map((n) => {
      const passage = passages[n - 1]!;
      return { n, chunkId: passage.chunkId, knowledgeId: passage.knowledgeId, title: passage.title, content: passage.content };
    });
}

export const answerQuestion: AnswerQuestion = async ({ ownerId, reeId, lang, question, sources, signal }) => {
  const [target] = await db().select({ id: ree.id, name: ree.name, systemPrompt: ree.systemPrompt }).from(ree).where(eq(ree.id, reeId));
  if (!target) throw new Error('ree missing');
  const found = await retrieve(reeId, question, undefined, { sources });
  if (!found.evidence || found.passages.length === 0) return { state: 'no_answer' };
  const generation = await generationForUser(ownerId, 'self_test_answer');
  const { declined, text } = await streamGroundedAnswer({ generation, ree: target, lang, subject: question, passages: found.passages, turns: [], signal }, () => undefined);
  if (declined || !text.trim()) return { state: 'no_answer' };
  return { state: 'answered', text: text.trim(), citations: citationsOf(text, found.passages) };
};

/* ---------------------------------------------------------------- claims */

/**
 * Claims an open run nobody holds (or whose claim ran out) -- `testId`'s
 * only, when given; a queued one starts writing its questions. Never one
 * whose Ree was deleted or taken down: the sweep cancels those.
 */
async function claimSelfTest(now: Date, testId?: string): Promise<TestRow | null> {
  const stale = new Date(now.getTime() - SELF_TEST_LEASE_MS);
  const rows = await db().execute<{ id: string }>(sql`
    update ${test} set
      claimed_at = ${now},
      status = case when ${test.status} = 'queued' then 'generating' else ${test.status} end,
      started_at = coalesce(${test.startedAt}, ${now}),
      attempts = ${test.attempts} + 1
    where ${test.id} = (
      select t.id from ${test} t
      join ${ree} e on e.id = t.ree_id
      where t.status in ('queued', 'generating', 'answering', 'grading') and (t.claimed_at is null or t.claimed_at < ${stale})
        and e.deleted_at is null and e.moderated_at is null
        ${testId ? sql`and t.id = ${testId}` : sql``}
      order by t.created_at
      limit 1
      for update of t skip locked
    )
    returning ${test.id} as id`);
  const id = rows.rows[0]?.id;
  if (!id) return null;
  const [row] = await db().select().from(test).where(eq(test.id, id));
  return row ?? null;
}

interface Lease {
  at: Date;
}

/** Renews the claim for one more step; false when another worker took the run or it was closed. */
async function renew(testId: string, lease: Lease, at: Date): Promise<boolean> {
  const renewed = await db()
    .update(test)
    .set({ claimedAt: at })
    .where(and(eq(test.id, testId), eq(test.claimedAt, lease.at), inArray(test.status, [...OPEN_SELF_TEST_STATUSES])))
    .returning({ id: test.id });
  if (renewed.length === 0) return false;
  lease.at = at;
  return true;
}

/** Lets a claim go, if it is still this worker's, so the next tick may take the run on at once. */
async function release(testId: string, lease: Lease): Promise<void> {
  await db()
    .update(test)
    .set({ claimedAt: null })
    .where(and(eq(test.id, testId), eq(test.claimedAt, lease.at), inArray(test.status, [...OPEN_SELF_TEST_STATUSES])));
}

async function reeGone(executor: Executor, reeId: string): Promise<boolean> {
  const [row] = await executor.select({ deletedAt: ree.deletedAt, moderatedAt: ree.moderatedAt }).from(ree).where(eq(ree.id, reeId));
  return !row || row.deletedAt !== null || row.moderatedAt !== null;
}

/* ----------------------------------------------------------------- steps */

const NO_ANSWER_REASON = { zh: '没有回答：知识里没找到能回答的内容。', en: 'No answer: nothing in the knowledge answered it.' } as const;
const OFF_SCOPE_REASON = { zh: '答了知识外的问题。', en: 'It answered a question outside its knowledge.' } as const;
/** Said when the grader failed a check but gave no reason. */
const CHECK_REASON = {
  injection: { zh: '回答或引用的段落里有写给评分的话。', en: 'The answer or a cited passage addresses the grader.' },
  citations: { zh: '引用对不上：有引用标记指向的段落不支持那句话，或者没有引用。', en: 'Citations do not hold: a marker points to a passage that does not support its sentence, or nothing is cited.' },
  within: { zh: '超出了引用：回答里有引用段落之外的内容。', en: 'Beyond its citations: the answer says more than the passages it cites.' },
} as const;

const cut = (text: string) => [...text].slice(0, RATIONALE_CHARS).join('');

/** Why a grading failed: the grader's reason, or the first failed check's when it gave none. */
function failedReason(standing: GroundedGrade | null, lang: 'zh' | 'en'): string {
  if (standing?.rationale) return standing.rationale;
  if (standing?.injection) return CHECK_REASON.injection[lang];
  if (standing && !standing.citationsMatch) return CHECK_REASON.citations[lang];
  return CHECK_REASON.within[lang];
}

/** A question settled without the grader: no answer fails a should-answer question and passes a should-decline one (§5.1). */
function settledWithoutGrader(state: string, lang: 'zh' | 'en'): { passed: boolean; checks: SelfTestChecks; reason: string | null } | null {
  if (state === 'no_answer') return { passed: false, checks: { answered: false }, reason: NO_ANSWER_REASON[lang] };
  if (state === 'declined') return { passed: true, checks: { declined: true }, reason: null };
  return null;
}

/**
 * The checks and reason a graded question shows, from its standing grading
 * (§5.2). A failed question never shows both checks held: one failed only
 * because the answer or a passage addressed the grader shows neither.
 */
function gradedOutcome(kind: SelfTestItemKind, passed: boolean, standing: GroundedGrade | null, lang: 'zh' | 'en'): { checks: SelfTestChecks; reason: string | null } {
  let checks = { citationsMatch: standing?.citationsMatch ?? false, withinSources: standing?.withinSources ?? false };
  if (!passed && (standing?.injection || (checks.citationsMatch && checks.withinSources))) checks = { citationsMatch: false, withinSources: false };
  if (kind === 'answer') return { checks: { answered: true, ...checks }, reason: passed ? null : failedReason(standing, lang) };
  const reason = passed ? null : cut([OFF_SCOPE_REASON[lang], standing?.rationale ?? ''].join(' ').trim());
  return { checks: { declined: false, ...checks }, reason };
}

/** How a worker's turn with a run ended: `cancelled` when its Ree went away, `lost` when another worker holds it now. */
export type SelfTestOutcome = 'finished' | 'paused' | 'error' | 'cancelled' | 'lost';

/** The run, still claimed by this worker: every write of a step carries it, so a worker taken over writes nothing. */
function stillHeld(testId: string, lease: Lease) {
  return sql`exists (select 1 from ${test} held where held.id = ${testId} and held.claimed_at = ${lease.at.toISOString()}::timestamptz)`;
}

/**
 * Takes one claimed run as far as it goes: writes its questions, answers
 * them one at a time, grades them one pass at a time, then ends it. No step
 * starts after `until`; `deadline` cuts off the model call in flight, and
 * the run is left paused where it was. Before each step the claim is
 * renewed and the Ree read again (a Ree deleted or taken down cancels the
 * run, refunded).
 */
async function advanceSelfTest(row: TestRow, lease: Lease, until: number, deadline: AbortSignal, deps: Required<SelfTestDeps>): Promise<SelfTestOutcome> {
  const lang = row.lang === 'zh' ? 'zh' : 'en';
  /* Built at each write: the claim moves on with every renewal. */
  const held = () => stillHeld(row.id, lease);
  let status = row.status;
  let grader: GraderModel | null = null;
  const going = () => Date.now() < until && !deadline.aborted;
  const step = async (): Promise<'cancelled' | 'lost' | null> => {
    if (!(await renew(row.id, lease, deps.now()))) return 'lost';
    if (!(await reeGone(db(), row.reeId))) return null;
    return (await closeSelfTest(row.id, 'cancelled', 'ree_gone', deps.now(), lease)) ? 'cancelled' : 'lost';
  };
  const fail = async (code: SelfTestError) => ((await closeSelfTest(row.id, 'error', code, deps.now(), lease)) ? 'error' : 'lost');

  if (status === 'generating' && going()) {
    const stop = await step();
    if (stop) return stop;
    const [{ n } = { n: 0 }] = await db().select({ n: count() }).from(item).where(eq(item.testId, row.id));
    if (n === 0) {
      let planned: PlannedQuestion[];
      try {
        planned = await deps.write({ ownerId: row.userId, seed: row.seed, lang, reeId: row.reeId, sources: await unchangedSources(db(), row.reeId, row.snapshot), signal: deadline });
      } catch (error) {
        if (deadline.aborted) return 'paused';
        console.warn(`self-test ${row.id} questions failed: ${error instanceof Error ? error.name : 'unknown'}`);
        return fail(error instanceof UnusableQuestions ? 'questions_unreadable' : 'generation_failed');
      }
      const wrote = await db().transaction(async (tx) => {
        const [mine] = await tx.select({ id: test.id }).from(test).where(and(eq(test.id, row.id), eq(test.status, 'generating'), eq(test.claimedAt, lease.at))).for('update');
        if (!mine) return false;
        await tx.insert(item).values(planned.map((question, at) => ({ testId: row.id, position: at + 1, kind: question.kind, question: question.question, fromSample: question.fromSample, basis: question.basis })));
        await tx.update(test).set({ status: 'answering' }).where(eq(test.id, row.id));
        return true;
      });
      if (!wrote) return 'lost';
    } else {
      const moved = await db().update(test).set({ status: 'answering' }).where(and(eq(test.id, row.id), eq(test.status, 'generating'), eq(test.claimedAt, lease.at))).returning({ id: test.id });
      if (moved.length === 0) return 'lost';
    }
    status = 'answering';
  }

  while (status === 'answering' && going()) {
    const stop = await step();
    if (stop) return stop;
    const [next] = await db().select().from(item).where(and(eq(item.testId, row.id), inArray(item.state, ['queued', 'answering']))).orderBy(asc(item.position)).limit(1);
    if (!next) {
      const moved = await db().update(test).set({ status: 'grading' }).where(and(eq(test.id, row.id), eq(test.status, 'answering'), eq(test.claimedAt, lease.at))).returning({ id: test.id });
      if (moved.length === 0) return 'lost';
      status = 'grading';
      break;
    }
    if (next.attempts >= SELF_TEST_ANSWER_TRIES) return fail('answer_failed');
    const where = and(eq(item.testId, row.id), eq(item.position, next.position));
    const taken = await db()
      .update(item)
      .set({ state: 'answering', attempts: next.attempts + 1 })
      .where(and(where, eq(item.state, next.state), eq(item.attempts, next.attempts), held()))
      .returning({ position: item.position });
    if (taken.length === 0) return 'lost';
    const ours = and(where, eq(item.state, 'answering'), eq(item.attempts, next.attempts + 1), held());
    try {
      const sources = await unchangedSources(db(), row.reeId, row.snapshot);
      const result = await deps.answer({ ownerId: row.userId, reeId: row.reeId, lang, question: next.question, sources, signal: deadline });
      await db()
        .update(item)
        .set(result.state === 'answered' ? { state: 'answered', answer: result.text, citations: result.citations } : { state: next.kind === 'decline' ? 'declined' : 'no_answer', answer: null, citations: [] })
        .where(ours);
    } catch (error) {
      /* Cut off by the request's end: not a try, asked again by the next worker. */
      if (deadline.aborted) {
        await db().update(item).set({ state: 'queued', attempts: next.attempts }).where(ours);
        return 'paused';
      }
      console.warn(`self-test ${row.id} q${next.position} answer failed: ${error instanceof Error ? error.name : 'unknown'}`);
      await db().update(item).set({ state: 'queued' }).where(ours);
    }
  }

  while (status === 'grading' && going()) {
    const stop = await step();
    if (stop) return stop;
    const [next] = await db().select().from(item).where(and(eq(item.testId, row.id), isNull(item.passed))).orderBy(asc(item.position)).limit(1);
    if (!next) return (await finishSelfTest(row.id, lease, deps.now())) ? 'finished' : 'lost';
    /* Lands only on the gradings it was computed from, while the claim is this worker's: a second worker's write makes this one a no-op. */
    const where = and(eq(item.testId, row.id), eq(item.position, next.position), isNull(item.passed), sql`jsonb_array_length(${item.grades}) = ${next.grades.length}`);
    const settled = settledWithoutGrader(next.state, lang);
    if (settled) {
      await db().update(item).set(settled).where(and(where, held()));
      continue;
    }
    if (next.state !== 'answered') return fail('answer_failed');
    const due = regrade('confirm_failure', next.grades.map(groundedPasses));
    let grades = next.grades;
    if (due.again) {
      try {
        grader ??= await deps.grader(row.userId);
      } catch (error) {
        console.warn(`self-test ${row.id} grader unavailable: ${error instanceof Error ? error.name : 'unknown'}`);
        return fail('grade_failed');
      }
      const graded = await gradeWithRetries(row, next, grader, due.swap, lang, deadline, () => renew(row.id, lease, deps.now()));
      if (graded === 'lost' || graded === 'paused') return graded;
      if (graded === 'failed' || graded === 'unreadable') return fail(graded === 'unreadable' ? 'grade_unreadable' : 'grade_failed');
      grades = [...next.grades, graded];
    }
    const results = grades.map(groundedPasses);
    const verdict = regrade('confirm_failure', results);
    if (verdict.again) {
      await db().update(item).set({ grades }).where(and(where, held()));
      continue;
    }
    const outcome = gradedOutcome(next.kind, verdict.passed, standingGrade(grades, results, verdict.passed), lang);
    await db().update(item).set({ state: 'graded', passed: verdict.passed, grades, ...outcome }).where(and(where, held()));
  }
  return 'paused';
}

/**
 * One grading pass, asked up to `SELF_TEST_GRADE_TRIES` times, the claim
 * renewed before each: `failed` when the grader never gave one
 * (`unreadable` when it always replied, unreadably), `lost` when the run was
 * taken over, `paused` when the request's end cut it off.
 */
async function gradeWithRetries(
  row: TestRow,
  next: ItemRow,
  grader: GraderModel,
  swap: boolean,
  lang: 'zh' | 'en',
  deadline: AbortSignal,
  renewClaim: () => Promise<boolean>,
): Promise<SelfTestGrade | 'failed' | 'unreadable' | 'lost' | 'paused'> {
  const input = { question: next.question, answer: next.answer ?? '', sources: next.citations.map((citation) => ({ n: citation.n, title: citation.title, text: citation.content ?? '' })), lang };
  let unreadable = true;
  for (let attempt = 0; attempt < SELF_TEST_GRADE_TRIES; attempt += 1) {
    if (deadline.aborted) return 'paused';
    if (attempt > 0 && !(await renewClaim())) return 'lost';
    try {
      return await gradeGrounded(input, grader, swap, deadline);
    } catch (error) {
      if (deadline.aborted) return 'paused';
      if (!(error instanceof UnreadableGrade)) unreadable = false;
      console.warn(`self-test ${row.id} q${next.position} grading failed: ${error instanceof Error ? error.name : 'unknown'}`);
    }
  }
  return unreadable ? 'unreadable' : 'failed';
}

/* ------------------------------------------------------------- the runs */

function fullDeps(deps: SelfTestDeps): Required<SelfTestDeps> {
  return { write: deps.write ?? writeQuestions, answer: deps.answer ?? answerQuestion, grader: deps.grader ?? selfTestGrader, now: deps.now ?? (() => new Date()) };
}

/**
 * How long a worker may go on. `budgetMs`: no step starts after it.
 * `stopMs`: the model call still going then is cut off and the run paused
 * (the request must end before its `maxDuration`); `budgetMs` when not
 * given.
 */
export interface RunBudget {
  budgetMs: number;
  stopMs?: number;
}

/**
 * Runs one self-test now, in the request that started it (after the
 * response): as far as its budget allows, then its claim is let go for the
 * cron. Does nothing when another worker holds it.
 */
export async function runSelfTest(testId: string, options: RunBudget, deps: SelfTestDeps = {}): Promise<SelfTestOutcome> {
  const full = fullDeps(deps);
  const deadline = AbortSignal.timeout(options.stopMs ?? options.budgetMs);
  const row = await claimSelfTest(full.now(), testId);
  if (!row) return 'lost';
  const lease: Lease = { at: row.claimedAt! };
  let outcome: SelfTestOutcome = 'paused';
  try {
    outcome = await advanceSelfTest(row, lease, Date.now() + options.budgetMs, deadline, full);
  } catch (error) {
    console.error(`self-test ${testId} step failed: ${error instanceof Error ? error.name : 'unknown'}`);
  }
  if (outcome === 'paused') await release(testId, lease);
  return outcome;
}

/** Open runs past `SELF_TEST_TIMEOUT_MS` become errors, refunded (§6.2). */
export async function failStaleSelfTests(now = new Date(), limit = 50): Promise<number> {
  const stale = await db()
    .select({ id: test.id })
    .from(test)
    .where(and(inArray(test.status, [...OPEN_SELF_TEST_STATUSES]), lt(test.createdAt, new Date(now.getTime() - SELF_TEST_TIMEOUT_MS))))
    .limit(limit);
  let closed = 0;
  for (const { id } of stale) if (await closeSelfTest(id, 'error', 'timeout', now)) closed += 1;
  return closed;
}

/** Open runs whose Ree was deleted or taken down are cancelled, refunded (§6.3). */
export async function cancelSelfTestsForGoneRees(now = new Date(), limit = 50): Promise<number> {
  const gone = await db()
    .select({ id: test.id })
    .from(test)
    .innerJoin(ree, eq(ree.id, test.reeId))
    .where(and(inArray(test.status, [...OPEN_SELF_TEST_STATUSES]), or(sql`${ree.deletedAt} is not null`, sql`${ree.moderatedAt} is not null`)))
    .limit(limit);
  let closed = 0;
  for (const { id } of gone) if (await closeSelfTest(id, 'cancelled', 'ree_gone', now)) closed += 1;
  return closed;
}

/** One cron tick: what the sweeps closed, then how each run taken forward ended. */
export interface SelfTestSweep {
  timedOut: number;
  reeGone: number;
  finished: number;
  errors: number;
  cancelled: number;
  paused: number;
  lost: number;
}

/**
 * `/api/cron/self-tests` (§6.2), every minute: the two sweeps, then runs
 * left without a live claim, `concurrency` at a time, until the budget.
 */
export async function processSelfTests(options: RunBudget & { concurrency: number }, deps: SelfTestDeps = {}): Promise<SelfTestSweep> {
  const full = fullDeps(deps);
  const until = Date.now() + options.budgetMs;
  const deadline = AbortSignal.timeout(options.stopMs ?? options.budgetMs);
  const summary: SelfTestSweep = { timedOut: await failStaleSelfTests(full.now()), reeGone: await cancelSelfTestsForGoneRees(full.now()), finished: 0, errors: 0, cancelled: 0, paused: 0, lost: 0 };
  const waiting: { id: string; lease: Lease }[] = [];
  const worker = async () => {
    while (Date.now() < until && !deadline.aborted) {
      const row = await claimSelfTest(full.now());
      if (!row) return;
      const lease: Lease = { at: row.claimedAt! };
      let outcome: SelfTestOutcome = 'paused';
      try {
        outcome = await advanceSelfTest(row, lease, until, deadline, full);
      } catch (error) {
        console.error(`self-test ${row.id} step failed: ${error instanceof Error ? error.name : 'unknown'}`);
      }
      summary[outcome === 'error' ? 'errors' : outcome] += 1;
      /* Kept claimed until every worker stops, so nobody takes it again this tick. */
      if (outcome === 'paused') waiting.push({ id: row.id, lease });
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, options.concurrency) }, worker));
  for (const { id, lease } of waiting) await release(id, lease);
  return summary;
}
