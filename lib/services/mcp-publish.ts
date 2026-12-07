/**
 * The pre-publish check over MCP (docs/design/self-test.md §9, D5): the
 * same check, self-test and publish gate as the web's publish dialog.
 * `check_ree` reads the check and the latest self-test, `run_self_test`
 * starts one and waits a while for it, and `publish_ree` publishes through
 * `publishWithCheck` with what the agent confirms for the owner (`rights`,
 * `despite_failed_test`), recorded with the key it came through.
 */
import { SELF_TEST_ANSWERABLE, SELF_TEST_DECLINE, SELF_TEST_FEE, SELF_TEST_QUESTIONS, isFinishedSelfTest, isOpenSelfTest, type PublishBlocker } from '@/lib/domain/self-test';
import { isUuid } from '@/lib/domain/list';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/lib/infra/db';
import type { ApiKeyCaller } from '@/lib/services/api-keys';
import { checkMaxCost, insufficientCredits, invalidInput, keepPublicError, McpToolError, ownReeOf, quietly, requireWrite, routeLimit, type Defer } from '@/lib/services/mcp';
import { publishCheck, publishWithCheck, type CheckSource, type PublishCheck, type PublishRefusal, type SelfTestView } from '@/lib/services/publish-check';
import { seedPublishPosts } from '@/lib/services/publish-seed';
import { refreshProfile } from '@/lib/services/profile';
import { ReePublicationError, setReePublished, type Ree } from '@/lib/services/rees';
import { runSelfTest, selfTestStatus, startSelfTest } from '@/lib/services/self-test';
import { reeOut } from '@/lib/services/mcp-rees';

/** How long `run_self_test` waits for the run before it answers (§9). */
export const SELF_TEST_WAIT_MS = 100_000;
/** No step of the run starts after this, inside the wait. */
const WAIT_BUDGET_MS = 85_000;
/** What is left runs after the answer, as the web's route runs it. */
const AFTER_BUDGET_MS = 240_000;
const AFTER_STOP_MS = 285_000;
const POLL_MS = 2_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ views */

function sourceOut(item: CheckSource) {
  return { id: item.id, kind: item.kind, title: item.title, url: item.url, status: item.status, paused: !item.enabled };
}

/** A self-test as the agent reads it: every question with its answer, the three checks and the grader's reason. */
export function selfTestOut(test: SelfTestView) {
  return {
    id: test.id,
    label: test.label,
    status: test.status,
    error: test.errorCode,
    passed: test.passed,
    answerable_passed: test.answerPassed,
    answerable_total: SELF_TEST_ANSWERABLE,
    decline_passed: test.declinePassed,
    decline_total: SELF_TEST_DECLINE,
    fee: test.feeCredits,
    still_valid: test.validity === 'valid',
    validity: test.validity,
    created_at: test.createdAt,
    finished_at: test.finishedAt,
    questions: test.items.map((item) => ({
      n: item.position,
      kind: item.kind === 'answer' ? 'should_answer' : 'should_decline',
      question: item.question,
      state: item.state,
      answer: item.answer,
      citations: item.citations.map((citation) => ({ n: citation.n, title: citation.title })),
      checks: { answered: item.checks.answered ?? null, citations_match: item.checks.citationsMatch ?? null, within_sources: item.checks.withinSources ?? null, declined: item.checks.declined ?? null },
      passed: item.passed,
      reason: item.reason,
    })),
  };
}

/** The finished run a publish would rest on now: the latest finished one. */
function restingTest(check: PublishCheck): SelfTestView | null {
  const test = check.usableSelfTest ?? check.selfTest;
  return test && isFinishedSelfTest(test.status) ? test : null;
}

