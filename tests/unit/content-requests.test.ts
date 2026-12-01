/**
 * What the shared buttons send (components/content/requests.ts), and what
 * each shows for every way it can end. The buttons call these, through the
 * same `oneAtATime`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { oneAtATime } from '@/components/content/one-at-a-time';
import { favoriteRee, generateAiAnswer, reportAiAnswer, savePost, turnedVote, voteAiAnswer, votePost } from '@/components/content/requests';
import type { AiAnswerView } from '@/lib/domain/post';

const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
beforeEach(() => {
  fetched.mockReset();
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => vi.unstubAllGlobals());

const answers = (status: number, body: unknown = {}) => fetched.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
/** Everything that was sent: the method, the address and the body. */
const sent = () =>
  fetched.mock.calls.map(([url, init]) => {
    expect(new Headers(init.headers).get('content-type')).toBe(init.body === undefined ? null : 'application/json');
    return [init.method, url, init.body === undefined ? undefined : JSON.parse(init.body as string)];
  });
/** Each way a request can fail without saying why. */
const FAILURES: [string, () => unknown][] = [
  ['500', () => answers(500)],
  ['401, the session ended', () => answers(401, { error: 'unauthorized' })],
  ['429', () => answers(429)],
  ['no network', () => fetched.mockRejectedValue(new TypeError('Failed to fetch'))],
];

const post = { id: 'p1', helpful: 7, voted: false, saved: false };
const ai: AiAnswerView = { id: 'ai1', state: 'answered', text: 'x', truncated: false, vote: null, cost: 20, retry: false, folded: false, mine: true, review: 'passed', private: false };

describe('有帮助 on a post', () => {
  it('shows at once, sends the other way round, and takes the server’s number', async () => {
    expect(turnedVote(post)).toEqual({ helpful: 8, voted: true });
    expect(turnedVote({ helpful: 7, voted: true })).toEqual({ helpful: 6, voted: false });
    expect(turnedVote({ helpful: 0, voted: true })).toEqual({ helpful: 0, voted: false });
    answers(200, { helpful: 12, voted: true, taskReward: 100 });
    expect(await votePost(post)).toEqual({ ok: true, vote: { helpful: 12, voted: true }, rewarded: true });
    answers(200, { helpful: 11, voted: false });
    expect(await votePost({ ...post, voted: true })).toEqual({ ok: true, vote: { helpful: 11, voted: false }, rewarded: false });
    expect(sent()).toEqual([['POST', '/api/posts/p1/helpful', { on: true }], ['POST', '/api/posts/p1/helpful', { on: false }]]);
  });

  it.each([...FAILURES, ['an answer that is not JSON', () => fetched.mockImplementation(async () => new Response('<html>', { status: 200 }))]] as typeof FAILURES)('goes back on %s', async (_, fail) => {
    fail();
    for (const before of [post, { ...post, voted: true }]) expect(await votePost(before)).toEqual({ ok: false, vote: { helpful: 7, voted: before.voted }, rewarded: false });
  });
});

describe('收藏 on a post', () => {
  it('sends the other way round', async () => {
    answers(200);
    expect(await savePost(post)).toEqual({ ok: true, saved: true });
    expect(await savePost({ ...post, saved: true })).toEqual({ ok: true, saved: false });
    expect(sent()).toEqual([['POST', '/api/posts/p1/save', { on: true }], ['POST', '/api/posts/p1/save', { on: false }]]);
  });

  it.each(FAILURES)('stays as it was on %s', async (_, fail) => {
    fail();
    for (const saved of [true, false]) expect(await savePost({ ...post, saved })).toEqual({ ok: false, saved });
  });
});

describe('收藏 on a Ree', () => {
  it('saves with PUT and unsaves with DELETE, with no body', async () => {
    answers(200);
    expect([await favoriteRee('r1', true), await favoriteRee('r1', false)]).toEqual(['done', 'done']);
    expect(sent()).toEqual([['PUT', '/api/rees/r1/favorite', undefined], ['DELETE', '/api/rees/r1/favorite', undefined]]);
  });

  it('signs in again after the session ended, and changes nothing on any other failure', async () => {
    const result = async (arrange: () => unknown) => {
      arrange();
      return favoriteRee('r1', true);
    };
    expect(await result(() => answers(401))).toBe('signIn');
    expect(await result(() => answers(404))).toBe('unavailable');
    expect(await result(() => answers(500))).toBe('failed');
    expect(await result(() => fetched.mockRejectedValue(new TypeError('Failed to fetch')))).toBe('failed');
  });
});

