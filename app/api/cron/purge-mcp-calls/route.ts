import type { NextRequest } from 'next/server';
import { fail, json } from '@/lib/http/respond';
import { timingSafeEqual } from '@/lib/infra/crypto/tokens';
import { purgeCalls } from '@/lib/services/mcp-calls';

export const maxDuration = 300;

/**
 * Vercel Cron (vercel.json, daily): MCP call records, and the daily counts
 * of unknown keys, are deleted after `MCP_CALL_DAYS`. Same `CRON_SECRET`
 * gate as the other jobs. Idempotent: what one run leaves, the next takes.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const presented = request.headers.get('authorization') ?? '';
  if (!secret || !timingSafeEqual(presented, `Bearer ${secret}`)) return fail('unauthorized', 401);
  return json(await purgeCalls(new Date(), { deadline: Date.now() + 270_000 }));
}
