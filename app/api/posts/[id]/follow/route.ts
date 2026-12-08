import type { NextRequest } from 'next/server';
import { body, fail, json } from '@/lib/http/respond';
import { rateLimited } from '@/lib/http/rate-limit';
import { apiUser } from '@/lib/http/session';
import { setPostFollowed } from '@/lib/services/post-follows';

type Context = { params: Promise<{ id: string }> };

/**
 * `{on}`: "有答案时通知我" on a public post no Ree has answered yet, or
 * (`on: false`) not any more → `{following}`. 409 `own` (the author is told
 * already) or `answered` (a Ree has answered it); 404 otherwise.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('postAction', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  const on = (await body(request)).on !== false;
  const result = await setPostFollowed(user.id, (await params).id, on);
  if (result.ok) return json({ following: result.following });
  return result.error === 'not_found' ? fail('not_found', 404) : fail(result.error, 409);
}
