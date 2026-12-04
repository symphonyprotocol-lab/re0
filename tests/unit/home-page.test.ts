/**
 * 首页 (docs/design/redesign-build.md): plain `/` is the box over the wall;
 * `/?tab=…` and `/?q=…` are the posts feed they always were, so old links
 * work, and so is everything the feed had. Either way there are links to
 * posts and Rees in the HTML, one h1, and the same canonical URL and
 * hreflang.
 */
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import type { WallItem } from '@/lib/domain/home';

const state = vi.hoisted(() => ({ user: null as { id: string; lang: string } | null, wall: [] as unknown[], counts: { official: 1_204, shared: 31, total: 1_235 } as unknown, feed: [] as unknown[], feeds: [] as unknown[], payoutMin: 500_000 as number | null }));

vi.mock('next/navigation', () => ({ usePathname: () => '/zh', useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/http/session', () => ({ currentUser: async () => state.user }));
vi.mock('@/i18n/server', async () => {
  const { messages: all } = await import('@/i18n');
  return { serverMessages: async () => ({ t: all('zh'), locale: 'zh' }) };
});
const card = (n: number) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, slug: `ree-${n}`, name: `Ree number ${n}`, description: 'd', avatarBlob: null, coverBlob: null, color: 'default', category: 'life', tags: [],
  ownerId: 'o', ownerName: 'Owner', role: 'normal', queryFee: 0, price: 20, sources: 1, answers: 0, positiveRate: null, excerpt: null, createdAt: new Date(), pinned: false, asked7: 0, lastAnsweredAt: null, publicQa: 0,
});
vi.mock('@/lib/services/explore', () => ({ explore: async () => ({ mode: 'browse', items: Array.from({ length: 12 }, (_, n) => card(n + 1)), total: 12, nextCursor: 'more' }) }));
vi.mock('@/lib/services/ree-favorites', () => ({ favoriteReeIds: async () => [] }));
vi.mock('@/lib/services/invites', () => ({ rewardSettings: async () => null }));
vi.mock('@/lib/services/public-rees', () => ({ ownShareableRee: async () => null }));
vi.mock('@/lib/services/home', () => ({ homeCounts: async () => state.counts, homeWall: async () => state.wall }));
vi.mock('@/lib/services/payout-minimum', () => ({
  sitePayoutMinimum: async () => {
    if (state.payoutMin === null) throw new Error('unreadable');
    return { credits: state.payoutMin, revision: 'default' };
  },
}));
vi.mock('@/lib/services/channels', () => ({ listChannels: async () => ({ items: [], next: null }) }));
vi.mock('@/lib/services/posts', () => ({
  listFeed: async (tab: string, options: { q?: string }) => {
    state.feeds.push([tab, options.q ?? null]);
    return { items: state.feed, next: null };
  },
  unansweredCount: async () => 4,
}));

const home = await import('@/app/(product)/page');
const feed = await import('@/app/(product)/posts-feed/page');
const { postsView, postsViewOf } = await import('@/lib/domain/posts-view');
const { sampleQuestions } = await import('@/components/home/home-posts');
const { middleware } = await import('@/middleware');

type Params = Record<string, string>;

/** The tree with its async components awaited, through whatever elements and Suspense boundaries they are in: what has streamed in by the end. */
async function resolved(node: unknown): Promise<unknown> {
  if (Array.isArray(node)) return Promise.all(node.map(resolved));
  if (!node || typeof node !== 'object' || !('type' in node)) return node;
  const { type, props } = node as ReactElement<{ children?: unknown }>;
  if (typeof type === 'function') return type.constructor.name === 'AsyncFunction' ? resolved(await (type as (props: unknown) => Promise<unknown>)(props)) : node;
  if (props.children === undefined) return node;
  const { children, ...rest } = props;
  return createElement(type as never, rest as never, ...([(await resolved(children))].flat() as never[]));
}
async function front(params: Params = {}): Promise<string> {
  /* The page the middleware serves for this address. */
  const page = postsViewOf(new URLSearchParams(params)) ? feed.default({ searchParams: Promise.resolve(params) }) : await home.default();
  return renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t: messages('zh'), children: (await resolved(page)) as never }));
}

const item = (n: number): WallItem => ({ postId: `post-${n}`, question: `第 ${n} 个问题怎么办？`, ree: { id: `ree-${n}`, slug: `answering-${n}`, name: `解答者 ${n}`, avatar: null, color: 'default' }, answer: `第 ${n} 个回答。`, source: { index: 3, title: `资料 ${n}` } });

beforeEach(() => {
  Object.assign(state, { user: null, wall: Array.from({ length: 8 }, (_, n) => item(n + 1)), counts: { official: 1_204, shared: 31, total: 1_235 }, feed: [], feeds: [], payoutMin: 500_000 });
});

