import type { NextRequest } from 'next/server';
import { fail, json } from '@/lib/http/respond';
import { rateLimited } from '@/lib/http/rate-limit';
import { apiUser } from '@/lib/http/session';
import { selfTestStatus } from '@/lib/services/self-test';

/** One of the caller's self-tests as the publish dialog polls it (docs/design/self-test.md §10): status, each question's progress and result, and whether it still holds. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string; testId: string }> }) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('browse', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  const { id, testId } = await context.params;
  const view = await selfTestStatus(user.id, id, testId);
  if (!view) return fail('not_found', 404);
  return json({ selfTest: view });
}
