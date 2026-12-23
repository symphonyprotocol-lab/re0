import type { NextRequest } from 'next/server';
import { fail, json } from '@/lib/http/respond';
import { timingSafeEqual } from '@/lib/infra/crypto/tokens';
import { runIndexNowBackfill } from '@/lib/services/indexnow-backfill';

export const maxDuration = 800;

/**
 * IndexNow for the pages that were there before it
 * (lib/services/indexnow-backfill.ts): run by hand, once, from the server
 * (deploy/docker/indexnow-backfill.mjs; docs/self-hosting.md). Not a
 * scheduled job, so not under /api/cron, but behind the same `CRON_SECRET`
 * gate and with the same answer to anyone without it.
 *
 * `GET` only ever counts. Sending is `POST` with `?send=1`, so nothing
 * that merely fetches an address -- a prefetch, a retry, a stray request
 * -- can send; a `POST` without it counts too.
 */
function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && timingSafeEqual(request.headers.get('authorization') ?? '', `Bearer ${secret}`);
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return fail('unauthorized', 401);
  return json(await runIndexNowBackfill());
}

/* One send at a time in this process: a second would only submit everything twice. */
let sending = false;

export async function POST(request: NextRequest) {
  if (!authorized(request)) return fail('unauthorized', 401);
  if (request.nextUrl.searchParams.get('send') !== '1') return json(await runIndexNowBackfill());
  if (sending) return fail('already_running', 409);
  sending = true;
  try {
    const report = await runIndexNowBackfill({ send: true });
    return json(report, report.ok ? 200 : report.requests.length ? 502 : 409);
  } finally {
    sending = false;
  }
}
