import { after, type NextRequest } from 'next/server';
import { body, fail, json } from '@/lib/http/respond';
import { rateLimited } from '@/lib/http/rate-limit';
import { apiUser } from '@/lib/http/session';
import { isOpenSelfTest } from '@/lib/domain/self-test';
import { runSelfTest, startSelfTest, type StartRefusal } from '@/lib/services/self-test';

export const maxDuration = 300;

/** The run started here starts no step after this; the cron takes over what is left. */
const RUN_BUDGET_MS = 240_000;
/** A model call still going this long after the start is cut off and the run paused, inside `maxDuration`. */
const RUN_STOP_MS = 285_000;

const STATUS: Record<StartRefusal['code'], number> = {
  not_found: 404,
  /* As publishing says them. */
  moderated: 422,
  not_public: 422,
  published: 409,
  blocked: 409,
  daily_limit: 429,
  fee_changed: 409,
  insufficient_credits: 402,
};

/**
 * Starts a pre-publish self-test of one of the caller's Rees
 * (docs/design/self-test.md §6.1, §10): `{maxCost, again?}` →
 * `{selfTest: {id, status, started}}`. An open run, or a finished one that
 * still holds when `again` is not set, is handed back instead (`started:
 * false`, nothing charged).
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('selfTest', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  const input = await body(request);
  if (typeof input.maxCost !== 'number' || (input.again !== undefined && typeof input.again !== 'boolean')) return fail('invalid_self_test', 422);
  const result = await startSelfTest(user.id, (await context.params).id, { via: 'web', maxCost: input.maxCost, again: input.again === true });
  if (!result.ok) {
    if (result.code === 'insufficient_credits') return json({ error: result.code, balance: result.available, needed: result.needed }, STATUS[result.code]);
    if (result.code === 'blocked') return json({ error: result.code, blockers: result.blockers }, STATUS[result.code]);
    return fail(result.code, STATUS[result.code]);
  }
  if (isOpenSelfTest(result.status)) {
    after(() => runSelfTest(result.testId, { budgetMs: RUN_BUDGET_MS, stopMs: RUN_STOP_MS }).catch((error: unknown) => console.error(`self-test ${result.testId} not run: ${error instanceof Error ? error.name : 'unknown'}`)));
  }
  return json({ selfTest: { id: result.testId, status: result.status, started: result.started } }, result.started ? 201 : 200);
}
