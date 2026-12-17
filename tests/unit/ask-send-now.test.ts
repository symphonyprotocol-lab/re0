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
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messages } from '@/i18n';
import { I18nProvider } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { afterRefusal, exploreSend, homeSend, lookUpMatches, matchedFrom, privateReesRequest, quickAskForm, quickAsker, sendRequest, type AskForm, type Matched, type QuickReply, type SendPlan } from '@/components/ask/flow';
import { publicPostBody, publishedPostHref, type AskRefusal } from '@/components/ask/rules';
import { HOME_DRAFT, keepAskDraft, readAskDraft, type AskDraft } from '@/components/ask/drafts';
import { leaveForPost, requotes, sendName, sendNow, type SendNowParts } from '@/components/ask/send-now';
import { ExploreBox } from '@/components/explore/explore-box';
import { POST_QUESTION_MAX } from '@/lib/domain/post';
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

  it('asks only the Rees that can be asked, and says so by name: three matched, two quoted, two asked', () => {
    const quoted = [ree(1), ree(3, 50)];
    const plan = home({ draft: draft('a thought', 'private'), matched: found(3), rees: quoted }) as { form: AskForm };
    expect(plan.form.rees.map((entry) => entry.reeId)).toEqual(['ree-1', 'ree-3']);
    const names = plan.form.rees.map((entry) => entry.reeName).join(t.home.namesJoin);
    expect(fill(t.home.private.ask[0]!, { names, credits: '70' })).toBe('Private: Send asks Ree 1, Ree 3 right away, up to 70 credits. Only you see it');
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

describe('a question longer than a post’s', () => {
  const long = 'x'.repeat(POST_QUESTION_MAX + 1);
  const tooLong = { to: 'stop', refusal: { error: 'too_long' } };

  it('is not sent, and the box says why before any request, signed in', () => {
    expect(home({ draft: draft(long) })).toEqual(tooLong);
    expect(home({ draft: draft(long), matched: found(3) })).toEqual(tooLong);
    expect(home({ draft: draft(long, 'private'), matched: found(2), rees: [ree(1)] })).toEqual(tooLong);
    expect(exploreSend({ q: long, signedIn: true, shown: null })).toEqual(tooLong);
    expect(exploreSend({ q: long, signedIn: true, shown: { q: long, found: 3 } })).toEqual(tooLong);
    expect(afterRefusal(t, 'en', [], { error: 'too_long' }).problem.text).toContain(String(POST_QUESTION_MAX));
    expect(home({ draft: draft(` ${'x'.repeat(POST_QUESTION_MAX)} `), matched: found(3) })).toMatchObject({ to: 'ask' });
  });

  it('still searches where nothing would be asked: a visitor, or no Ree for it', () => {
    expect(exploreSend({ q: long, signedIn: false, shown: null })).toMatchObject({ to: 'search' });
    expect(home({ draft: draft(long), owner: null })).toMatchObject({ to: 'search' });
    expect(home({ draft: draft(long), matched: found(0) })).toMatchObject({ to: 'search' });
    expect(exploreSend({ q: long, signedIn: true, shown: null, matched: 'failed' })).toMatchObject({ to: 'search' });
  });
});

describe('发送’s name says what this press does', () => {
  it('asks, looks first, or searches', () => {
    expect(sendName(t, home({ draft: draft('q'), matched: found(3) }))).toBe('Send: asks in public; up to 5 best-matched Rees answer · 20 credits each');
    expect(sendName(t, home({ draft: draft('q') }))).toBe(t.home.sendLook);
    expect(sendName(t, home({ draft: draft('q'), matched: found(0) }))).toBe(t.home.sendSearch);
    expect(sendName(t, exploreSend({ q: 'q', signedIn: true, shown: { q: 'q', found: 0 } }))).toBe(t.home.sendSearch);
    expect(sendName(t, null)).toBeUndefined();
    expect(sendName(t, home({ draft: draft('x'.repeat(POST_QUESTION_MAX + 1)) }))).toBeUndefined();
    expect(sendName(t, home({ draft: draft('q', 'private'), matched: found(1), rees: [ree(1)] }))).toBeUndefined();
  });

  it('on Explore’s button, for the text in the box; read-only while it asks', () => {
    const render = (props: Partial<Parameters<typeof ExploreBox>[0]>) =>
      renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', t, children: createElement(ExploreBox, { value: 'why pending', status: { kind: 'idle' }, onSearch: () => {}, ...props }) }));
    const signedIn = render({ sendLabel: (q) => sendName(t, exploreSend({ q, signedIn: true, shown: { q: 'why pending', found: 3 } })) });
    expect(signedIn).toContain('aria-label="Send: asks in public; up to 5 best-matched Rees answer · 20 credits each"');
    expect(signedIn).toContain('enterKeyHint="send"');
    expect(signedIn).not.toContain('readOnly');
    const none = render({ sendLabel: (q) => sendName(t, exploreSend({ q, signedIn: true, shown: { q: 'why pending', found: 0 } })) });
    expect(none).toContain(`aria-label="${t.home.sendSearch}"`);
    const visitor = render({});
    expect(visitor).toContain('aria-label="Send"');
    expect(visitor).toContain('enterKeyHint="search"');
    expect(render({ locked: true, busy: true, sendLabel: () => 'x' })).toMatch(/<textarea[^>]*readOnly/);
  });
});

describe('a box’s presses (send-now.ts, as home-ask.tsx and rees-explore.tsx wire it)', () => {
  /** A box: its plan as given, a server that answers when told to, and everything the box was asked to do. */
  function box(first: SendPlan | null, { after = first, look = async (): Promise<Matched> => found(3) }: { after?: SendPlan | null; look?: () => Promise<Matched> } = {}) {
    const did: string[] = [];
    const replies: ((reply: QuickReply) => void)[] = [];
    const asked: AskForm[] = [];
    const planned: (Matched | undefined)[] = [];
    const parts: SendNowParts = {
      plan: (matched) => (planned.push(matched), matched === undefined ? first : after),
      look: async () => {
        did.push('look');
        return look();
      },
      ask: (form) => {
        asked.push(form);
        return new Promise((resolve) => replies.push(resolve));
      },
      busy: (on) => did.push(on ? 'busy' : 'free'),
      clear: () => did.push('clear'),
      refused: (form, refusal) => did.push(`refused ${form?.visibility ?? 'nothing sent'} ${refusal?.error ?? 'no answer'}`),
      requote: () => did.push('requote'),
      asked: (id) => did.push(`open ${id}`),
      follow: (plan) => did.push(`follow ${plan.href}`),
    };
    const press = sendNow(() => parts);
    const answer = async (reply: QuickReply) => {
      await vi.waitFor(() => expect(replies.length).toBeGreaterThan(0));
      replies.shift()!(reply);
    };
    return { did, asked, planned, press, answer };
  }
  const publicAsk: SendPlan = { to: 'ask', form: quickAskForm('public', 'q') };
  const privateAsk: SendPlan = { to: 'ask', form: quickAskForm('private', 'q', [ree(1), ree(2)]) };

  it('ignores a second press at once, before the box has drawn itself busy, and every press after the ask was made', async () => {
    const { did, asked, press, answer } = box(publicAsk);
    const first = press.press();
    expect(press.pressed).toBe(true);
    expect(await press.press()).toBe('ignored');
    await answer({ ok: true, id: 'post-1' });
    expect(await first).toBe('asked');
    expect(await press.press()).toBe('ignored');
    expect(asked).toHaveLength(1);
    /* Busy until the post opens: never freed. */
    expect(did).toEqual(['clear', 'busy', 'open post-1']);
  });

  it('frees the box after a refusal, and the next press sends again', async () => {
    const { did, asked, press, answer } = box(publicAsk);
    const first = press.press();
    await answer({ ok: false, refusal: { error: 'insufficient_credits', balance: 0, needed: 20 } });
    expect(await first).toBe('refused');
    expect(press.pressed).toBe(false);
    const second = press.press();
    await answer({ ok: true, id: 'post-1' });
    expect(await second).toBe('asked');
    expect(asked).toHaveLength(2);
    expect(did).toEqual(['clear', 'busy', 'refused public insufficient_credits', 'free', 'clear', 'busy', 'open post-1']);
  });

  it.each<[AskRefusal['error']]>([['ree_unavailable'], ['no_rees'], ['price_changed'], ['too_many_rees']])('looks a private ask’s Rees and prices up again after %s', async (error) => {
    const { did, press, answer } = box(privateAsk);
    const pressing = press.press();
    await answer({ ok: false, refusal: { error } });
    await pressing;
    expect(did).toEqual(['clear', 'busy', `refused private ${error}`, 'requote', 'free']);
  });

  it('keeps the Rees after any other refusal, and a public ask has none to look up', async () => {
    expect(requotes(privateAsk.form, { error: 'insufficient_credits' })).toBe(false);
    expect(requotes(privateAsk.form, { error: 'daily_limit' })).toBe(false);
    expect(requotes(privateAsk.form, null)).toBe(false);
    expect(requotes(publicAsk.form, { error: 'ree_unavailable' })).toBe(false);
    const { did, press, answer } = box(publicAsk);
    const pressing = press.press();
    await answer({ ok: false, refusal: null });
    await pressing;
    expect(did).not.toContain('requote');
  });

  it('looks first when the Rees are not known yet, then asks or searches', async () => {
    const asking = box({ to: 'look' }, { after: publicAsk });
    const pressing = asking.press.press();
    await asking.answer({ ok: true, id: 'post-2' });
    expect(await pressing).toBe('asked');
    expect(asking.did).toEqual(['clear', 'busy', 'look', 'busy', 'open post-2']);

    const none = box({ to: 'look' }, { after: { to: 'search', href: '/explore?q=q' }, look: async () => found(0) });
    expect(await none.press.press()).toBe('followed');
    expect(none.asked).toHaveLength(0);
    expect(none.did).toEqual(['clear', 'busy', 'look', 'follow /explore?q=q', 'free']);
  });

  it('searches when looking fails outright, sending nothing', async () => {
    const { did, asked, planned, press } = box({ to: 'look' }, { after: { to: 'search', href: '/explore?q=q' }, look: () => Promise.reject(new Error('offline')) });
    expect(await press.press()).toBe('followed');
    expect(planned).toEqual([undefined, 'failed']);
    expect(asked).toHaveLength(0);
    expect(did).toEqual(['clear', 'busy', 'look', 'follow /explore?q=q', 'free']);
  });

  it('says why a question too long is not sent, and sends nothing', async () => {
    const { did, asked, press } = box({ to: 'stop', refusal: { error: 'too_long' } });
    expect(await press.press()).toBe('refused');
    expect(asked).toHaveLength(0);
    expect(did).toEqual(['clear', 'refused nothing sent too_long', 'free']);
  });

  it('follows the search, the window or sign-in, and does nothing with an empty box', async () => {
    for (const plan of [{ to: 'search', href: '/explore?q=q' }, { to: 'window', href: '/en?compose=private' }, { to: 'login', href: '/login?returnTo=%2F' }] as const) {
      const { did, press } = box(plan);
      expect(await press.press()).toBe('followed');
      expect(did).toEqual(['clear', `follow ${plan.href}`, 'free']);
    }
    const empty = box(null);
    expect(await empty.press.press()).toBe('ignored');
    expect(empty.did).toEqual([]);
  });
});

describe('leaving for the post', () => {
  const store = new Map<string, string>();
  afterEach(() => {
    store.clear();
    vi.unstubAllGlobals();
  });
  const storage = () => vi.stubGlobal('window', { sessionStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) } });

  it('drops 首页’s draft first, so coming back shows an empty box, and opens the post in this language', () => {
    storage();
    keepAskDraft(HOME_DRAFT, 'me', draft('Why is my pod stuck in Pending?'));
    const pushed: string[] = [];
    leaveForPost({ locale: 'en', push: (href) => pushed.push(href), draft: { owner: 'me' } })('post-1');
    expect(readAskDraft(HOME_DRAFT, 'me')).toBeNull();
    expect(pushed).toEqual(['/en/p/post-1']);
  });

  it('leaves 首页’s draft alone from Explore, which has none', () => {
    storage();
    keepAskDraft(HOME_DRAFT, 'me', draft('kept'));
    const pushed: string[] = [];
    leaveForPost({ locale: 'zh', push: (href) => pushed.push(href) })('post-1');
    expect(readAskDraft(HOME_DRAFT, 'me')).toEqual(draft('kept'));
    expect(pushed).toEqual(['/zh/p/post-1']);
  });
});
