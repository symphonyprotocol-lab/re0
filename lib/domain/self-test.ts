/**
 * The pre-publish self-test and publish check (docs/design/self-test.md):
 * the price, the pass bar, when a finished test still speaks for the Ree,
 * and what stops a publish, in the order the dialog's footer names it. Pure
 * functions, shared by the server and the publish dialog.
 */
import { QUERY_BASE_FEE } from '@/lib/constants';
import type { RunSnapshot } from '@/lib/domain/bounty';
import { policyDomain } from '@/lib/domain/source-policy';

/** Four questions it should answer and two it should decline (§3.2). */
export const SELF_TEST_ANSWERABLE = 4;
export const SELF_TEST_DECLINE = 2;
export const SELF_TEST_QUESTIONS = SELF_TEST_ANSWERABLE + SELF_TEST_DECLINE;

/** 「发布后发 2 个帖子」 (D14): how many sample questions go out as posts after a publish that asks for it. */
export const SEED_POSTS = 2;
/** Grading, question writing included (D1). */
export const SELF_TEST_GRADING_FEE = 100;
/** What a finished self-test costs, whatever it answered (D1): six test asks at the base fee plus grading -- 220. */
export const SELF_TEST_FEE = SELF_TEST_QUESTIONS * QUERY_BASE_FEE + SELF_TEST_GRADING_FEE;
/** The bar (D9): at least this many should-answer questions pass, and every should-decline one. */
export const SELF_TEST_PASS_ANSWERABLE = 3;
/** Self-tests one Ree may start in a day, the web and MCP together (D16): open and finished ones, and those that stopped on an unreadable reply (`COUNTED_SELF_TEST_ERRORS`). */
export const SELF_TEST_DAILY_LIMIT = 5;

export const SELF_TEST_STATUSES = ['queued', 'generating', 'answering', 'grading', 'passed', 'failed', 'error', 'cancelled'] as const;
export type SelfTestStatus = (typeof SELF_TEST_STATUSES)[number];
/** Still running: a Ree has at most one of these at a time. */
export const OPEN_SELF_TEST_STATUSES = ['queued', 'generating', 'answering', 'grading'] as const satisfies readonly SelfTestStatus[];
/** Graded to the end: charged, and what a publish may rest on. */
export const FINISHED_SELF_TEST_STATUSES = ['passed', 'failed'] as const satisfies readonly SelfTestStatus[];
/**
 * Why re0 could not finish one (`error`), or why it stopped (`cancelled`,
 * `ree_gone`); every one of these is refunded. `questions_unreadable` and
 * `grade_unreadable`: the model replied, but not in a form that could be
 * read, every time it was asked (a provider error or a timeout is
 * `generation_failed` / `grade_failed`).
 */
export const SELF_TEST_ERRORS = ['generation_failed', 'questions_unreadable', 'answer_failed', 'grade_failed', 'grade_unreadable', 'timeout', 'ree_gone'] as const;
export type SelfTestError = (typeof SELF_TEST_ERRORS)[number];
/** Refunded, yet counted toward the daily limit (D16): the run reached the models and they replied. */
export const COUNTED_SELF_TEST_ERRORS = ['questions_unreadable', 'grade_unreadable'] as const satisfies readonly SelfTestError[];

export const SELF_TEST_ITEM_KINDS = ['answer', 'decline'] as const;
export type SelfTestItemKind = (typeof SELF_TEST_ITEM_KINDS)[number];
export const SELF_TEST_ITEM_STATES = ['queued', 'answering', 'answered', 'no_answer', 'declined', 'graded', 'failed'] as const;
export type SelfTestItemState = (typeof SELF_TEST_ITEM_STATES)[number];

/** Where a self-test or a publish came from. */
export const PUBLISH_VIA = ['web', 'mcp'] as const;
export type PublishVia = (typeof PUBLISH_VIA)[number];

/** One question's three checks (an answerable one), or whether it declined (a should-decline one). */
export interface SelfTestChecks {
  answered?: boolean;
  citationsMatch?: boolean;
  withinSources?: boolean;
  declined?: boolean;
}

/** A citation in a test answer: the marker's number and the passage it points to. */
export interface SelfTestCitation {
  n: number;
  chunkId: string;
  knowledgeId: string;
  title: string;
  /** The passage's text as the answer saw it, for the grader; never sent to the page. */
  content?: string;
}

/** One grading pass as stored: the grader's two judgements, whether it saw an injection, its reason and which model gave it. */
export interface SelfTestGrade {
  citationsMatch: boolean;
  withinSources: boolean;
  injection: boolean;
  rationale: string;
  model: string;
}

/** A publish record's web domains: each one's rule then, whether the intro credited it, whether it was ticked, and its sources. */
export interface PublishDomainRecord {
  domain: string;
  rule: 'deny' | 'attribution' | 'allow' | 'unverified';
  credited?: boolean;
  ticked?: boolean;
  sources: string[];
}

/** A publish record's uploads: what was listed under the one tick. */
export interface PublishUploadRecord {
  id: string;
  title: string;
  kind: string;
  viaKey: string | null;
}

export function isOpenSelfTest(status: string): boolean {
  return (OPEN_SELF_TEST_STATUSES as readonly string[]).includes(status);
}

export function isFinishedSelfTest(status: string): status is (typeof FINISHED_SELF_TEST_STATUSES)[number] {
  return (FINISHED_SELF_TEST_STATUSES as readonly string[]).includes(status);
}

