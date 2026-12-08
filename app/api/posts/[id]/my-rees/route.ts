import type { NextRequest } from 'next/server';
import { body, fail, json } from '@/lib/http/respond';
import { rateLimited } from '@/lib/http/rate-limit';
import { apiUser } from '@/lib/http/session';
import { offerOptions } from '@/lib/services/post-help';
import { offerReeAnswer } from '@/lib/services/posts';

type Context = { params: Promise<{ id: string }> };

/**
 * "我的 Ree 能答". GET: the caller's public Rees, each with whether it may
 * offer to answer this post → `{rees}`; 409 `own` (their own post) or
 * `answered` (a Ree's answer can be read); 404 when no such post waits.
 */
export async function GET(request: NextRequest, { params }: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('postAction', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  const result = await offerOptions(user.id, (await params).id);
  if (result.ok) return json({ rees: result.rees });
  return result.error === 'not_found' ? fail('not_found', 404) : fail(result.error, 409);
}

/**
 * POST `{reeId}`: that Ree of the caller's offers to answer the post; the
 * offer waits for the post's author to agree → 201 `{state: 'sent'}`,
 * whatever the author's side. 409 `own`, `already`, `answered` or `full`;
 * 422 `unavailable`; 404 otherwise.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('postAction', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  const input = await body(request);
  const result = await offerReeAnswer(user.id, (await params).id, String(input.reeId ?? ''));
  if (result.ok) return json({ state: 'sent' }, 201);
  if (result.error === 'unavailable') return fail('unavailable', 422);
  if (result.error === 'not_found') return fail('not_found', 404);
  return fail(result.error, 409);
}