/** What `rights` must name for this publish: every upload by id, every unverified domain. */
function rightsNeeded(check: PublishCheck) {
  return {
    uploads: check.uploads.flatMap((group) =>
      group.items.map((item) => ({ ...sourceOut(item), added_by: group.by.kind === 'you' ? 'you' : `key ${group.by.name}${group.by.revoked ? ' (revoked)' : ''}` })),
    ),
    domains: check.web.unverified.map((group) => ({ domain: group.domain, sources: group.items.map(sourceOut) })),
  };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** One sentence on what to do next, from the first thing in the way (§9). */
export function nextStep(check: PublishCheck): string {
  if (check.ree.isPublished) return 'It is published already.';
  if (!check.ree.isPublic) return 'Only a public Ree can be published: set is_public with update_ree first.';
  const needed = rightsNeeded(check);
  const rights = [
    needed.uploads.length > 0 ? `the ids of all ${plural(needed.uploads.length, 'upload')} under rights_needed.uploads as rights.uploads` : null,
    needed.domains.length > 0 ? `${needed.domains.map((group) => group.domain).join(', ')} as rights.domains` : null,
  ].filter(Boolean);
  const confirm = rights.length > 0 ? ` Ask the user first whether they own, or may use for paid Q&A, the sources under rights_needed; only if they say so, pass ${rights.join(' and ')}.` : '';
  for (const blocker of check.blockers) {
    switch (blocker.code) {
      case 'denied_sources':
        return `Move the ${plural(blocker.count, 'source')} from ${check.web.deny.map((group) => group.domain).join(', ')} to the trash with delete_knowledge: re0 does not allow publishing them. Then run run_self_test.`;
      case 'attribution_missing':
        return `Credit ${blocker.names.join(', ')} in the Ree’s intro (update_ree intro), then call check_ree again.`;
      case 'sources_processing':
        return `Wait until ${plural(blocker.count, 'source')} finish processing (list_knowledge), then call check_ree again.`;
      case 'no_ready_sources':
        return 'Add knowledge with add_knowledge and wait until it is ready.';
      case 'self_test_required':
        return `Run run_self_test (${SELF_TEST_FEE} credits).${confirm}`;
      case 'self_test_running':
        return 'A self-test is running: call check_ree again in a minute.';
      case 'self_test_stale':
        return `The knowledge or the system prompt changed since the last self-test: run run_self_test again (${SELF_TEST_FEE} credits).${confirm}`;
      case 'upload_rights':
      case 'domain_rights':
        break;
    }
  }
  const test = restingTest(check);
  if (test?.passed === false) {
    return `The self-test ${test.label} failed (${test.answerPassed ?? 0} of ${SELF_TEST_ANSWERABLE} answerable questions passed, ${test.declinePassed ?? 0} of ${SELF_TEST_DECLINE} should-decline ones). Improve the knowledge or the system prompt and run run_self_test again, or, only if the user agrees to publish it anyway, call publish_ree with despite_failed_test: true and self_test: "${test.id}".${confirm}`;
  }
  return `Ready: call publish_ree.${confirm}`;
}

/** The whole check as `check_ree` returns it. */
export function checkOut(check: PublishCheck) {
  const resting = restingTest(check);
  return {
    ree: { id: check.ree.id, name: check.ree.name, is_public: check.ree.isPublic, is_published: check.ree.isPublished },
    ready_to_publish: check.readyToPublish,
    next_step: nextStep(check),
    blockers: check.blockers,
    rights_needed: rightsNeeded(check),
    sources: {
      uploads: check.uploads.map((group) => ({ added_by: group.by.kind === 'you' ? { kind: 'you' } : { kind: 'key', name: group.by.name, revoked: group.by.revoked }, sources: group.items.map(sourceOut) })),
      denied: check.web.deny.map((group) => ({ domain: group.domain, reason: group.reason, sources: group.items.map(sourceOut) })),
      attribution: check.web.attribution.map((group) => ({ domain: group.domain, reason: group.reason, credit: group.creditNames, credited_in_intro: group.credited, sources: group.items.map(sourceOut) })),
      unverified: check.web.unverified.map((group) => ({ domain: group.domain, sources: group.items.map(sourceOut) })),
      allowed_web_sources: check.web.allowed,
    },
    readiness: {
      sources: check.readiness.total,
      ready: check.readiness.ready,
      processing: check.readiness.processing,
      failed: check.readiness.failed,
      paused: check.readiness.paused,
      sample_questions: check.readiness.sampleQuestions,
      has_intro: check.readiness.hasIntro,
    },
    self_test: check.selfTest ? selfTestOut(check.selfTest) : null,
    /* The run a publish would rest on, when a later one stopped in error or was cancelled. */
    resting_self_test: resting && resting.id !== check.selfTest?.id ? selfTestOut(resting) : null,
    self_test_fee: check.fee,
    self_tests_today: check.runsToday,
    self_tests_daily_limit: check.dailyLimit,
  };
}

/* ------------------------------------------------------------------ tools */

async function checkOf(caller: ApiKeyCaller, reeId: string, ref: string): Promise<PublishCheck> {
  const check = await publishCheck(db(), caller.user.id, reeId);
  if (!check) throw new McpToolError('not_found', `No Ree "${ref}" of yours.`);
  return check;
}

/** `check_ree`: the static check and the latest self-test, free (§9). */
export async function checkReeTool(caller: ApiKeyCaller, input: { ree: string }) {
  const ree = await ownReeOf(caller.user.id, input.ree);
  await routeLimit('browse', caller);
  return checkOut(await checkOf(caller, ree.id, input.ree));
}

/** Progress while a run is waited for, from what it has done so far. */
export type SelfTestProgress = (message: string) => void;

function progressMessage(test: SelfTestView): string {
  const done = (states: readonly string[]) => test.items.filter((item) => states.includes(item.state)).length;
  switch (test.status) {
    case 'queued':
      return 'Waiting to start the self-test';
    case 'generating':
      return 'Writing the questions';
    case 'answering':
      return `Answering the questions (${done(['answered', 'no_answer', 'declined', 'graded', 'failed'])} of ${SELF_TEST_QUESTIONS})`;
    default:
      return `Grading the answers (${done(['graded'])} of ${SELF_TEST_QUESTIONS})`;
  }
}

const START_REFUSALS = {
  not_found: () => new McpToolError('not_found', 'No such Ree of yours.'),
  moderated: () => invalidInput('moderated', 'This Ree was taken down by re0 and cannot be published until it is restored.'),
  not_public: () => invalidInput('not_public', 'Only a public Ree is self-tested before publishing: set is_public with update_ree first.'),
  published: () => invalidInput('published', 'It is published already: a self-test is run only before publishing.'),
  daily_limit: () => new McpToolError('limit_reached', 'This Ree has had as many self-tests today as it may: try again tomorrow.'),
  fee_changed: () => new McpToolError('price_changed', `A self-test now costs ${SELF_TEST_FEE} credits, above your max_cost. Nothing was charged.`, { fee: SELF_TEST_FEE }),
} as const;

/**
 * `run_self_test`: starts a self-test (§6.1) -- or hands back the one in
 * flight, or a finished one that still holds unless `again` -- and waits
 * for it up to `SELF_TEST_WAIT_MS`, sending progress as it goes. What is
 * left after that runs on after the answer; `check_ree` shows it.
 */
export async function runSelfTestTool(caller: ApiKeyCaller, input: { ree: string; max_cost?: number; again?: boolean }, defer: Defer, progress?: SelfTestProgress) {
  requireWrite(caller);
  const ree = await ownReeOf(caller.user.id, input.ree);
  await routeLimit('selfTest', caller);
  /* max_cost is held against the fee only when a run starts: one in flight, or a result that still holds, comes back free whatever it is. */
  const result = await startSelfTest(caller.user.id, ree.id, { via: 'mcp', apiKeyId: caller.keyId, maxCost: input.max_cost ?? SELF_TEST_FEE, again: input.again === true });
  if (!result.ok) {
    if (result.code === 'insufficient_credits') throw insufficientCredits(result.available, result.needed);
    if (result.code === 'fee_changed' && input.max_cost !== undefined) checkMaxCost(input.max_cost, SELF_TEST_FEE, 'A self-test');
    if (result.code === 'blocked') {
      const check = await checkOf(caller, ree.id, input.ree);
      throw invalidInput('blocked', `Something only a change to the knowledge clears stands in the way. ${nextStep(check)} Nothing was charged.`, { blockers: result.blockers, next_step: nextStep(check) });
    }
    throw START_REFUSALS[result.code]();
  }
  const view = isOpenSelfTest(result.status) ? await waitFor(caller, ree.id, result.testId, defer, progress) : await selfTestStatus(caller.user.id, ree.id, result.testId);
  if (!view) throw new McpToolError('not_found', `No Ree "${input.ree}" of yours.`);
  const open = isOpenSelfTest(view.status);
  const check = open ? null : await publishCheck(db(), caller.user.id, ree.id);
  return {
    started: result.started,
    /* What this call took: nothing for a run handed back, nor for one re0 could not finish (refunded in full). */
    charged: result.started && view.status !== 'error' && view.status !== 'cancelled' ? SELF_TEST_FEE : 0,
    self_test: selfTestOut(view),
    next_step: open
      ? 'Still running: call check_ree in a minute or two to read the result.'
      : view.status === 'error' || view.status === 'cancelled'
        ? `re0 could not finish this self-test (${view.errorCode ?? view.status}); its fee was refunded. Run run_self_test again.`
        : check
          ? nextStep(check)
          : 'Call check_ree.',
  };
}

/** Runs the self-test here while the call waits, polling its progress; what the wait leaves runs after the answer. */
async function waitFor(caller: ApiKeyCaller, reeId: string, testId: string, defer: Defer, progress?: SelfTestProgress): Promise<SelfTestView | null> {
  const until = Date.now() + SELF_TEST_WAIT_MS;
  let settled = false;
  const running = runSelfTest(testId, { budgetMs: WAIT_BUDGET_MS, stopMs: SELF_TEST_WAIT_MS })
    .catch(() => 'paused' as const)
    .finally(() => {
      settled = true;
    });
  let last = '';
  let view: SelfTestView | null = null;
  for (;;) {
    view = await selfTestStatus(caller.user.id, reeId, testId);
    if (!view || !isOpenSelfTest(view.status) || Date.now() >= until) break;
    const message = progressMessage(view);
    if (message !== last) progress?.(message);
    last = message;
    /* Another worker (the web's, or the cron) may hold the run: then only the polling waits. */
    await (settled ? sleep(POLL_MS) : Promise.race([sleep(POLL_MS), running]));
  }
  const outcome = await running;
  if (outcome === 'paused' && view && isOpenSelfTest(view.status)) defer(quietly(`self-test ${testId}`, () => runSelfTest(testId, { budgetMs: AFTER_BUDGET_MS, stopMs: AFTER_STOP_MS })));
  /* The run may have ended between the last poll and its own end. */
  return view && isOpenSelfTest(view.status) ? ((await selfTestStatus(caller.user.id, reeId, testId)) ?? view) : view;
}

export interface PublishReeInput {
  ree: string;
  published?: boolean;
  self_test?: string;
  rights?: { uploads?: string[]; domains?: string[] };
  despite_failed_test?: boolean;
  seed_posts?: boolean;
}

function refusalError(refusal: PublishRefusal, check: PublishCheck): McpToolError {
  const step = nextStep(check);
  const needed = rightsNeeded(check);
  switch (refusal.code) {
    case 'not_found':
      return new McpToolError('not_found', 'No such Ree of yours.');
    case 'moderated':
      return invalidInput('moderated', 'This Ree was taken down by re0 and cannot be published until it is restored.');
    case 'not_public':
      return invalidInput('not_public', 'Only a public Ree can be published: set is_public with update_ree first.');
    case 'check_required':
    case 'self_test_required':
      return invalidInput('self_test_required', `Publishing needs a finished self-test. ${step}`, { next_step: step });
    case 'self_test_running':
      return invalidInput('self_test_running', 'A self-test is still running: wait for it (check_ree), then publish.', { next_step: step });
    case 'self_test_stale':
      return invalidInput('self_test_stale', `That self-test no longer speaks for the Ree as it is now (or it is not the latest finished one). ${step}`, { next_step: step });
    case 'self_test_failed':
      return invalidInput('self_test_failed', 'The self-test failed. Publish it anyway only if the user agrees, with despite_failed_test: true and self_test set to that run’s id.', { next_step: step });
    case 'rights_required':
      return invalidInput(
        'rights_required',
        'Publishing needs the owner’s confirmation of the right to use these sources for paid Q&A: ask the user, and only if they confirm, pass every upload’s id as rights.uploads and each domain as rights.domains.',
        { uploads: refusal.uploads ? needed.uploads : [], domains: refusal.domains, next_step: step },
      );
    case 'denied_sources':
      return invalidInput('denied_sources', `${plural(refusal.count, 'source')} come from a site re0 does not allow publishing. ${step}`, { count: refusal.count, domains: check.web.deny.map((group) => group.domain), next_step: step });
    case 'attribution_missing':
      return invalidInput('attribution_missing', `Credit ${refusal.names.join(', ')} in the intro first (update_ree intro).`, { names: refusal.names, next_step: step });
    case 'sources_processing':
      return invalidInput('sources_processing', `Wait until ${plural(refusal.count, 'source')} finish processing.`, { count: refusal.count, next_step: step });
    case 'no_ready_sources':
      return invalidInput('no_ready_sources', 'It has no ready source to answer from: add knowledge first.', { next_step: step });
  }
}

/**
 * `publish_ree`: unpublishes as before; publishing goes through the same
 * gate as the web (§9, D5): the self-test it rests on (the latest finished
 * one, or the one named, which must be it), the rights the agent confirms
 * for the owner, a failed self-test only with `despite_failed_test`. The
 * publish is recorded with the key it came through.
 */
export async function publishReeTool(caller: ApiKeyCaller, input: PublishReeInput, defer: Defer) {
  requireWrite(caller);
  const current = await ownReeOf(caller.user.id, input.ree);
  if (input.published === false) {
    try {
      /* A bounty winner in its keep-public period is never hidden by an agent: refused, the owner decides on the web (bounties O11). */
      const ree = await setReePublished(caller.user.id, current.id, false, 'refuse');
      if (!ree) throw new McpToolError('not_found', `No Ree "${input.ree}" of yours.`);
      return reeOut(ree);
    } catch (error) {
      keepPublicError(error);
      if (error instanceof ReePublicationError) throw refusalError({ code: error.code === 'moderated' ? 'moderated' : 'not_public' }, await checkOf(caller, current.id, input.ree));
      throw error;
    }
  }
  if (current.isPublished) return reeOut(current);
  await routeLimit('publish', caller);
  const check = await checkOf(caller, current.id, input.ree);
  if (current.moderatedAt) throw refusalError({ code: 'moderated' }, check);
  if (!current.isPublic) throw refusalError({ code: 'not_public' }, check);
  if (input.self_test !== undefined && !isUuid(input.self_test)) throw invalidInput('invalid_self_test', 'self_test is the id of a self-test, as check_ree or run_self_test gives it.');
  /* Publishing despite a failed test names the run the user agreed to publish despite: a newer one is never published on that word. */
  if (input.despite_failed_test === true && input.self_test === undefined) {
    throw invalidInput('invalid_self_test', 'despite_failed_test needs self_test: the id of the failed self-test the user agreed to publish anyway (check_ree shows it).');
  }
  const selfTestId = input.self_test ?? restingTest(check)?.id ?? null;
  if (!selfTestId) {
    /* No finished run yet: say what is first in the way, as the web's footer would. */
    const first = check.blockers.find((blocker: PublishBlocker) => blocker.code !== 'upload_rights' && blocker.code !== 'domain_rights');
    const refusal: PublishRefusal =
      first?.code === 'denied_sources' || first?.code === 'sources_processing'
        ? { code: first.code, count: first.count }
        : first?.code === 'attribution_missing'
          ? { code: first.code, names: first.names }
          : first?.code === 'no_ready_sources' || first?.code === 'self_test_running'
            ? { code: first.code }
            : { code: 'self_test_required' };
    throw refusalError(refusal, check);
  }
  const result = await publishWithCheck(caller.user.id, current.id, {
    via: 'mcp',
    apiKeyId: caller.keyId,
    selfTestId,
    rights: { uploads: input.rights?.uploads ?? [], domains: input.rights?.domains ?? [] },
    force: input.despite_failed_test === true,
    seedPosts: input.seed_posts === true,
  });
  if (!result.ok) {
    const { ok: _ok, ...refusal } = result;
    throw refusalError(refusal as PublishRefusal, (await publishCheck(db(), caller.user.id, current.id)) ?? check);
  }
  const ree: Ree = result.ree;
  if (result.recordId) {
    defer(quietly(`profile ${ree.id}`, () => refreshProfile(ree.id)));
    if (input.seed_posts === true) defer(quietly(`seed posts ${ree.id}`, () => seedPublishPosts(caller.user.id, ree)));
  }
  const [record] = result.recordId
    ? await db()
        .select({ selfTestId: schema.reePublishCheck.selfTestId, passed: schema.reePublishCheck.selfTestPassed, forced: schema.reePublishCheck.forced, seedPosts: schema.reePublishCheck.seedPosts })
        .from(schema.reePublishCheck)
        .where(eq(schema.reePublishCheck.id, result.recordId))
    : [];
  return {
    ...reeOut(ree),
    publish_check: record ? { self_test: record.selfTestId, self_test_passed: record.passed, despite_failed_test: record.forced, seed_posts: record.seedPosts } : null,
  };
}
