/**
 * 悬赏's public pages (docs/design/bounties.md §7.1): the list, a bounty's
 * page as a visitor sees it, and 悬赏条款. The services are stubbed; what
 * they read is tests/integration/bounties-public.test.ts.
 */
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { inRoute } from '../fixtures/route-scopes';
import { messages } from '@/i18n';
import type { PublicBounty, PublicBountyCard } from '@/lib/services/bounties';

const card = (n: number, overrides: Partial<PublicBountyCard> = {}): PublicBountyCard => ({
  id: `b${n}`,
  slug: `bounty-${n}`,
  status: 'live',
  subject: 'paleo',
  title: { zh: `悬赏 ${n}`, en: `Bounty ${n}` },
  scope: { zh: `范围 ${n}`, en: `Scope ${n}` },
  rewardCredits: 20_000,
  runFeeCredits: 200,
  maxWinners: 5,
  placesLeft: 3,
  deadlineAt: '2026-12-31T15:59:59.000Z',
  questionCount: 8,
  maxRunsPerUser: 3,
  ...overrides,
});

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  locale: 'zh' as 'zh' | 'en',
  asked: [] as unknown[],
  list: { items: [] as unknown[], live: 0, subjects: [] as string[] },
  bounty: null as unknown,
  slugOf: null as string | null,
  terms: { confirmed: false, keepPublicDays: 90 },
}));

vi.mock('next/navigation', () => ({ usePathname: () => `/${state.locale}/bounties`, useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams(), notFound: () => { throw new Error('NEXT_NOT_FOUND'); }, redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); } }));
vi.mock('@/lib/http/session', () => ({ currentUser: async () => state.user }));
vi.mock('@/i18n/server', async () => {
  const { messages: all } = await import('@/i18n');
  return { serverMessages: async () => ({ t: all(state.locale), locale: state.locale }) };
});
vi.mock('@/lib/services/bounties', async () => {
  const actual = await vi.importActual<typeof import('@/lib/services/bounties')>('@/lib/services/bounties');
  return {
    parseBountySort: actual.parseBountySort,
    listPublicBounties: async (options: unknown) => {
      state.asked.push(options);
      return state.list;
    },
    publicBounty: async () => state.bounty,
    bountySlugOf: async () => state.slugOf,
    viewerState: async () => null,
    bountyTerms: async () => state.terms,
  };
});

const list = await import('@/app/(product)/(site)/bounties/page');
const detail = await import('@/app/(product)/(no-loading)/bounties/[slug]/page');
const legal = await import('@/app/(product)/(site)/legal/bounties/page');

const ROUTES = { list: 'app/(product)/(site)/bounties/page.tsx', detail: 'app/(product)/(no-loading)/bounties/[slug]/page.tsx', legal: 'app/(product)/(site)/legal/bounties/page.tsx' };
const html = (tree: ReactNode, route: keyof typeof ROUTES = 'list') => renderToStaticMarkup(inRoute(ROUTES[route], state.locale, tree));
const links = (markup: string) => [...markup.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);

beforeEach(() => {
  state.user = null;
  state.locale = 'zh';
  state.asked = [];
  state.list = { items: [card(1), card(2, { status: 'full', placesLeft: 0, subject: 'law' }), card(3, { status: 'ended', placesLeft: 0, subject: 'history' })], live: 1, subjects: ['paleo', 'law', 'history'] };
  state.terms = { confirmed: false, keepPublicDays: 90 };
  state.slugOf = null;
});

describe('/bounties', () => {
  it('has one h1, Explore’s tabs with the live count, the subjects, the cards and 怎么参加', async () => {
    const t = messages('zh').bounties;
    const page = html(await list.default({ searchParams: Promise.resolve({}) }));
    expect(page.match(/<h1\b/g)).toHaveLength(1);
    expect(page).toContain(t.lede);
    expect(page).toMatch(/aria-current="page"[^>]*>悬赏<small>1<\/small>/);
    for (const subject of ['paleo', 'history', 'astro', 'botany', 'ling', 'law'] as const) expect(page).toContain(`>${t.subjects[subject]}<span`);
    expect(page).not.toContain(`>${t.subjects.other}<span`);
    for (const words of t.how.steps.flat()) expect(page).toContain(words);
    expect(links(page)).toEqual(expect.arrayContaining(['/zh/bounties/bounty-1', '/zh/bounties/bounty-2', '/zh/bounties/bounty-3', '/zh/bounties?subject=law']));
    expect(page).toContain('名额 5 · 剩 3');
    expect(page).toContain('8 道题 · 不公开');
    expect(page).toContain('20,000');
    /* Ended: dashed, no places. */
    expect(page).toMatch(/ui-bcard is-ended/);
  });

  it('reads the subject and the order from the address, ignoring what it does not know', async () => {
    await list.default({ searchParams: Promise.resolve({ subject: 'law', sort: 'reward' }) });
    await list.default({ searchParams: Promise.resolve({ subject: 'nope', sort: 'nope' }) });
    expect(state.asked).toEqual([{ subject: 'law', sort: 'reward' }, { subject: null, sort: 'deadline' }]);
  });

  it('offers 登录 to a visitor and 我的悬赏 to a signed-in person', async () => {
    expect(links(html(await list.default({ searchParams: Promise.resolve({}) })))).toContain('/login?returnTo=%2Fzh%2Fbounties');
    state.user = { id: 'u1' };
    const page = html(await list.default({ searchParams: Promise.resolve({}) }));
    expect(page).toContain(messages('zh').bounties.mine);
    expect(links(page)).toContain('/rees?tab=bounties');
  });

  it('has its own canonical URL and hreflang in both languages, and English words', async () => {
    const meta = await list.generateMetadata();
    expect(meta.alternates?.canonical).toMatch(/\/zh\/bounties$/);
    expect(Object.keys(meta.alternates?.languages ?? {})).toEqual(['zh', 'en', 'x-default']);
    state.locale = 'en';
    const page = html(await list.default({ searchParams: Promise.resolve({}) }));
    expect(page).toContain('3 of 5 places left');
    expect(page).toContain('Bounty 1');
  });
});