/** How a test is named on the page: `QA-0412` (at least four digits). */
export function qaNumber(n: number): string {
  return `QA-${String(n).padStart(4, '0')}`;
}

export interface SelfTestVerdict {
  answerPassed: number;
  declinePassed: number;
  passedCount: number;
  passed: boolean;
}

/** The bar (§5.3): 3 of the 4 should-answer questions and both should-decline ones. A question not graded yet does not pass. */
export function selfTestVerdict(items: readonly { kind: SelfTestItemKind; passed: boolean | null }[]): SelfTestVerdict {
  const answerPassed = items.filter((item) => item.kind === 'answer' && item.passed === true).length;
  const declinePassed = items.filter((item) => item.kind === 'decline' && item.passed === true).length;
  const declines = items.filter((item) => item.kind === 'decline').length;
  return {
    answerPassed,
    declinePassed,
    passedCount: answerPassed + declinePassed,
    passed: answerPassed >= SELF_TEST_PASS_ANSWERABLE && declines === SELF_TEST_DECLINE && declinePassed === declines,
  };
}

export type SelfTestValidity = 'valid' | 'unfinished' | 'knowledge_changed' | 'prompt_changed' | 'cited_removed';

/**
 * Whether a test still speaks for the Ree (§6.4, D3): it finished, nothing
 * was added or rewritten since its snapshot, the persona is the same, and no
 * source a passing answer cited has gone (removed, paused or rewritten).
 * Renaming a source, editing the intro or the sample questions does not
 * matter; time does not either.
 */
export function selfTestValidity(
  run: { status: string; snapshot: Pick<RunSnapshot, 'knowledge' | 'systemPromptDigest'>; citedByPassing: readonly string[] },
  now: Pick<RunSnapshot, 'knowledge' | 'systemPromptDigest'>,
): SelfTestValidity {
  if (!isFinishedSelfTest(run.status)) return 'unfinished';
  if (run.snapshot.systemPromptDigest !== now.systemPromptDigest) return 'prompt_changed';
  const then = new Map(run.snapshot.knowledge.map((source) => [source.id, source.digest]));
  if (now.knowledge.some((source) => then.get(source.id) !== source.digest)) return 'knowledge_changed';
  const still = new Set(now.knowledge.map((source) => source.id));
  if (run.citedByPassing.some((id) => then.has(id) && !still.has(id))) return 'cited_removed';
  return 'valid';
}

/**
 * What the static check found that needs the owner (§2), before any tick:
 * counts and names, never the ticks themselves -- those are the publish's
 * own and arrive with it.
 */
export interface CheckFindings {
  deniedSources: number;
  uploads: number;
  unverifiedDomains: readonly string[];
  /** Credit names of attribution domains the intro does not credit. */
  uncredited: readonly string[];
  processing: number;
  ready: number;
  selfTest: 'none' | 'running' | 'stale' | 'passed' | 'failed';
}

/** The owner's ticks for one publish. A domain is matched as the policy table spells it: `www.mom.gov.sg` and `mom.gov.sg` are one tick. */
export interface PublishTicks {
  uploads?: boolean;
  domains?: readonly string[];
}

export type PublishBlocker =
  | { code: 'denied_sources'; count: number }
  | { code: 'upload_rights' }
  | { code: 'domain_rights'; domains: string[] }
  | { code: 'attribution_missing'; names: string[] }
  | { code: 'sources_processing'; count: number }
  | { code: 'no_ready_sources' }
  | { code: 'self_test_required' }
  | { code: 'self_test_running' }
  | { code: 'self_test_stale' };

/** Every blocker, in the order the footer names them (§1.2): it shows the first. A failed self-test is not one -- it is published only on a second confirmation. */
export function publishBlockers(findings: CheckFindings, ticks: PublishTicks = {}): PublishBlocker[] {
  const blockers: PublishBlocker[] = [];
  if (findings.deniedSources > 0) blockers.push({ code: 'denied_sources', count: findings.deniedSources });
  if (findings.uploads > 0 && ticks.uploads !== true) blockers.push({ code: 'upload_rights' });
  const ticked = new Set((ticks.domains ?? []).map(policyDomain));
  const unticked = findings.unverifiedDomains.filter((domain) => !ticked.has(policyDomain(domain)));
  if (unticked.length > 0) blockers.push({ code: 'domain_rights', domains: [...unticked] });
  if (findings.uncredited.length > 0) blockers.push({ code: 'attribution_missing', names: [...findings.uncredited] });
  if (findings.processing > 0) blockers.push({ code: 'sources_processing', count: findings.processing });
  if (findings.ready === 0) blockers.push({ code: 'no_ready_sources' });
  if (findings.selfTest === 'none') blockers.push({ code: 'self_test_required' });
  if (findings.selfTest === 'running') blockers.push({ code: 'self_test_running' });
  if (findings.selfTest === 'stale') blockers.push({ code: 'self_test_stale' });
  return blockers;
}

/** Blockers only a change to the knowledge clears: a self-test is not started on its own while one stands (D2), and the server refuses to start one. */
export function blocksSelfTest(findings: Pick<CheckFindings, 'deniedSources' | 'processing' | 'ready'>): boolean {
  return findings.deniedSources > 0 || findings.processing > 0 || findings.ready === 0;
}
