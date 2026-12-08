import { after, type NextRequest } from 'next/server';
import { body, fail, json } from '@/lib/http/respond';
import { rateLimited } from '@/lib/http/rate-limit';
import { apiUser } from '@/lib/http/session';
import { offerOptions } from '@/lib/services/post-help';
import { answerPaid, offerReeAnswer } from '@/lib/services/posts';

export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

/**
 * "我的 Ree 能答". GET: the caller's public Rees, each with whether it may
 * answer this post → `{rees}`; 404 once the post no longer waits for a Ree.
 */
export async function GET(request: NextRequest, { params }: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const rees = await offerOptions(user.id, (await params).id);
  return rees ? json({ rees }) : fail('not_found', 404);
}

/**
 * POST `{reeId}`: that Ree of the caller's answers the post, the post's
 * author paying as for any answer to it → `{id, state}`. `answering`: a free
 * Ree, the author's base fee held, writing after the response; `awaiting`: a
 * paid Ree (or a balance short of the base fee), waiting for the author to
 * agree. 409 `already`, `answered` or `full`; 422 `unavailable`; 404
 * otherwise.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('postAction', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  const input = await body(request);
  const result = await offerReeAnswer(user.id, (await params).id, String(input.reeId ?? ''));
  if (result.ok) {
    if (result.state === 'answering') after(() => answerPaid(result.id).catch((error: unknown) => console.error(`offered answer ${result.id} not written: ${error instanceof Error ? error.message : 'unknown'}`)));
    return json({ id: result.id, state: result.state }, 201);
  }
  if (result.error === 'unavailable') return fail('unavailable', 422);
  if (result.error === 'not_found') return fail('not_found', 404);
  return fail(result.error, 409);
}