describe('/bounties/[slug]', () => {
  const bounty = (overrides: Partial<PublicBounty> = {}): PublicBounty => ({
    ...card(1),
    brief: { zh: '第一段。\n\n第二段。', en: 'One.\n\nTwo.' },
    knowledgePoints: [{ zh: '知识点甲', en: 'Point A' }],
    lang: 'zh',
    runCooldownMinutes: 360,
    keepPublicDays: 90,
    publishedAt: '2026-11-22T02:00:00.000Z',
    briefUpdatedAt: null,
    cancelReason: null,
    entrants: 17,
    pool: 100_000,
    winners: [],
    awarded: 0,
    ...overrides,
  });

  it('shows the brief, the twelve rules with this bounty’s numbers, the side card and 登录后参加 to a visitor', async () => {
    state.bounty = bounty();
    const t = messages('zh').bounties;
    const page = html(await detail.default({ params: Promise.resolve({ slug: 'bounty-1' }) }), 'detail');
    expect(page.match(/<h1\b/g)).toHaveLength(1);
    expect(page).toContain('<p>第一段。</p><p>第二段。</p>');
    expect(page).toContain('知识点甲');
    expect(page).toContain('每次盲测开始时扣 200 credits，没过关不退；每人最多 3 次，两次之间至少隔 6 小时。');
    expect(page).toContain('领奖后至少保持公开 90 天');
    expect(page.match(/class="ui-rules is-coral"[\s\S]*?<\/ul>/)?.[0].match(/<li>/g)).toHaveLength(12);
    expect(page).toContain('re0 管理员发布 · 11 月 22 日');
    expect(page).not.toContain('更新');
    expect(page).toContain(t.side.loginToEnter);
    expect(links(page)).toContain('/login?returnTo=%2Fzh%2Fbounties%2Fbounty-1');
    expect(page).toContain('100,000');
  });

  it('dates a changed brief, and an ended bounty says so instead of its brief', async () => {
    state.bounty = bounty({ briefUpdatedAt: '2026-12-01T02:00:00.000Z' });
    expect(html(await detail.default({ params: Promise.resolve({ slug: 'bounty-1' }) }), 'detail')).toContain('公告于 12 月 1 日 更新');
    state.bounty = bounty({ status: 'ended', placesLeft: 0, awarded: 5, maxWinners: 5 });
    const page = html(await detail.default({ params: Promise.resolve({ slug: 'bounty-1' }) }), 'detail');
    expect(page).toContain('这个悬赏已经结束，5 个名额都发完了。题目不会公开。');
    expect(page).not.toContain('第一段');
    expect(page).toMatch(/<button[^>]*disabled=""[^>]*>已结束<\/button>/);
  });

  it('has no page for an unknown bounty', async () => {
    state.bounty = null;
    await expect(detail.default({ params: Promise.resolve({ slug: 'nope' }) })).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('sends a bounty’s id, as notices link it, on to its slug', async () => {
    state.bounty = null;
    state.slugOf = 'bounty-1';
    await expect(detail.default({ params: Promise.resolve({ slug: '6f1c2b8e-0000-4000-8000-000000000001' }) })).rejects.toThrow('NEXT_REDIRECT /bounties/bounty-1');
  });
});

describe('/legal/bounties', () => {
  it('is the legal pages’ fourth tab, marked as pending until the terms are confirmed', async () => {
    const t = messages('zh').bounties.legal;
    const page = html(await legal.default(), 'legal');
    expect(t.placeholder).toBe('待确认');
    expect(messages('en').bounties.legal.placeholder).toBe('Pending confirmation');
    expect(page).toContain(t.placeholder);
    expect(page).toContain(t.note);
    expect(page.match(/<ol class="law-list">[\s\S]*?<\/ol>/)?.[0].match(/<li>/g)).toHaveLength(12);
    expect(page).toContain('领奖后至少保持公开 90 天。90 天内');
    expect(page).toContain('封禁解除前，账号不能申请提现，提现也不会被批准：还在等审核的提现申请会被拒绝');
    expect(page).toContain('已经提现、转成 Pack credits 或在 re0 里花掉的部分不追。');
    expect(page).toContain('一个人只能用一个账号参加悬赏。');
    expect(page).toContain('悬赏结束或取消时，还没过关的参赛会关闭');
    expect(page).toContain('你参加时同意的条款版本会被记下；条款修改会在生效前公告。');
    expect(page).not.toContain('修改只对之后参加的参赛生效');
    expect(links(page)).toEqual(expect.arrayContaining(['/zh/legal/terms', '/zh/legal/privacy', '/zh/legal/source', '/zh/legal/bounties']));
    state.terms = { confirmed: true, keepPublicDays: 60 };
    const confirmed = html(await legal.default(), 'legal');
    expect(confirmed).not.toContain(t.placeholder);
    expect(confirmed).toContain('领奖后至少保持公开 60 天');
  });
});
