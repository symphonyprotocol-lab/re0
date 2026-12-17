/**
 * 发送 asks at once (components/ask/flow.ts): on 首页 in the way the box is
 * set -- in public by default, privately to the Rees and prices on screen --
 * and on Explore's Rees tab in public. With no Ree for the text it searches
 * and charges nothing; a visitor searches or signs in as before. One press
 * is one ask: a second press while it is on its way, or after it was made,
 * sends nothing more, and a send whose answer was lost goes again with the
 * same token, so the server opens the post it made. Nothing about a send is
 * ever in an address. The server's side, through the routes, is
 * tests/integration/send-now.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { messages } from '@/i18n';
import { afterRefusal, exploreSend, homeSend, lookUpMatches, matchedFrom, privateReesRequest, quickAskForm, quickAsker, sendRequest, type Matched } from '@/components/ask/flow';
import { publicPostBody, publishedPostHref } from '@/components/ask/rules';
import type { AskDraft } from '@/components/ask/drafts';
import type { HomeMatches } from '@/lib/domain/home';
import type { PrivateReeOption } from '@/lib/domain/post';

const t = messages('en');
const ree = (n: number, price = 20): PrivateReeOption => ({ reeId: `ree-${n}`, reeSlug: `s-${n}`, reeName: `Ree ${n}`, reeAvatar: null, reeColor: 'default', price, paid: price > 20, similarity: null });
const found = (total: number): Matched => ({ total, ids: Array.from({ length: Math.min(total, 3) }, (_, i) => `ree-${i + 1}`) });
const draft = (text: string, visibility: 'public' | 'private' = 'public'): AskDraft => ({ text, visibility });
const home = (over: { draft: AskDraft; owner?: string | null; matched?: Matched; rees?: PrivateReeOption[] | null }) => homeSend({ owner: 'me', pathname: '/en', params: '', ...over });
const askPublic = (question: string) => ({ to: 'ask', form: quickAskForm('public', question) });

describe('首页’s 发送, signed in', () => {
  it('asks in public at once when a Ree can answer: the default the box shows', () => {
    expect(home({ draft: draft('  Why is my pod stuck in Pending?  '), matched: found(3) })).toEqual(askPublic('Why is my pod stuck in Pending?'));
    expect(quickAskForm('public', ' q ')).toEqual({ visibility: 'public', question: 'q', detail: '', anonymous: false, mention: null, quote: null, rees: [], images: [] });
  });

  it('looks for the Rees first when pressed before the preview has', () => {
    expect(home({ draft: draft('tides') })).toEqual({ to: 'look' });
    expect(home({ draft: draft('tides'), matched: 'unknown' })).toEqual({ to: 'look' });
  });

  it('searches, and so charges nothing, when no Ree can answer or the preview could not look', () => {
    expect(home({ draft: draft('tides'), matched: found(0) })).toEqual({ to: 'search', href: '/explore?q=tides' });
    expect(home({ draft: draft('tides'), matched: 'failed' })).toEqual({ to: 'search', href: '/explore?q=tides' });
  });

  it('asks a private draft’s Rees at the prices on screen', () => {
    const shown = [ree(1), ree(2, 50)];
    const plan = home({ draft: draft(' a thought ', 'private'), matched: found(2), rees: shown });
    expect(plan).toEqual({ to: 'ask', form: quickAskForm('private', 'a thought', shown) });
    const body = JSON.parse(sendRequest((plan as { form: Parameters<typeof sendRequest>[0] }).form, 'token').init.body) as Record<string, unknown>;
    expect(sendRequest((plan as { form: Parameters<typeof sendRequest>[0] }).form, 'token').url).toBe('/api/posts/private');
    expect(body).toEqual({ question: 'a thought', detail: '', reeIds: ['ree-1', 'ree-2'], fees: { 'ree-1': 20, 'ree-2': 50 }, aiOnly: false, clientToken: 'token', images: [] });
  });

  it('opens the private window, sending nothing, until the Rees and their prices are on screen', () => {
    const window = { to: 'window', href: '/en?compose=private' };
    expect(home({ draft: draft('a thought', 'private') })).toEqual(window);
    expect(home({ draft: draft('a thought', 'private'), matched: found(2) })).toEqual(window);
    expect(home({ draft: draft('a thought', 'private'), matched: found(2), rees: [] })).toEqual(window);
    expect(home({ draft: draft('a thought', 'private'), matched: found(0), rees: [ree(1)] })).toEqual(window);
    expect(home({ draft: draft('a thought', 'private'), matched: 'failed', rees: [ree(1)] })).toEqual(window);
  });

  it('does nothing with an empty box', () => {
    expect(home({ draft: draft('  \n'), matched: found(3) })).toBeNull();
  });
});

describe('首页’s 发送, for a visitor', () => {
  it('searches a public draft and signs in for a private one, whatever was found: nothing is asked', () => {
    for (const matched of [found(3), found(0), 'failed', 'unknown'] as Matched[]) {
      expect(home({ draft: draft('tides'), owner: null, matched })).toEqual({ to: 'search', href: '/explore?q=tides' });
      expect(home({ draft: draft('tides', 'private'), owner: null, matched, rees: [ree(1)] })).toEqual({ to: 'login', href: '/login?returnTo=%2F' });
    }
  });
});

describe('Explore’s 发送 on the Rees tab', () => {
  const shown = (q: string, n: number) => ({ q, found: n });

  it('asks the search on screen in public, the same as 公开问 sends it', () => {
    const plan = exploreSend({ q: 'why pending ', signedIn: true, shown: shown('why pending', 3) });
    expect(plan).toEqual(askPublic('why pending'));
    const request = sendRequest(quickAskForm('public', 'why pending'), 'token');
    expect(request.url).toBe('/api/posts');
    expect(JSON.parse(request.init.body)).toEqual(publicPostBody({ question: 'why pending', detail: '', anonymous: false, mention: null, quote: null, clientToken: 'token', images: [] }));
  });

  it('searches, charging nothing, when the search on screen found none', () => {
    expect(exploreSend({ q: 'why pending', signedIn: true, shown: shown('why pending', 0) })).toEqual({ to: 'search', href: '/explore?q=why+pending' });
  });

  it('looks other text up first, then asks or searches', () => {
    for (const on of [null, shown('something else', 4)]) {
      expect(exploreSend({ q: 'why pending', signedIn: true, shown: on })).toEqual({ to: 'look' });
      expect(exploreSend({ q: 'why pending', signedIn: true, shown: on, matched: found(2) })).toEqual(askPublic('why pending'));
      expect(exploreSend({ q: 'why pending', signedIn: true, shown: on, matched: found(0) })).toEqual({ to: 'search', href: '/explore?q=why+pending' });
      expect(exploreSend({ q: 'why pending', signedIn: true, shown: on, matched: 'failed' })).toEqual({ to: 'search', href: '/explore?q=why+pending' });
    }
  });

  it('searches for a visitor, and does nothing with an empty box', () => {
    expect(exploreSend({ q: 'why pending', signedIn: false, shown: shown('why pending', 3), matched: found(3) })).toEqual({ to: 'search', href: '/explore?q=why+pending' });
    expect(exploreSend({ q: ' ', signedIn: true, shown: null })).toBeNull();
  });
});

describe('one press, one ask', () => {
  /** The server as the box sees it: each request answered in turn, the last answer repeated; every request kept. */
  function server(...answers: (() => Response | Promise<Response>)[]) {
    const requests: { url: string; body: Record<string, unknown> }[] = [];
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      requests.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return answers[Math.min(requests.length, answers.length) - 1]!();
    });
    let minted = 0;
    return { requests, ask: quickAsker({ fetch, mint: () => `token-${(minted += 1)}` }) };
  }
  const made = (id = 'post-1') => () => Response.json({ id }, { status: 201 });
  const refused = (status: number, body: Record<string, unknown>) => () => Response.json(body, { status });
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));

  it('sends a double press once, and both hear of the same post', async () => {
    const { requests, ask } = server(made());
    const [first, second] = await Promise.all([ask(quickAskForm('public', 'q')), ask(quickAskForm('public', 'q'))]);
    expect(first).toEqual({ ok: true, id: 'post-1' });
    expect(second).toBe(first);
    expect(requests).toHaveLength(1);
  });

  it('sends nothing more once asked: the page is leaving for the post', async () => {
    const { requests, ask } = server(made());
    await ask(quickAskForm('public', 'q'));
    expect(await ask(quickAskForm('public', 'q'))).toEqual({ ok: true, id: 'post-1' });
    expect(await ask(quickAskForm('public', 'other words'))).toEqual({ ok: true, id: 'post-1' });
    expect(requests).toHaveLength(1);
  });

  it('sends again with the same token after the answer was lost, so the server opens the post it made', async () => {
    const { requests, ask } = server(lost, () => Response.json({ id: 'post-1', duplicate: true }));
    expect(await ask(quickAskForm('public', 'q'))).toEqual({ ok: false, refusal: null });
    expect(await ask(quickAskForm('public', 'q'))).toEqual({ ok: true, id: 'post-1' });
    expect(requests.map((request) => request.body.clientToken)).toEqual(['token-1', 'token-1']);
  });

  it('can be pressed again after a refusal, and says why', async () => {
    const { requests, ask } = server(refused(402, { error: 'insufficient_credits', balance: 5, needed: 20 }), refused(429, { error: 'daily_limit' }), made());
    const low = await ask(quickAskForm('public', 'q'));
    expect(low).toEqual({ ok: false, refusal: { error: 'insufficient_credits', balance: 5, needed: 20 } });
    expect(afterRefusal(t, 'en', [], (low as { refusal: object }).refusal).problem).toMatchObject({ tone: 'err', topUp: true });
    const limit = await ask(quickAskForm('public', 'q'));
    expect(afterRefusal(t, 'en', [], (limit as { refusal: object }).refusal).problem).toEqual({ text: t.posts.composer.dailyLimit, tone: 'err', topUp: false });
    expect(await ask(quickAskForm('public', 'q'))).toEqual({ ok: true, id: 'post-1' });
    expect(requests).toHaveLength(3);
  });

  it('takes a new token for other words', async () => {
    const { requests, ask } = server(lost);
    await ask(quickAskForm('public', 'q'));
    await ask(quickAskForm('public', 'other words'));
    expect(requests.map((request) => request.body.clientToken)).toEqual(['token-1', 'token-2']);
  });

  it('agrees to a raised price only with the next press, at the price now shown', async () => {
    const shown = [ree(1), ree(2, 50)];
    const { requests, ask } = server(refused(409, { error: 'price_changed', prices: [{ reeId: 'ree-2', price: 70 }] }), made());
    const refusal = await ask(quickAskForm('private', 'q', shown));
    const after = afterRefusal(t, 'en', shown, (refusal as { refusal: object }).refusal);
    expect(after.problem).toEqual({ text: t.posts.composer.priceChanged, tone: 'warn', topUp: false });
    expect(await ask(quickAskForm('private', 'q', after.rees))).toEqual({ ok: true, id: 'post-1' });
    expect(requests.map((request) => request.body.fees)).toEqual([{ 'ree-1': 20, 'ree-2': 50 }, { 'ree-1': 20, 'ree-2': 70 }]);
    /* Agreeing to a new price is the same question: the same token. */
    expect(requests.map((request) => request.body.clientToken)).toEqual(['token-1', 'token-1']);
  });

  it('is not stuck when the request cannot even start', async () => {
    let calls = 0;
    const ask = quickAsker({
      fetch: () => {
        calls += 1;
        if (calls === 1) throw new TypeError('blocked');
        return Promise.resolve(Response.json({ id: 'post-1' }, { status: 201 }));
      },
      mint: () => 'token',
    });
    expect(await ask(quickAskForm('public', 'q'))).toEqual({ ok: false, refusal: null });
    expect(await ask(quickAskForm('public', 'q'))).toEqual({ ok: true, id: 'post-1' });
  });

  it('opens the post at its own address: nothing there sends again on a reload, Back or a shared link', () => {
    expect(publishedPostHref('en', 'post-1')).toBe('/en/p/post-1');
    expect(publishedPostHref('zh', 'post-1')).toBe('/zh/p/post-1');
    /* The only addresses 发送 opens besides: the search (the text, nothing else) and the window (nothing of the text). */
    const plans = [home({ draft: draft('tides'), matched: found(0) }), home({ draft: draft('tides', 'private') }), exploreSend({ q: 'tides', signedIn: true, shown: null, matched: 'failed' })];
    expect(plans.map((plan) => (plan && 'href' in plan ? plan.href : null))).toEqual(['/explore?q=tides', '/en?compose=private', '/explore?q=tides']);
  });
});

