import type { NextRequest } from 'next/server';
import { isUuid } from '@/lib/domain/list';
import { fail, json } from '@/lib/http/respond';
import { apiUser } from '@/lib/http/session';
import { runProgress } from '@/lib/services/bounties';

type Context = { params: Promise<{ id: string }> };

/**
 * The caller's own run (docs/design/bounties.md §8.1): its status, how many
 * questions are done, and its score and passed count once graded. Never a
 * question or an answer. The entry card polls it while the run goes.
 */
export async function GET(request: NextRequest, context: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const { id } = await context.params;
  if (!isUuid(id)) return fail('not_found', 404);
  const run = await runProgress(user.id, id);
  return run ? json(run) : fail('not_found', 404);
}
