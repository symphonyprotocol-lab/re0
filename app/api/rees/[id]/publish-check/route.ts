import type { NextRequest } from 'next/server';
import { fail, json } from '@/lib/http/respond';
import { rateLimited } from '@/lib/http/rate-limit';
import { apiUser } from '@/lib/http/session';
import { db } from '@/lib/infra/db';
import { publishCheck } from '@/lib/services/publish-check';

/** The publish check of one of the caller's Rees (docs/design/self-test.md §2): its sources by policy, readiness, blockers and latest self-test. Free, and limited like browsing: it reads every source. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('browse', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  const check = await publishCheck(db(), user.id, (await context.params).id);
  if (!check) return fail('not_found', 404);
  return json(check);
}
