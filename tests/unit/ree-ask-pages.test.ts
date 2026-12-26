/**
 * A Ree's share page and Ree page without chat (design 稿 2, sections 5
 * and 6, 2026-11-20): what people asked is post cards, not bubbles; the
 * page ends with 向 {name} 提问 -- this Ree named, 公开帖子 / 私密提问 -- and
 * a visitor sees the same box with 登录后提问 back to it. No anonymous chat,
 * no 开始对话 / 加入对话, no 回答后公开.
 */
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { inRoute } from '../fixtures/route-scopes';
import { messages } from '@/i18n';
import type { PostView } from '@/lib/domain/post';
import type { PublicRee } from '@/lib/services/public-rees';
import { EMPTY_PRODUCT_SHEET } from '@/lib/domain/share-style';

vi.mock('next/navigation', () => ({
  usePathname: () => '/s/tax',
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const state = vi.hoisted(() => ({ user: null as { id: string } | null, sparse: false, visitorAsks: false, queryFee: 0, product: null as null | { cover: string | null } }));
const t = messages('zh');
vi.mock('@/lib/http/session', () => ({ currentUser: async () => state.user }));
vi.mock('@/i18n/server', async () => {
  const { messages: load } = await import('@/i18n');
  return { serverMessages: async () => ({ t: load('zh'), locale: 'zh' }) };
});

const ree: PublicRee = {
  id: '00000000-0000-4000-8000-0000000000b1', slug: 'tax', name: '个税顾问', description: '个人所得税和年度汇算。', avatarBlob: null, coverBlob: null, color: 'default',
  category: 'professional', tags: [], sampleQuestions: ['租房扣除每个月能扣多少？'], ownerId: '00000000-0000-4000-8000-0000000000c1', ownerName: '王税务', ownerAvatar: null,
  ownerTitle: '', ownerDescription: '', ownerWebsite: '', ownerSocialContacts: [], role: 'normal', queryFee: 0, takesPosts: true, publicQaEnabled: true, visitorAsks: false, shareStyle: 'default', productSheet: EMPTY_PRODUCT_SHEET, price: 20,
  sources: 3, answers: 5, positiveRate: null, updatedAt: new Date('2026-11-20T00:00:00Z'),
};
const SHEET = {
  product: '个税 App', line: '个人所得税申报工具', maker: '国家税务总局', link: 'https://etax.example.test',
  features: [{ title: '专项附加扣除', body: '子女教育、住房租金等七项。' }, { title: '年度汇算', body: '多退少补。' }],
  specs: [{ label: '平台', value: 'iOS、Android' }, { label: '费用', value: '免费' }],
};
const post: PostView = {
  id: '00000000-0000-4000-8000-000000000001', visibility: 'public', title: null, pinned: false, archived: false, publishedCopyId: null, question: '年度汇算什么时候办？', detail: '', lang: 'zh', category: 'professional',
  author: { kind: 'user', name: '周舟', avatar: null, mine: false }, status: 'published', answerState: 'done', answered: 2, candidates: 3, skipped: 0,
  helpful: 3, voted: false, saved: false, following: false, createdAt: '2026-11-20T00:00:00.000Z',
  answers: [{ id: '00000000-0000-4000-8000-0000000000a1', reeId: ree.id, reeSlug: 'tax', reeName: '个税顾问', reeAvatar: null, reeColor: 'default', ownerName: 'Owner', price: 20, official: false, similarity: 0.8, state: 'answered', text: '每年 3 月 1 日至 6 月 30 日 [1]。', truncated: false, citations: [], helpful: 3, voted: false, pinned: true, paid: false, unhelpful: 0, unvoted: false, cost: null }],
  summary: null, summaryStale: false, summaryRewriteFree: false, hiddenBy: null, quote: null, quotes: 0, images: [], channels: [], paidRequests: [], spent: null, aiAnswer: null, followupCount: 0, followups: [],
  followupCandidates: [], followupBlocked: null, followupAiOnly: false, deleted: false,
};
const second: PostView = {
  ...post, id: '00000000-0000-4000-8000-000000000002', question: '专项附加扣除怎么填？', helpful: 1,
  answers: [{ ...post.answers[0]!, id: '00000000-0000-4000-8000-0000000000a2', text: '在个税 App 里填报 [1][2]。', pinned: false, helpful: 1,
    citations: [{ index: 1, knowledgeId: '00000000-0000-4000-8000-0000000000e1', title: '个人所得税法实施条例', kind: 'document', locator: {}, excerpt: '……' }] }],
};
vi.mock('@/lib/services/public-rees', async (original) => ({ ...(await original<typeof import('@/lib/services/public-rees')>()), publicReeBySlug: async () => (state.sparse ? { ...ree, sources: 0, answers: 0, sampleQuestions: [] } : { ...ree, visitorAsks: state.visitorAsks, queryFee: state.queryFee, ...(state.product ? { shareStyle: 'product' as const, productSheet: SHEET, coverBlob: state.product.cover } : {}) }) }));
const example = { postId: post.id, question: '年度汇算什么时候办？', lang: 'zh' as const, summary: '每年 3 月 1 日至 6 月 30 日 [1]。', sources: [{ index: 1, title: '个人所得税法实施条例' }] };
vi.mock('@/lib/services/posts', async (original) => ({
  ...(await original<typeof import('@/lib/services/posts')>()),
  reePostPicks: async () => (state.sparse ? { items: [], total: 0 } : { items: [post, second], total: 4 }),
  reeAnsweredExamples: async () => (state.sparse ? [] : [example]),
}));
vi.mock('@/lib/services/share-landing', () => ({
  reeSourceMix: async () => (state.sparse ? [] : [{ kind: 'document', count: 2 }, { kind: 'page', count: 1 }]),
  reeCitedSources: async () => (state.sparse ? [] : [{ knowledgeId: '00000000-0000-4000-8000-0000000000e1', title: '个人所得税法实施条例', kind: 'document', answers: 2 }]),
}));

const SharePage = (await import('@/app/s/[slug]/page')).default;
const reeRoute = await import('@/app/(product)/(discover)/r/[slug]/page');
const { ReeExamples } = await import('@/components/ree-page/examples');
const { ReeView } = await import('@/components/ree-page/ree-view');

/* Each rendered inside the route that shows it, with that route's messages. */
const ROUTES = {
  ree: 'app/(product)/(discover)/r/[slug]/page.tsx',
  share: 'app/s/[slug]/page.tsx',
  preview: 'app/(product)/(workspace)/rees/[id]/preview/page.tsx',
  chat: 'app/(product)/(workspace)/rees/[id]/chat/page.tsx',
};
const wrap = (element: ReactElement, route: keyof typeof ROUTES = 'ree') => renderToStaticMarkup(inRoute(ROUTES[route], 'zh', element, { page: true }));
const share = async () => wrap((await SharePage({ params: Promise.resolve({ slug: 'tax' }), searchParams: Promise.resolve({}) })) as ReactElement, 'share');
const reePage = (viewerId?: string, { sparse = false }: { sparse?: boolean } = {}) =>
  wrap(
    createElement(ReeView, {
      ree: sparse ? { ...ree, answers: 0 } : ree, tab: 'qa', viewerId, favoriteIds: viewerId ? [] : undefined, related: null, author: null,
      comments: { items: [], total: 0, next: null } as never, posts: sparse ? { items: [], total: 0, next: null } : { items: [post], total: 1, next: null }, now: Date.parse('2026-11-20T01:00:00Z'),
      examples: sparse ? null : createElement(ReeExamples, { examples: [example], locale: 'zh', labels: t.discover.public.examples }),
    }),
  );

/** What the Ree page shows instead of chat: posts as cards, and the box that names it, public or private. */
function expectPostsAndBox(html: string) {
  expect(html).toContain('class="ui-card pcard"');
  expect(html).toContain('年度汇算什么时候办？');
  expect(html).toContain('每年 3 月 1 日至 6 月 30 日');
  expect(html).toContain('<section id="ask" class="reepg-ask" aria-label="向 个税顾问 提问">');
  expect(html).toContain('placeholder="向 个税顾问 提问…"');
  expect(html).toMatch(/role="radiogroup" aria-label="[^"]+"/);
  expect(html).toMatch(/role="radio" data-key="public" aria-checked="true"/);
  expect(html).toMatch(/role="radio" data-key="private" aria-checked="false"/);
}

beforeEach(() => {
  state.user = null;
  state.sparse = false;
  state.visitorAsks = false;
  state.queryFee = 0;
  state.product = null;
});

/** The box 向 {name} 提问 on the share page: the site's ask box, this Ree named. */
function expectBox(html: string) {
  expect(html).toContain('<section id="ask" class="shp-card" aria-labelledby="shp-ask"><h2 id="shp-ask">向 个税顾问 提问</h2>');
  expect(html).toContain('<textarea class="ask-question" aria-label="向 个税顾问 提问"');
  expect(html).toMatch(/<span class="ask-ree" title="会请 个税顾问 回答">.*?<span>(会请 )?个税顾问( 回答)?<\/span>/);
  expect(html).toContain('role="radiogroup" aria-label="谁能看到"');
}

const section = (html: string, id: string) => html.slice(html.indexOf(`aria-labelledby="${id}"`), html.indexOf('</section>', html.indexOf(`aria-labelledby="${id}"`)));

describe('the share page', () => {
  it('is a landing page: one real exchange, the box with questions to try, more answers and its sources', async () => {
    const html = await share();
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain('<h1 id="shp-name">个税顾问</h1>');
    expect(html).toContain('<span>王税务 邀请你认识这个 Ree</span>');
    /* The top pick beside the hero, its citation markers dropped. */
    const proof = html.slice(html.indexOf('<article class="shp-card">'), html.indexOf('</article>'));
    expect(proof).toContain('<p class="shp-eyebrow">一个真实的问答</p>');
    expect(proof).toContain('<small>周舟 问</small><b>年度汇算什么时候办？</b>');
    expect(proof).toContain('<p>每年 3 月 1 日至 6 月 30 日。</p>');
    expect(html).not.toContain('[1]');
    /* The box, then 可以这样问它 under it, whose question goes into it. */
    expectBox(html);
    const box = section(html, 'shp-ask');
    expect(box.indexOf('class="ask-box"')).toBeLessThan(box.indexOf('可以这样问它'));
    expect(box).toContain('<button type="button" class="ui-chip">租房扣除每个月能扣多少？</button>');
    /* The other picks, and the way to all of them. */
    const picks = section(html, 'shp-picks');
    expect(picks).toContain('<b>专项附加扣除怎么填？</b><p>在个税 App 里填报。</p>');
    expect(picks).not.toContain('年度汇算什么时候办？');
    expect(picks).toContain('4 个公开帖子中的精选');
    expect(picks).toContain('查看全部 4 个帖子');
    /* Its sources by kind as one bar, and the ones public answers cited. */
    const knows = section(html, 'shp-knows');
    expect(knows).toContain('</i>文档 2</li>');
    expect(knows).toContain('<b title="个人所得税法实施条例">个人所得税法实施条例</b><small>被 2 个回答引用</small>');
    /* A visitor's box: 登录后提问, back to the box. The anchor is a string from lib/domain/post.ts (#215; tests/unit/client-boundary.test.ts). */
    expect(box).toMatch(/href="\/login\?returnTo=%2Fs%2Ftax%23ask"><svg[^]*?<\/svg>登录后提问/);
    expect(html).not.toContain('开始对话');
    expect(html).not.toContain('免登录试聊');
  });

  it('leads with the price, then the box, picks and sources, and closes on the last ask and the creator', async () => {
    const html = await share();
    expect(html).toMatch(/<dl class="shp-fig"[^>]*><div><dt>credits \/ 每次回答<\/dt><dd>20<\/dd><\/div>/);
    const order = ['id="shp-name"', 'id="shp-ask"', 'id="shp-picks"', 'id="shp-knows"', 'id="shp-last"'].map((mark) => html.indexOf(mark));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(0);
    /* The dark foot: the last ask and the creator; no contacts without any; then 由 re0 提供. */
    const foot = html.slice(html.indexOf('<section class="shp-foot"'));
    expect(foot).toContain('<h2 id="shp-last">向 个税顾问 提问</h2>');
    expect(foot).toContain('<b>王税务</b>');
    expect(foot).not.toContain('ui-contacts');
    expect(foot).toContain('由 re0 提供');
  });

  it('shows the creator’s title and contacts in the foot when they gave them', async () => {
    const original = ree.ownerSocialContacts;
    Object.assign(ree, { ownerTitle: '注册税务师', ownerWebsite: 'https://wang.example.test', ownerSocialContacts: [{ platform: '微信', value: 'wangtax' }] });
    try {
      const html = await share();
      const foot = html.slice(html0(html));
      expect(foot).toContain('<b>王税务</b> · 注册税务师');
      expect(foot).toContain('<h3>社交媒体与联系方式</h3><dl class="ui-contacts">');
      expect(foot).toContain('<dt>个人网站</dt>');
      expect(foot).toContain('href="https://wang.example.test" target="_blank" rel="noopener noreferrer nofollow ugc"');
      expect(foot).toContain('<dt>微信</dt><dd><span>wangtax</span>');
      expect(foot).toContain('aria-label="复制 微信 账号"');
    } finally {
      Object.assign(ree, { ownerTitle: '', ownerWebsite: '', ownerSocialContacts: original });
    }
  });

  it('shows the owner the price less the base fee', async () => {
    state.queryFee = 5;
    expect(await share()).toContain('<dd>20</dd>');
    state.user = { id: ree.ownerId };
    expect(await share()).toContain('<dd>15</dd>');
  });

  it('gives a signed-in reader the ask box naming the Ree', async () => {
    state.user = { id: '00000000-0000-4000-8000-0000000000d1' };
    const html = await share();
    expectBox(html);
    expect(html).not.toContain('登录后提问');
    expect(html).toContain('aria-label="移除 @个税顾问"');
    expect(html).toContain('placeholder="向 个税顾问 提问…"');
  });

  it('lets a visitor ask right there when the owner allows it, saying first that the question is public and the owner pays', async () => {
    state.visitorAsks = true;
    const box = section(await share(), 'shp-ask');
    expect(box).toContain('<p class="pub-fine">不用登录就能问它：问题会公开发布，回答的费用由 王税务 承担。登录后还可以私密提问。</p>');
    expect(box).toContain(`${t.posts.visitorAsk.badge}</span>`);
    expect(box).toContain('<div class="ui-note is-info">');
    expect(box).toContain('你的问题会以「一位访客」的名义公开发布，所有人可见；审核通过后由 个税顾问 回答，费用由发布者承担。');
    expect(box).toMatch(/<textarea class="ui-input" id="[^"]+" rows="3" placeholder="向 个税顾问 提问…"/);
    expect(box).toMatch(/<button type="button" class="ui-btn is-primary" disabled="">.*?提问<\/button>/);
    expect(box).toContain('class="workspace-link ui-link" href="/login?returnTo=%2Fs%2Ftax%23ask">或登录后用自己的账号提问');
    /* No 公开帖子 / 私密提问 choice: a visitor's question is always public. */
    expect(box).not.toContain('role="radiogroup" aria-label="谁能看到"');
    /* Signed in, the ask box as before. */
    state.user = { id: '00000000-0000-4000-8000-0000000000d1' };
    const signedIn = await share();
    expect(signedIn).not.toContain(t.posts.visitorAsk.badge);
    expectBox(signedIn);
  });

  it('leaves out what a Ree without sources or answers does not have', async () => {
    state.sparse = true;
    const html = await share();
    const box = section(html, 'shp-ask');
    expect(box).toContain('<p class="pub-fine">知识还在准备中，就绪后就能提问。</p>');
    expect(box).not.toContain('ask-box');
    expect(html).toContain('<span class="ui-badge is-warn">');
    expect(html).not.toContain('一个真实的问答');
    expect(html).not.toContain('可以这样问它');
    expect(html).not.toContain('它的回答从哪里来');
    expect(html).not.toContain('大家问过的');
    expect(html).not.toContain('href="#ask"');
  });
});

/** Where the dark foot starts. */
function html0(html: string) {
  return html.indexOf('<section class="shp-foot"');
}

describe('the share page in the product style', () => {
  it('leads with the product photo and name, then its features and specs, then the same box and the foot', async () => {
    state.product = { cover: 'ree-covers/00000000-0000-4000-8000-0000000000b1/cover.webp' };
    const html = await share();
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain('<p class="shp-eyebrow">个人所得税申报工具</p><h1 id="shp-name">个税 App</h1>');
    /* The Ree beside its creator, who makes it, its website. */
    expect(html).toMatch(/<b>个税顾问<\/b>由 王税务 创建/);
    expect(html).toContain('<p class="pub-fine">国家税务总局 出品</p>');
    expect(html).toMatch(/href="https:\/\/etax\.example\.test" class="ui-btn is-secondary" target="_blank" rel="noopener noreferrer nofollow">.*?产品官网<\/a>/);
    /* The photo takes the hero; the page stays on the product, without picks or sources. */
    expect(html).toContain('<div class="shp-photo" role="img" aria-label="个税 App 产品图"><img src="/media/ree-covers/00000000-0000-4000-8000-0000000000b1/cover.webp" alt=""/>');
    expect(html).not.toContain('一个真实的问答');
    expect(html).not.toContain('id="shp-picks"');
    expect(html).not.toContain('id="shp-knows"');
    expect(html).not.toContain('年度汇算什么时候办？');
    /* 主要功能 with 问问这个, 规格参数, both before the box. */
    const features = html.indexOf('id="shp-features"');
    const specs = html.indexOf('id="shp-specs"');
    expect(features).toBeGreaterThan(0);
    expect(specs).toBeGreaterThan(features);
    expect(html.indexOf('id="shp-ask"')).toBeGreaterThan(specs);
    expect(html).toContain('<i aria-hidden="true">01</i><h3>专项附加扣除</h3><p>子女教育、住房租金等七项。</p>');
    expect(section(html, 'shp-features').match(/>问问这个</g)).toHaveLength(2);
    expect(html).toContain('<dt>平台</dt><dd>iOS、Android</dd>');
    expect(html).toContain('由 王税务 整理。表里没有的，直接问 个税顾问。');
    expectBox(html);
    expect(html.indexOf('id="shp-last"')).toBeGreaterThan(html.indexOf('id="shp-ask"'));
  });

  it('shows its default cover as the photo when it has none', async () => {
    state.product = { cover: null };
    const html = await share();
    expect(html).toContain('<div class="shp-photo" role="img" aria-label="个税 App 产品图"><span class="default-cover');
    expect(html).not.toContain('一个真实的问答');
    expect(html).toContain('id="shp-features"');
  });

  it('is the default page for every Ree that did not pick it', async () => {
    const html = await share();
    expect(html).not.toContain('shp-photo');
    expect(html).not.toContain('id="shp-features"');
    expect(html).not.toContain('id="shp-specs"');
  });
});

describe('the Ree page', () => {
  it('has one h1, the profile\'s name, and no ?from= in its links (GSC review 2026-11, A2 / A12)', () => {
    for (const html of [reePage(), reePage('00000000-0000-4000-8000-0000000000d1')]) {
      expect(html.match(/<h1\b/g)).toHaveLength(1);
      expect(html).toMatch(/<h1\b[^>]*>个税顾问<\/h1>/);
      expect(html).not.toContain('from=');
      expect(html).not.toContain('from%3D');
    }
  });

  it('lists answered posts as cards under the box, and the bar goes to the box', () => {
    const html = reePage('00000000-0000-4000-8000-0000000000d1');
    expectPostsAndBox(html);
    expect(html.indexOf('id="ask"')).toBeLessThan(html.indexOf('role="tablist"'));
    expect(html).toContain(`</svg>${t.reePage.ask}</button>`);
    /* The bar cannot be reached until it shows. */
    expect(html).toMatch(/<div class="thinbar" inert="">/);
    /* Design v47: no 发帖问它 and no second ask button in the price card. */
    expect(html).not.toContain('compose=public');
    expect(html).not.toContain(`</svg>${t.posts.ask.jump}</button>`);
  });

  it('shows a visitor only the way to the box, 登录后提问, and asks them to sign in to save or post', () => {
    const html = reePage();
    expect(html).toContain('class="ui-card pcard"');
    expect(html).toContain('<section id="ask" class="reepg-ask" aria-label="向 个税顾问 提问">');
    expect(html).toContain('class="reepg-askout"');
    expect(html).toContain('问 个税顾问 一个问题');
    expect(html).not.toContain('placeholder="向 个税顾问 提问…"');
    expect(html).toContain(`href="/login?returnTo=${encodeURIComponent('/r/tax#ask')}"`);
    expect(html).toContain('登录后提问');
    expect(html).toContain('aria-label="登录后收藏 个税顾问"');
    expect(html).toContain(`href="/login?returnTo=${encodeURIComponent('/r/tax#comments')}"`);
    expect(html).not.toContain('reepg-owner');
  });

  it('shows the questions it answered before the tabs: h3s under one h2, a plain link to each post (GSC review 2026-11, B8)', () => {
    const html = reePage();
    const start = html.indexOf('reepg-examples"');
    const section = html.slice(start, html.indexOf('</section>', start));
    expect(start).toBeGreaterThan(0);
    expect(start).toBeLessThan(html.indexOf('role="tablist"'));
    expect(section).toContain('>已回答的问题</h2>');
    expect(section).toContain('<h3>年度汇算什么时候办？</h3>');
    expect(section).toContain('title="个人所得税法实施条例">[1]</span>');
    expect(section).toContain(`href="/zh/p/${post.id}"`);
    expect(section).not.toMatch(/href="[^"]*\?/);
  });

  it('shows no section, number or empty state for what a new Ree does not have', () => {
    const html = reePage(undefined, { sparse: true });
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).not.toContain('reepg-examples');
    expect(html).not.toContain(t.discover.public.answers);
    expect(html).not.toContain(t.discover.public.rating);
    expect(html).not.toContain(`<dt>${t.discover.public.qa.count}</dt>`);
    expect(html).not.toMatch(/<small>0<\/small>/);
    expect(html).toContain(`<b>3</b><span>${t.reePage.figures.sources}</span>`);
    expect(html.match(/class="ui-stat-tile"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="向 个税顾问 提问"');
  });

  it('keeps all three tabs in the HTML, the others hidden', () => {
    const html = reePage();
    expect(html.match(/<div hidden=""/g)).toHaveLength(2);
    expect(html).toContain('id="comments"');
    expect(html).toContain('id="author-profile"');
  });

  it('gives only the owner 置顶 and 隐藏 on its answer and the way to manage it, and no save button', () => {
    const html = reePage(ree.ownerId);
    expect(html).toContain('class="reepg-owner-row"');
    expect(html).toContain('取消置顶');
    for (const page of ['settings', 'knowledge', 'statistics', 'preview']) expect(html).toContain(`href="/rees/${ree.id}/${page}"`);
    expect(html).not.toContain('收藏 Ree：个税顾问');
    const other = reePage('00000000-0000-4000-8000-0000000000d1');
    expect(other).not.toContain('reepg-owner');
    expect(other).not.toContain('href="/rees/');
    expect(other).toContain('收藏 Ree：个税顾问');
  });

  it('shows how many sources of each kind it has, never their titles', () => {
    const html = wrap(
      createElement(ReeView, {
        ree, tab: 'intro', related: null, author: null, comments: null, posts: null, now: 0, mix: [{ kind: 'document', count: 2 }, { kind: 'page', count: 1 }],
      }),
    );
    expect(html).toContain('<li>文档 2</li>');
    expect(html).not.toContain('个人所得税法实施条例');
  });

  it('tells a visitor only that it has ready sources', () => {
    const html = wrap(createElement(ReeView, { ree, tab: 'qa', related: null, author: null, comments: null, posts: null, now: 0, figures: { ...previewFigures, state: 'published', knowledge: null } }));
    expect(html).toContain('知识已就绪');
    expect(html).not.toMatch(/就绪 · \d+ 个/);
  });

  it('says 知识已就绪 only when every live source is ready', () => {
    const badge = (knowledge: { total: number; ready: number; processing: number; failed: number }) =>
      wrap(createElement(ReeView, { ree, tab: 'qa', related: null, author: null, comments: null, posts: null, now: 0, figures: { ...previewFigures, state: 'published', knowledge } }));
    expect(badge({ total: 3, ready: 3, processing: 0, failed: 0 })).toContain('知识已就绪');
    const busy = badge({ total: 3, ready: 1, processing: 2, failed: 0 });
    expect(busy).not.toContain('知识已就绪');
    expect(busy).toContain('1 / 3 就绪 · 2 个处理中');
    const bad = badge({ total: 3, ready: 1, processing: 1, failed: 1 });
    expect(bad).not.toContain('知识已就绪');
    expect(bad).toContain('1 / 3 就绪 · 1 个失败');
  });

  it('has nothing to press in the owner’s preview', () => {
    const html = wrap(createElement(ReeView, { ree, tab: 'qa', viewerId: ree.ownerId, related: null, author: null, comments: null, posts: null, now: 0, preview: { coverSrc: null } }));
    for (const part of ['thinbar', 'reepg-owner', 'reepg-acts', '<textarea', 'compose=']) expect(html, part).not.toContain(part);
    expect(html).toContain(t.discover.public.qa.previewNote);
  });
});

const previewFigures = { askedThisWeek: 0, characters: 0, createdAt: new Date(0), knowledge: { total: 12, ready: 12, processing: 0, failed: 0 }, state: 'private' as const };

describe('the owner’s preview', () => {
  it('draws design v47 prev-saved: four figures, 仅自己, the note under the tabs and one side card with a dead ask button', async () => {
    const { ReePreview } = await import('@/components/ree-page/ree-preview');
    const html = wrap(createElement(ReePreview, { saved: { ...ree, answers: 0, positiveRate: null }, tab: 'qa', now: 0, mix: [], figures: previewFigures }), 'preview');
    expect(html.match(/class="ui-stat-tile"/g)).toHaveLength(4);
    expect(html).toContain('<b>—</b><span>有帮助</span>');
    expect(html).toContain('仅自己');
    expect(html).not.toContain('reepg-ask');
    expect(html.indexOf(t.discover.public.qa.previewNote)).toBeGreaterThan(html.indexOf('role="tablist"'));
    const side = html.slice(html.indexOf('<aside'));
    expect(side.match(/<section/g)).toHaveLength(1);
    expect(side).toContain('知识已就绪 · 12 个来源');
    expect(side.indexOf('知识已就绪')).toBeLessThan(side.indexOf('基本费'));
    expect(side.indexOf('每次回答')).toBeLessThan(side.indexOf('向它提问'));
    expect(side).toMatch(/<button[^>]*disabled[^>]*>.*向它提问/);
    expect(side.indexOf('向它提问')).toBeLessThan(side.indexOf('只根据作者给的知识回答'));
  });

  it('is the Ree page with nothing to press, under 「← name / 预览」 and what it shows', async () => {
    const { ReePreview } = await import('@/components/ree-page/ree-preview');
    const html = wrap(createElement(ReePreview, { saved: ree, tab: 'qa', now: 0, mix: [], figures: previewFigures }), 'preview');
    const crumb = html.slice(html.indexOf('<p class="rpv-crumb">'));
    expect(crumb).toMatch(/^<p class="rpv-crumb"><a [^>]*href="\/rees\/[^"]+\/settings">/);
    expect(crumb).toMatch(/<\/svg>个税顾问<span class="workspace-link-progress"[^>]*><\/span><\/a><span aria-current="page"> \/ 预览<\/span><\/p>/);
    expect(html).toContain(t.reeSetup.settings.previewNote);
    expect(html).toContain(`${t.reeSetup.settings.backToSettings}<span class="workspace-link-progress"`);
    expect(html).toContain(t.discover.public.qa.previewNote);
    for (const part of ['reepg-owner', '<textarea', 'compose=']) expect(html, part).not.toContain(part);
  });

  it('shows only the note while the settings form is read', async () => {
    const { ReePreview } = await import('@/components/ree-page/ree-preview');
    const html = wrap(createElement(ReePreview, { saved: ree, draftId: '00000000-0000-4000-8000-0000000000e1', tab: 'qa', now: 0, mix: [], figures: previewFigures }), 'preview');
    expect(html).toContain(t.reeSetup.settings.draftPreviewLoading);
    expect(html).not.toContain(t.discover.public.qa.previewNote);
  });
});

describe('the Ree page route', () => {
  const props = { params: Promise.resolve({ slug: 'tax' }), searchParams: Promise.resolve({}) };

  it('opens its description with the first answered question, then what the Ree covers', async () => {
    const meta = await reeRoute.generateMetadata(props);
    expect(meta.description).toBe('年度汇算什么时候办？每年 3 月 1 日至 6 月 30 日。个人所得税和年度汇算。');
    expect(meta.title).toBe('个税顾问 — 据此资料作答，附出处');
    /* An answered question to show: nothing asks a search engine to leave the page out. */
    expect(meta.robots).toBeUndefined();
  });

  it('asks search engines to leave out a page with no answered question, and still follow its links', async () => {
    state.sparse = true;
    const meta = await reeRoute.generateMetadata(props);
    expect(meta.robots).toEqual({ index: false, follow: true });
    /* The page is the same page: its own canonical, title and description. */
    expect(String(meta.alternates?.canonical)).toMatch(/\/r\/tax$/);
    expect(meta.title).toBe('个税顾问 — 据此资料作答，附出处');
    state.sparse = false;
    expect((await reeRoute.generateMetadata(props)).robots).toBeUndefined();
  });

  it('keeps the Ree\'s own description when nothing is answered', async () => {
    state.sparse = true;
    expect((await reeRoute.generateMetadata(props)).description).toBe('个人所得税和年度汇算。');
  });

  it('hands the page its answered questions, rendered on the server', async () => {
    type Page = ReactElement<{ children: [unknown, ReactElement<{ children: ReactElement<{ examples: ReactElement }> }>] }>;
    const examplesOf = (element: unknown) => (element as Page).props.children[1].props.children.props.examples;
    const examples = examplesOf(await reeRoute.default(props));
    expect(renderToStaticMarkup(examples)).toContain('>年度汇算什么时候办？</h3>');
    state.sparse = true;
    expect(renderToStaticMarkup(examplesOf(await reeRoute.default(props)))).toBe('');
  });
});

describe('一起问前 3 个 Ree', () => {
  it('opens the composer\'s 私密提问 with the Rees chosen and the question written', async () => {
    const { RoundtableEntry, roundtableHref } = await import('@/components/discover/roundtable-entry');
    /* No route renders it at present, so no route sends its messages: all of them here. */
    const wrap = (element: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t, children: element }));
    const rees = [{ id: 'a1', name: 'A', price: 20, avatarBlob: null, color: 'default' }, { id: 'b2', name: 'B', price: 50, avatarBlob: null, color: 'default' }];
    const href = roundtableHref('租房扣除？', ['a1', 'b2']);
    expect(href).toBe(`/?compose=private&rees=a1%2Cb2&ask=${encodeURIComponent('租房扣除？')}`);
    /* WorkspaceLink puts the language in front: /zh?compose=… */
    expect(wrap(createElement(RoundtableEntry, { question: '租房扣除？', rees, signedIn: true }))).toContain(`href="/zh${href.slice(1).replace(/&/g, '&amp;')}"`);
    expect(wrap(createElement(RoundtableEntry, { question: '租房扣除？', rees, signedIn: false }))).toContain(`href="/login?returnTo=${encodeURIComponent(href)}"`);
  });
});

describe('试问', () => {
  it('shows each try as a question with its answer card, not a chat', async () => {
    const { ReeTry } = await import('@/components/rees/ree-try');
    const tried: PostView = { ...post, visibility: 'private', author: { kind: 'user', name: '王税务', avatar: null, mine: true }, answers: [{ ...post.answers[0]!, cost: 20 }] };
    const html = wrap(createElement(ReeTry, { ree: { id: ree.id, name: ree.name, avatarBlob: null, color: 'default', sampleQuestions: ree.sampleQuestions }, readiness: { ready: 3, processing: 0 }, initial: [tried] }), 'chat');
    expect(html).toContain('试问「个税顾问」');
    expect(html).toContain('class="rtry-i"');
    /* The shared answer parts (components/content), with what it cost under the Ree's name. */
    expect(html).toContain('class="ans"');
    expect(html).toContain('class="ans-body');
    expect(html).toContain('<small>20 credits</small>');
    expect(html).toContain(`href="/zh/p/${post.id}"`);
    expect(html).not.toContain('rounded-br-md');
    expect(html).not.toContain('message-head');
  });
});
