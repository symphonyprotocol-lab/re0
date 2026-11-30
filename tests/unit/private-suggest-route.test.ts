/** `POST /api/posts/private/suggest`: for signed-in users on this site, under the browse limit, the question cut to its longest. `GET ?q=` is the same, for pages opened before. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { POST_QUESTION_MAX } from '@/lib/domain/post';

const state = vi.hoisted(() => ({ session: null as string | null, limited: false, limits: [] as unknown[][], asked: [] as unknown[][] }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (state.session ? { value: state.session } : undefined) }), headers: async () => new Headers() }));
/* Only who a session is: the sign-in and origin rules are the real ones (lib/http/session.ts). */
vi.mock('@/lib/services/auth', () => ({ resolveSession: async (token: string | undefined) => (token ? { id: token } : null) }));
vi.mock('@/lib/http/rate-limit', () => ({
  rateLimited: async (...args: unknown[]) => {
    state.limits.push(args);
    return state.limited ? NextResponse.json({ error: 'rate_limited' }, { status: 429 }) : null;
  },
}));
vi.mock('@/lib/services/private-posts', () => ({
  suggestPrivateRees: async (...args: unknown[]) => {
    state.asked.push(args);
    return [{ reeId: 'ree-1' }];
  },
}));
const { GET, POST } = await import('@/app/api/posts/private/suggest/route');
const URL_ = 'http://localhost:3000/api/posts/private/suggest';
const post = (body: string, headers: Record<string, string> = { origin: 'http://localhost:3000' }) => POST(new NextRequest(URL_, { method: 'POST', body, headers }));

beforeEach(() => Object.assign(state, { session: 'user-1', limited: false, limits: [], asked: [] }));

describe('POST /api/posts/private/suggest', () => {
  it('answers a signed-in user’s question, taken from the body', async () => {
    const response = await post(JSON.stringify({ q: '年假几天？' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [{ reeId: 'ree-1' }] });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(state.asked).toEqual([['user-1', '年假几天？']]);
    expect(state.limits).toEqual([['browse', { userId: 'user-1', headers: expect.anything() }]]);
  });

  it('refuses a visitor, another site and a request that does not say where it is from, before anything else', async () => {
    for (const [headers, status] of [[{ origin: 'https://elsewhere.test' }, 403], [{}, 403]] as const) expect((await post('{"q":"x"}', headers)).status).toBe(status);
    state.session = null;
    expect((await post('{"q":"x"}')).status).toBe(401);
    expect([state.limits, state.asked]).toEqual([[], []]);
  });

  it('asks nothing past the limit', async () => {
    state.limited = true;
    expect((await post('{"q":"x"}')).status).toBe(429);
    expect(state.asked).toEqual([]);
  });

  it('cuts the question to its longest, and takes anything that is not one as empty', async () => {
    await post(JSON.stringify({ q: 'x'.repeat(POST_QUESTION_MAX + 100) }));
    for (const body of ['{"q":7}', '{}', 'null', 'not json', '']) expect((await post(body)).status, body).toBe(200);
    expect(state.asked.map(([, q]) => q)).toEqual(['x'.repeat(POST_QUESTION_MAX), '', '', '', '', '']);
  });

  it('GET still works, the same way', async () => {
    const get = (query: string) => GET(new NextRequest(`${URL_}?${query}`));
    expect((await get(`q=${'y'.repeat(POST_QUESTION_MAX + 1)}`)).status).toBe(200);
    expect(state.asked).toEqual([['user-1', 'y'.repeat(POST_QUESTION_MAX)]]);
    state.limited = true;
    expect((await get('q=x')).status).toBe(429);
    state.session = null;
    expect((await get('q=x')).status).toBe(401);
  });
});