describe('首页', () => {
  it('has one h1, the real counts, and no sample number', async () => {
    const html = await front();
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toMatch(/<h1 id="front-lede"[^>]*>随便问，每句回答都<em>带出处<\/em>/);
    for (const figure of ['1,204', '31', '1,235']) expect(html).toContain(`>${figure}</span>`);
    for (const sample of ['4,836', '1,284', '6,120']) expect(html).not.toContain(sample);
    /* Left out when they could not be read; everything else stays. */
    state.counts = null;
    const without = await front();
    expect(without).not.toContain('front-counts');
    expect(without).toContain('front-box');
  });

  it('puts the wall’s questions, answers and sources in the HTML once, as text and links; the moving wall comes later', async () => {
    const html = await front();
    expect(html.match(/class="ui-card front-qa"/g)).toHaveLength(6);
    expect(html).toContain('href="/zh/p/post-1"');
    expect(html).toContain('href="/zh/r/answering-1"');
    expect(html).toContain('[3] 资料 1');
    expect(html).toContain('href="/zh/r/ree-6"');
    expect(html).not.toContain('wall-col');
    expect(html).toMatch(/<div class="wall[^"]*" aria-hidden="true">/);
  });

  it('leads to every feed, channels and post search, and links the newest posts when the wall has none', async () => {
    const html = await front();
    for (const tab of ['for_you', 'latest', 'unanswered', 'channels']) expect(html).toContain(`href="/zh?tab=${tab}"`);
    expect(html).toContain('待回答<small>4</small>');
    expect(html).toMatch(/<form role="search" class="front-search"[^>]*action="\/">/);
    expect(html).toMatch(/<input class="ui-input is-round" type="search"[^>]*name="q"/);
    expect(state.feeds).toEqual([]);

    state.wall = [];
    state.feed = [{ id: 'newest', question: 'Any question' }];
    const empty = await front();
    expect(state.feeds).toEqual([['latest', null]]);
    expect(empty).toContain('href="/zh/p/newest"');
    expect(empty).not.toContain('front-qa"><div class="ui-bubble-a');
  });

  it('is still 首页 with the post window open or an unknown parameter', async () => {
    for (const params of [{ compose: 'private' }, { compose: 'public', ree: 'x' }, { tab: 'elsewhere' }, { q: '   ' }] as Params[]) expect(await front(params)).toContain('front-box');
  });

  it('shows two ways to earn: bounties coming soon with nothing to open, and the fee card with the code’s rules', async () => {
    const html = await front();
    const earn = html.slice(html.indexOf('<section class="front-earn"'), html.indexOf('</section>', html.indexOf('<section class="front-earn"')));
    expect(earn).toContain('<h2 id="front-earn-title" class="front-earn-title">');
    expect(earn).toContain('在 re0 上赚钱的两种方式');
    /* Bounties: the rule and 即将上线; no count, no featured bounty, no link. */
    const bounty = earn.slice(earn.indexOf('front-ec is-soon'), earn.indexOf('<div class="front-ec">'));
    expect(bounty).toContain('即将上线');
    expect(bounty).toContain('盲测全部答对，拿可提现的奖励');
    expect(bounty).not.toMatch(/<a\b|href=|tabindex/);
    expect(bounty.replace(/<svg[\s\S]*?<\/svg>|<[^>]+>/g, '')).not.toMatch(/\d/);
    /* The fee card: the fee range, the days and the console's minimum; a visitor goes to the pricing page's answer. */
    expect(earn).toContain('设一个查询费（0–10,000 credits）');
    expect(earn).toContain('30 天后可以提现到 PayPal（满 $50.00 可申请，先完成身份验证和税务声明）');
    expect(earn.match(/<a\b/g)).toHaveLength(1);
    expect(earn).toMatch(/<a [^>]*href="\/zh\/pricing#faq-q5"[^>]*>看作者能赚多少/);

    state.user = { id: 'u1', lang: 'zh' };
    state.payoutMin = 1_000_000;
    const signedIn = await front();
    expect(signedIn).toMatch(/<a [^>]*href="\/rees\/new"[^>]*>建一个 Ree 开始赚/);
    expect(signedIn).toContain('满 $100.00 可申请');

    /* A minimum that could not be read is left out, not guessed. */
    state.payoutMin = null;
    const unread = await front();
    expect(unread).toContain('30 天后可以提现到 PayPal（先完成身份验证和税务声明）');
    expect(unread).not.toContain('$');
  });

  it('offers short real questions to start from, or none', () => {
    expect(sampleQuestions([item(1), { ...item(2), question: '一个特别特别特别特别特别特别特别特别特别长的问题？' }, item(3), item(4), item(5)])).toEqual([1, 3, 4].map((n) => `第 ${n} 个问题怎么办？`));
    expect(sampleQuestions([])).toEqual([]);
  });
});

