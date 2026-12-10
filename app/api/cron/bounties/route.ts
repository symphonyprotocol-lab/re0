import type { NextRequest } from 'next/server';
import { fail, json } from '@/lib/http/respond';
import { timingSafeEqual } from '@/lib/infra/crypto/tokens';
import { processBountyRuns } from '@/lib/services/bounty-runs';

export const maxDuration = 300;

/** Starting new work stops after this, so the work started finishes inside `maxDuration`. */
const BUDGET_MS = 200_000;
/** Runs taken forward at once. */
const CONCURRENCY = 4;

/**
 * Vercel Cron (vercel.json, every minute; the server's cron container calls
 * the same table): bounties past their deadline end, queued runs that can no
 * longer run are refunded, runs stuck past six hours become errors, passes
 * held for a private Ree open for review or lapse, cooldown notices go out
 * (§10.2), and then blind tests are
 * answered and graded a step at a time (docs/design/bounties.md §3.3).
 * Same `CRON_SECRET` gate as the other jobs; every step is idempotent.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const presented = request.headers.get('authorization') ?? '';
  if (!secret || !timingSafeEqual(presented, `Bearer ${secret}`)) return fail('unauthorized', 401);
  try {
    return json(await processBountyRuns({ budgetMs: BUDGET_MS, concurrency: CONCURRENCY }));
  } catch (error) {
    console.error(`bounty runs failed: ${error instanceof Error ? error.name : 'unknown'}`);
    return fail('failed', 500);
  }
}
