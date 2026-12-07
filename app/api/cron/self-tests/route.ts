import type { NextRequest } from 'next/server';
import { fail, json } from '@/lib/http/respond';
import { timingSafeEqual } from '@/lib/infra/crypto/tokens';
import { processSelfTests } from '@/lib/services/self-test';

export const maxDuration = 300;

/** No step starts after this. */
const BUDGET_MS = 200_000;
/** A model call still going then is cut off and its run paused, so the tick ends inside `maxDuration`. */
const STOP_MS = 285_000;
/** Runs taken forward at once. */
const CONCURRENCY = 4;

/**
 * Vercel Cron (vercel.json, every minute; the server's cron container calls
 * the same table): self-tests open past 30 minutes become errors and are
 * refunded, runs whose Ree went away are cancelled and refunded, and then
 * runs that stopped are taken forward a step at a time
 * (docs/design/self-test.md §6.2). Same `CRON_SECRET` gate as the other
 * jobs; every step is idempotent.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const presented = request.headers.get('authorization') ?? '';
  if (!secret || !timingSafeEqual(presented, `Bearer ${secret}`)) return fail('unauthorized', 401);
  try {
    return json(await processSelfTests({ budgetMs: BUDGET_MS, stopMs: STOP_MS, concurrency: CONCURRENCY }));
  } catch (error) {
    console.error(`self-tests failed: ${error instanceof Error ? error.name : 'unknown'}`);
    return fail('failed', 500);
  }
}
