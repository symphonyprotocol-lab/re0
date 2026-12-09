/**
 * Blind tests in the console (docs/design/bounties.md §9): an
 * administrator's trial run of a bounty, the list of its trial runs, and one
 * run question by question -- what was asked, what the Ree answered from
 * which passages, and every grading. Opening a run shows its hidden
 * questions, so it is audited (`bounty.run.view`, §3.6).
 */
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import type { BountyCitation, BountyAnswerState, QuestionKind, RunStatus, StoredGrade } from '@/lib/domain/bounty';
import { db, schema } from '@/lib/infra/db';
import { AdminInputError, assertConsole, type Administrator } from '@/lib/services/admin';
import { audit } from '@/lib/services/admin';
import { questionsForRun, wordingOf } from '@/lib/services/bounty-questions';
import { startTrialRun } from '@/lib/services/bounty-runs';

const { bountyRun, bountyRunAnswer, ree } = schema;

/** `{ ree }`: a Ree's id or handle. Starts a trial run, or refuses with why (`AdminInputError`). */
export async function trialBounty(administrator: Administrator, bountyId: string, raw: Record<string, unknown>): Promise<{ runId: string }> {
  assertConsole(administrator);
  const result = await startTrialRun(administrator.id, bountyId, typeof raw.ree === 'string' ? raw.ree : '');
  if (!result.ok) throw new AdminInputError(result.reason === 'closed' ? 'bounty_closed' : result.reason);
  return { runId: result.runId };
}

export interface TrialRow {
  id: string;
  status: RunStatus;
  ree: string;
  score: number | null;
  passedCount: number | null;
  totalCount: number;
  createdAt: Date;
}

/** A bounty's trial runs, newest first. */
export async function listTrialRuns(administrator: Administrator, bountyId: string, limit = 10): Promise<TrialRow[]> {
  assertConsole(administrator);
  return db()
    .select({ id: bountyRun.id, status: bountyRun.status, ree: ree.name, score: bountyRun.score, passedCount: bountyRun.passedCount, totalCount: bountyRun.totalCount, createdAt: bountyRun.createdAt })
    .from(bountyRun)
    .innerJoin(ree, eq(ree.id, bountyRun.reeId))
    .where(and(eq(bountyRun.bountyId, bountyId), isNotNull(bountyRun.trialBy)))
    .orderBy(desc(bountyRun.createdAt))
    .limit(limit);
}

export interface RunAnswerView {
  /** The question's id: what an appeal's ruling names (bounty-appeals.ts). */
  questionId: string;
  position: number;
  ordinal: number;
  kind: QuestionKind;
  /** The wording this run asked. */
  asked: string;
  variant: number;
  state: BountyAnswerState;
  text: string | null;
  citations: BountyCitation[];
  grades: StoredGrade[];
  rubric: string[];
  passed: boolean | null;
}

export interface RunView {
  id: string;
  bountyId: string;
  trial: boolean;
  status: RunStatus;
  ree: { id: string; name: string; slug: string };
  score: number | null;
  passedCount: number | null;
  totalCount: number;
  sources: number;
  errorCode: string | null;
  createdAt: Date;
  finishedAt: Date | null;
  answers: RunAnswerView[];
}

/** One run of this bounty, question by question; null when there is none. Audited. */
export async function openBountyRun(administrator: Administrator, bountyId: string, runId: string): Promise<RunView | null> {
  assertConsole(administrator);
  const [run] = await db()
    .select({ run: bountyRun, ree: { id: ree.id, name: ree.name, slug: ree.slug } })
    .from(bountyRun)
    .innerJoin(ree, eq(ree.id, bountyRun.reeId))
    .where(and(eq(bountyRun.id, runId), eq(bountyRun.bountyId, bountyId)))
    .limit(1);
  if (!run) return null;
  const questions = new Map((await questionsForRun(db(), bountyId)).map((question) => [question.id, question]));
  const answers = await db().select().from(bountyRunAnswer).where(eq(bountyRunAnswer.runId, runId)).orderBy(bountyRunAnswer.position);
  await audit(db(), { administratorId: administrator.id, action: 'bounty.run.view', target: bountyId, after: { run: runId, answers: answers.length } });
  return {
    id: run.run.id,
    bountyId,
    trial: run.run.trialBy !== null,
    status: run.run.status,
    ree: run.ree,
    score: run.run.score,
    passedCount: run.run.passedCount,
    totalCount: run.run.totalCount,
    sources: run.run.snapshot.knowledge.length,
    errorCode: run.run.errorCode,
    createdAt: run.run.createdAt,
    finishedAt: run.run.finishedAt,
    answers: answers.map((answer) => {
      const question = questions.get(answer.questionId);
      return {
        questionId: answer.questionId,
        position: answer.position,
        ordinal: question?.ordinal ?? 0,
        kind: question?.kind ?? 'answer',
        asked: question ? wordingOf(question, answer.variant) : '',
        variant: answer.variant,
        state: answer.state,
        text: answer.text,
        citations: answer.citations,
        grades: answer.grades,
        rubric: question?.rubric ?? [],
        passed: answer.override ? answer.override.passed : answer.passed,
      };
    }),
  };
}