describe('an AI answer', () => {
  it('votes, changes the vote, and takes it back', async () => {
    answers(200, { vote: 'helpful' });
    expect(await voteAiAnswer(ai, 'helpful')).toEqual({ ok: true, ai: { ...ai, vote: 'helpful' } });
    answers(200, { vote: 'unhelpful' });
    expect(await voteAiAnswer({ ...ai, vote: 'helpful' }, 'unhelpful')).toEqual({ ok: true, ai: { ...ai, vote: 'unhelpful' } });
    answers(200, {});
    expect(await voteAiAnswer({ ...ai, vote: 'unhelpful' }, 'unhelpful')).toEqual({ ok: true, ai });
    expect(sent()).toEqual(['helpful', 'unhelpful', null].map((vote) => ['POST', '/api/posts/ai-answers/ai1/vote', { vote }]));
  });

  it.each(FAILURES)('keeps the vote it had on %s', async (_, fail) => {
    fail();
    const voted = { ...ai, vote: 'helpful' as const };
    expect(await voteAiAnswer(voted, 'unhelpful')).toEqual({ ok: false, ai: voted });
  });

  it('is reported with no body', async () => {
    answers(200);
    expect(await reportAiAnswer('ai1')).toBe(true);
    expect(sent()).toEqual([['POST', '/api/posts/ai-answers/ai1/report', undefined]]);
  });

  it.each(FAILURES)('says a report was not sent on %s', async (_, fail) => {
    fail();
    expect(await reportAiAnswer('ai1')).toBe(false);
  });

  it('is written for the first round or a follow-up', async () => {
    answers(200);
    expect([await generateAiAnswer('p1', null), await generateAiAnswer('p1', 'f1')]).toEqual([{ state: 'started' }, { state: 'started' }]);
    expect(sent()).toEqual([['POST', '/api/posts/p1/ai-answer', { followupId: null }], ['POST', '/api/posts/p1/ai-answer', { followupId: 'f1' }]]);
  });

  it('says what it would have cost, or that it is out of date, and otherwise only that it failed', async () => {
    answers(402, { error: 'insufficient_credits', needed: 20, balance: 5 });
    expect(await generateAiAnswer('p1', null)).toEqual({ state: 'insufficient', needed: 20, balance: 5 });
    fetched.mockImplementation(async () => new Response('', { status: 402 }));
    expect(await generateAiAnswer('p1', null)).toEqual({ state: 'insufficient', needed: 0, balance: 0 });
    for (const error of ['already', 'answered']) {
      answers(409, { error });
      expect(await generateAiAnswer('p1', null)).toEqual({ state: 'outdated' });
    }
    for (const [, fail] of FAILURES) {
      fail();
      expect(await generateAiAnswer('p1', null)).toEqual({ state: 'failed' });
    }
  });
});

describe('a fast double press', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['有帮助', () => votePost(post)],
    ['收藏 on a post', () => savePost(post)],
    ['收藏 on a Ree', () => favoriteRee('r1', true)],
    ['an AI vote', () => voteAiAnswer(ai, 'helpful')],
    ['a report', () => reportAiAnswer('ai1')],
    ['生成 AI 回答', () => generateAiAnswer('p1', null)],
  ])('sends one request: %s, whether it works or not', async (_, action) => {
    const run = oneAtATime();
    for (const status of [200, 500]) {
      let finish: (response: Response) => void = () => {};
      fetched.mockReset();
      fetched.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
      const first = run(action);
      expect(await Promise.all([run(action), run(action)])).toEqual([false, false]);
      expect(fetched).toHaveBeenCalledTimes(1);
      finish(new Response('{}', { status }));
      expect(await first).toBe(true);
    }
    /* Then it can be pressed again. */
    answers(200);
    expect(await run(action)).toBe(true);
    expect(fetched).toHaveBeenCalledTimes(2);
  });
});