describe('what 发送 knows of the Rees', () => {
  const matches: HomeMatches = { total: 7, items: [1, 2, 3].map((n) => ({ id: `ree-${n}`, slug: `s-${n}`, name: `Ree ${n}`, avatar: null, color: 'default', ownerName: 'o', official: true, mine: false, answers: 0, positiveRate: null })) };
  const fetchOnce = (response: () => Promise<Response>) => vi.fn(response);

  it('reads the preview, and what it could not do', async () => {
    expect(await lookUpMatches('q', { fetch: fetchOnce(async () => Response.json(matches)) })).toEqual({ state: 'found', matches });
    expect(await lookUpMatches('q', { fetch: fetchOnce(async () => Response.json({ error: 'preview_limited' }, { status: 429 })) })).toEqual({ state: 'paused' });
    expect(await lookUpMatches('q', { fetch: fetchOnce(async () => Response.json({ error: 'rate_limited' }, { status: 429 })) })).toEqual({ state: 'limited' });
    expect(await lookUpMatches('q', { fetch: fetchOnce(async () => new Response('oops', { status: 500 })) })).toEqual({ state: 'failed' });
    expect(await lookUpMatches('q', { fetch: fetchOnce(() => Promise.reject(new TypeError('offline'))) })).toEqual({ state: 'failed' });
  });

  it('lets an aborted look-up go, rather than call it failed', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(lookUpMatches('q', { signal: controller.signal, fetch: () => Promise.reject(new DOMException('aborted', 'AbortError')) })).rejects.toThrow();
  });

  it('turns it into what 发送 needs, and asks the first three privately, as 一起问 does', () => {
    expect(matchedFrom(null)).toBe('unknown');
    expect(matchedFrom({ state: 'found', matches })).toEqual({ total: 7, ids: ['ree-1', 'ree-2', 'ree-3'] });
    for (const state of ['paused', 'limited', 'failed'] as const) expect(matchedFrom({ state })).toBe('failed');
    expect(privateReesRequest(['a', 'b', 'c', 'd'])).toBe('/api/posts/private/rees?ids=a%2Cb%2Cc');
  });
});
