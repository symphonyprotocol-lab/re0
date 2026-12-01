import { fail } from '@/lib/http/respond';
import { apiUser } from '@/lib/http/session';
import { db } from '@/lib/infra/db';
import { ownedRee } from '@/lib/services/rees';
import { VideoError } from '@/lib/services/video';

/** The video routes' refusals as `{ error }` responses; anything else is rethrown. */
export function videoFailure(error: unknown) {
  if (error instanceof VideoError) return fail(error.code, error.status);
  throw error;
}

/**
 * Every video route but the cancel: the same sign-in and ownership checks as
 * before, then 410 `video_retired`. Reads nothing else from the request and
 * changes nothing.
 */
export async function videoRetired(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  if (!(await ownedRee(db(), user.id, (await context.params).id))) return fail('not_found', 404);
  return fail('video_retired', 410);
}