describe('the posts feed at its old addresses', () => {
  it('is what each old address asked for', () => {
    expect(postsView({})).toBeNull();
    expect(postsView({ tab: 'for_you' })).toEqual({ tab: 'for_you', q: null });
    expect(postsView({ tab: 'unanswered' })).toEqual({ tab: 'unanswered', q: null });
    expect(postsView({ q: ' refund ' })).toEqual({ tab: 'latest', q: 'refund' });
    expect(postsView({ tab: 'unanswered', q: 'refund' })).toEqual({ tab: 'latest', q: 'refund' });
    expect(postsView({ tab: 'channels', q: 'travel' })).toEqual({ tab: 'channels', q: 'travel' });
    expect(postsView({ tab: ['latest', 'x'], q: ['a'] })).toBeNull();
  });

  it('searches posts, with one h1 and no homepage', async () => {
    const t = messages('zh');
    const html = await front({ q: 'refund' });
    expect(html).toContain('搜索“refund”的帖子');
    expect(html).toContain(t.posts.explore.noPosts);
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).not.toContain('front-box');
    expect(state.feeds).toEqual([['latest', 'refund']]);
    /* In the right column, and again where that folds away. */
    expect(html.match(/<form role="search" class="search-box" aria-label="搜索帖子" action="\/">/g)).toHaveLength(2);
  });

  it('keeps the tabs, channels, a signed-in user’s box and, with no posts, a few Rees', async () => {
    const html = await front({ tab: 'for_you' });
    expect(html).toMatch(/aria-selected="true"[^>]*href="\/zh\?tab=for_you"/);
    expect(new Set(html.match(/Ree number \d+/g)).size).toBe(6);
    expect(html).not.toContain('post-composer');
    expect(await front({ tab: 'channels' })).toContain('搜索频道');
    state.user = { id: 'u', lang: 'zh' };
    expect(await front({ tab: 'latest' })).toContain('post-composer');
  });

  it('is served by the middleware behind the same address, which is the only way to it', () => {
    const served = (path: string) => middleware(new NextRequest(`https://re0.test${path}`)).headers.get('x-middleware-rewrite');
    expect(served('/en?tab=latest')).toBe('https://re0.test/posts-feed?tab=latest');
    expect(served('/zh?q=tea&compose=public')).toBe('https://re0.test/posts-feed?q=tea&compose=public');
    for (const path of ['/en', '/en?compose=private', '/en?tab=elsewhere', '/en?q=+', '/en?tab=latest&tab=x']) expect(served(path), path).toBe(`https://re0.test/${path.slice(3)}`);
    expect(served('/en/explore?q=tea')).toBe('https://re0.test/explore?q=tea');
    /* By its own name it is not a page. */
    expect(middleware(new NextRequest('https://re0.test/posts-feed?tab=latest')).headers.get('location')).toBe('https://re0.test/?tab=latest');
  });

  it('gets old links to Explore’s posts', () => {
    const to = (path: string) => middleware(new NextRequest(`https://re0.test${path}`, { headers: { 'accept-language': 'en' } })).headers.get('location');
    expect(to('/en/explore?tab=posts')).toBe('https://re0.test/en?tab=for_you');
    expect(to('/zh/explore?tab=posts&q=')).toBe('https://re0.test/zh?tab=for_you');
    /* Explore's own redirect has the rest, and its other pages stay. */
    expect(to('/en/explore?tab=posts&q=tea')).toBeNull();
    expect(to('/en/explore?q=tea')).toBeNull();
    expect(to('/?tab=latest')).toBe('https://re0.test/en?tab=latest');
    expect(to('/?compose=private')).toBe('https://re0.test/en?compose=private');
  });
});

describe('what search engines are told', () => {
  it('is the same canonical URL and hreflang for 首页 and every feed; a post search is not indexed', async () => {
    const of = (params: Params) => feed.generateMetadata({ searchParams: Promise.resolve(params) });
    const front = await home.generateMetadata();
    expect(front.alternates?.canonical).toMatch(/\/zh$/);
    expect(Object.keys(front.alternates?.languages ?? {})).toEqual(['zh', 'en', 'x-default']);
    for (const tab of ['for_you', 'latest', 'unanswered', 'channels']) expect(await of({ tab })).toEqual(front);
    expect(await of({ q: 'refund' })).toEqual({ ...front, robots: { index: false, follow: true } });
  });
});
