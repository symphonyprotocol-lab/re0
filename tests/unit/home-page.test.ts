/**
 * 首页 (docs/design/redesign-build.md): the box over the wall and one h1,
 * nothing under it. The posts feed that used to be at `/?tab=…` and
 * `/?q=…`, and the section under the box that led to it, are Explore's 帖子
 * tab, with everything they had (its addresses: explore-posts-routes.test.ts).
 */
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { inRoute } from '../fixtures/route-scopes';
import { messages } from '@/i18n';
import type { WallItem } from '@/lib/domain/home';

const state = vi.hoisted(() => ({ user: null as { id: string; lang: string } | null, wall: [] as unknown[], counts: { official: 1_204, shared: 31, total: 1_235 } as unknown, feed: [] as unknown[], feeds: [] as unknown[], payoutMin: 500_000 as number | null, bounty: null as unknown }));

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
vi.mock('@/lib/services/bounties', () => ({
  homeBounty: async () => {
    if (state.bounty === 'unreadable') throw new Error('unreadable');
    return state.bounty;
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
const explorePage = await import('@/app/(product)/(discover)/explore/page');
const { sampleQuestions } = await import('@/lib/domain/home');

type Params = Record<string, string>;

/** The tree with its async components awaited, through whatever elements and Suspense boundaries they are in: what has streamed in by the end. */
async function resolved(node: unknown): Promise<unknown> {
  if (Array.isArray(node)) return Promise.all(node.map(resolved));
  if (!node || typeof node !== 'object' || !('type' in node)) return node;
  const { type, props } = node as ReactElement<{ children?: unknown }>;
  if (typeof type === 'function' && type.constructor.name === 'AsyncFunction') return resolved(await (type as (props: unknown) => Promise<unknown>)(props));
  if (props.children === undefined) return node;
  const { children, ...rest } = props;
  return createElement(type as never, rest as never, ...([(await resolved(children))].flat() as never[]));
}
async function front(params: Params = {}): Promise<string> {
  const page = params.posts ? await explorePage.default({ searchParams: Promise.resolve(params) }) : await home.default();
  const route = params.posts ? 'app/(product)/(discover)/explore/page.tsx' : 'app/(product)/page.tsx';
  return renderToStaticMarkup(inRoute(route, 'zh', (await resolved(page)) as never));
}

const item = (n: number): WallItem => ({ postId: `post-${n}`, question: `第 ${n} 个问题怎么办？`, ree: { id: `ree-${n}`, slug: `answering-${n}`, name: `解答者 ${n}`, avatar: null, color: 'default' }, answer: `第 ${n} 个回答。`, source: { index: 3, title: `资料 ${n}` } });

beforeEach(() => {
  Object.assign(state, { user: null, wall: Array.from({ length: 8 }, (_, n) => item(n + 1)), counts: { official: 1_204, shared: 31, total: 1_235 }, feed: [], feeds: [], payoutMin: 500_000, bounty: { live: 0, featured: null } });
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
    expect(without).not.toContain('ui-statpills');
    expect(without).toContain('front-box');
  });

  it('draws nothing under the box: no 大家在问, no feed links, no post search; the wall is decoration that comes later', async () => {
    const html = await front();
    for (const gone of ['front-posts', 'front-qa', 'front-search', 'front-rees', '大家在问', 'explore?posts=']) expect(html).not.toContain(gone);
    expect(html).not.toContain('href="/zh/p/');
    expect(html.match(/<h2\b/g)).toHaveLength(1);
    expect(html).not.toContain('wall-col');
    expect(html).toMatch(/<div class="wall[^"]*" aria-hidden="true">/);
    /* The feed is not read for 首页, even with an empty wall. */
    state.wall = [];
    await front();
    expect(state.feeds).toEqual([]);
  });

  it('is still 首页 with the post window open or an unknown parameter', async () => {
    for (const params of [{ compose: 'private' }, { compose: 'public', ree: 'x' }, { tab: 'elsewhere' }, { q: '   ' }] as Params[]) expect(await front(params)).toContain('front-box');
  });

  it('shows two ways to earn: the live bounties and the one it names, and the fee card with the code’s rules', async () => {
    state.bounty = {
      live: 4,
      featured: { id: 'b1', slug: 'mosa', status: 'live', subject: 'paleo', title: { zh: '白垩纪海洋爬行动物', en: 'Cretaceous marine reptiles' }, scope: { zh: '', en: '' }, rewardCredits: 20_000, runFeeCredits: 200, maxWinners: 5, placesLeft: 3, deadlineAt: '2026-12-31T15:59:59.000Z', questionCount: 8, maxRunsPerUser: 3 },
    };
    const html = await front();
    const earn = html.slice(html.indexOf('<section class="front-earn"'), html.indexOf('</section>', html.indexOf('<section class="front-earn"')));
    expect(earn).toContain('<h2 id="front-earn-title" class="ui-section-title">');
    expect(earn).toContain('在 re0 上赚钱的两种方式');
    /* Bounties: the rule, how many are live, the one it names, and the list. */
    const bounty = earn.slice(earn.indexOf('class="ui-feature"'), earn.lastIndexOf('class="ui-feature"'));
    expect(bounty).toContain('4 个进行中');
    expect(bounty).toContain('盲测全部答对，拿可提现的奖励');
    expect(bounty).toContain('<b>白垩纪海洋爬行动物</b> · 20,000 可提现 credits / 人 · 剩 3 个名额 · 12 月 31 日截止');
    expect(bounty).toMatch(/<a [^>]*href="\/zh\/bounties"[^>]*>看全部悬赏/);
    expect(bounty).not.toContain('即将上线');
    /* None live, or none readable: neither a count nor a name. */
    for (const none of [{ live: 0, featured: null }, 'unreadable']) {
      state.bounty = none;
      const quiet = await front();
      const card = quiet.slice(quiet.indexOf('class="ui-feature"'), quiet.lastIndexOf('class="ui-feature"'));
      expect(card.replace(/<svg[\s\S]*?<\/svg>|<[^>]+>/g, '')).not.toMatch(/\d/);
      expect(card).toMatch(/<a [^>]*href="\/zh\/bounties"[^>]*>看全部悬赏/);
    }
    state.bounty = { live: 0, featured: null };
    /* The fee card: the fee range, the days and the console's minimum; a visitor goes to the pricing page's answer. */
    expect(earn).toContain('设一个查询费（0–10,000 credits）');
    expect(earn).toContain('30 天后可以提现到 PayPal 或 USDT，满 $50 可申请；用 PayPal 要先完成身份验证。');
    expect(earn.match(/<a\b/g)).toHaveLength(2);
    expect(earn).toMatch(/<a [^>]*href="\/zh\/pricing#faq-q5"[^>]*>看作者能赚多少/);

    state.user = { id: 'u1', lang: 'zh' };
    state.payoutMin = 1_000_000;
    const signedIn = await front();
    expect(signedIn).toMatch(/<a [^>]*href="\/rees\/new"[^>]*>建一个 Ree 开始赚/);
    expect(signedIn).toContain('满 $100 可申请');

    /* A minimum that could not be read is left out, not guessed. */
    state.payoutMin = null;
    const unread = await front();
    expect(unread).toContain('30 天后可以提现到 PayPal 或 USDT；用 PayPal 要先完成身份验证。');
    expect(unread).not.toContain('$');
  });

  it('offers short real questions to start from, or none', () => {
    expect(sampleQuestions([item(1), { ...item(2), question: '一个特别特别特别特别特别特别特别特别特别长的问题？' }, item(3), item(4), item(5)])).toEqual([1, 3, 4].map((n) => `第 ${n} 个问题怎么办？`));
    expect(sampleQuestions([])).toEqual([]);
  });
});

describe('Explore’s 帖子', () => {
  it('still opens a search of posts from its old address, with one h1 and a way back to the feed', async () => {
    const t = messages('zh');
    const html = await front({ posts: 'latest', q: 'refund' });
    expect(html).toContain('搜索“refund”的帖子');
    expect(html).toContain(t.posts.explore.noPosts);
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).not.toContain('front-box');
    expect(state.feeds).toEqual([['latest', 'refund']]);
    /* The box asks the Rees, the same as on the Rees tab. */
    expect(html).toMatch(/<form role="search"[^>]* action="\/explore">/);
    /* No order is the current one while searching; clearing goes back to the feed. */
    expect(html).not.toMatch(/aria-current="page"[^>]*ui-chip/);
    expect(html).toContain('href="/zh/explore?posts=for_you"');
  });

  it('has the three orders, the unanswered count and the tabs (v47)', async () => {
    const html = await front({ posts: 'for_you' });
    for (const tab of ['for_you', 'latest', 'unanswered']) expect(html).toContain(`href="/zh/explore?posts=${tab}"`);
    expect(html).not.toContain('href="/zh/explore?posts=channels"');
    expect(html).toContain('待回答<small>4</small>');
    expect(html).toMatch(/<a aria-current="page" class="workspace-link ui-chip" href="\/zh\/explore\?posts=for_you"/);
    expect(html).toContain('Rees<small>1,235</small>');
    expect(html).toContain('href="/zh/bounties"');
    /* 为你推荐 with nothing in it shows 最新. */
    expect(state.feeds).toEqual([['for_you', null], ['latest', null]]);
    expect(await front({ posts: 'channels' })).toContain(`<h1 class="sr-only">${messages('zh').explore.titles.channels}</h1>`);
  });

  it('says when nothing is waiting, with somewhere to go', async () => {
    const html = await front({ posts: 'unanswered' });
    expect(html).toContain(messages('zh').posts.home.emptyUnanswered);
    expect(html).toContain('href="/zh/explore?posts=latest"');
  });
});
