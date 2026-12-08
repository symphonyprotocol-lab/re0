/**
 * v48's ways to an answer for a post no Ree has answered: the unanswered
 * card's actions in Explore (建一个讲这个的 Ree, 我的 Ree 能答, 有答案时通知我),
 * the notice a follower gets, and the post page's suggested Rees.
 */
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import type { PostView } from '@/lib/domain/post';
import { groupOf } from '@/lib/domain/notice-groups';

vi.mock('next/navigation', () => ({ usePathname: () => '/zh/explore', useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { UnansweredActions, MineBody, mineReply, followError } = await import('@/components/explore/unanswered-actions');
const { PostsFeed } = await import('@/components/explore/posts-feed');
const { NoticesTab } = await import('@/components/settings/notices-tab');
const { SuggestedRail, SuggestedRees, SuggestedRows } = await import('@/components/post-page/suggested-rees');

const NOW = Date.parse('2026-12-08T12:00:00Z');
const none = () => {};

function html(node: ReactNode, locale: 'zh' | 'en' = 'zh'): string {
  return renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: node })).replace(/<span class="workspace-link-progress"[^>]*><\/span>/g, '');
}

const post = (over: Partial<PostView> = {}): PostView => ({
  id: '00000000-0000-4000-8000-000000000001', visibility: 'public', title: null, pinned: false, archived: false, publishedCopyId: null, question: 'How many days does a PADI course take in Phuket?', detail: '', lang: 'en', category: null,
  author: { kind: 'user', name: 'Grace Liu', avatar: null, mine: false }, status: 'published', answerState: 'done', answered: 0, candidates: 3, skipped: 3, helpful: 0, voted: false, saved: false, following: false,
  createdAt: '2026-12-08T09:00:00Z', answers: [], summary: null, summaryStale: false, summaryRewriteFree: false, hiddenBy: null, quote: null, quotes: 0, images: [], channels: [],
  followupCount: 0, followups: [], followupCandidates: [], followupBlocked: null, followupAiOnly: false, paidRequests: [], spent: null, aiAnswer: null, deleted: false, ...over,
});

const actions = (view: PostView, { signedIn = true, hasRees = true, locale = 'zh' as 'zh' | 'en' } = {}) => html(createElement(UnansweredActions, { post: view, signedIn, hasRees, onFollow: none }), locale);

describe('the unanswered card’s actions', () => {
  it('offers all three, as v48 has them, to a signed-in reader with a public Ree, in zh and en', () => {
    for (const locale of ['zh', 'en'] as const) {
      const x = messages(locale).explore;
      const out = actions(post(), { locale });
      expect(out.indexOf(x.buildForIt)).toBeLessThan(out.indexOf(x.myReeCan));
      expect(out.indexOf(x.myReeCan)).toBeLessThan(out.indexOf(x.follow));
      expect(out).toContain('href="/rees/new"');
      expect(out).toMatch(/aria-pressed="false"[^>]*>.*有答案时通知我|aria-pressed="false"[^>]*>.*Notify me/);
    }
  });

  it('keeps the design’s one label for a reader who follows it, pressed', () => {
    const x = messages('zh').explore;
    const on = actions(post({ following: true }));
    expect(on).toMatch(/aria-pressed="true"[^>]*>.*有答案时通知我/);
    expect(on.match(new RegExp(x.follow, 'g'))).toHaveLength(1);
    expect(actions(post({ following: false }))).toMatch(/aria-pressed="false"[^>]*>.*有答案时通知我/);
  });

  it('leaves 我的 Ree 能答 out without a public Ree, on RE0’s examples and visitors’ questions, and signed out', () => {
    const x = messages('zh').explore;
    expect(actions(post(), { hasRees: false })).not.toContain(x.myReeCan);
    expect(actions(post({ author: { kind: 'example' } }))).not.toContain(x.myReeCan);
    expect(actions(post({ author: { kind: 'visitor' } }))).not.toContain(x.myReeCan);
    const out = actions(post(), { signedIn: false });
    expect(out).not.toContain(x.myReeCan);
    /* Signed out, 有答案时通知我 and 建一个 lead to signing in. */
    expect(out).toMatch(/href="\/login\?returnTo=%2Fp%2F00000000-0000-4000-8000-000000000001"><svg[^]*?<\/svg>有答案时通知我<\/a>/);
    expect(out).toContain(`href="/login?returnTo=${encodeURIComponent('/rees/new')}"`);
  });

  it('offers its author neither to follow nor to offer a Ree on their own post', () => {
    const x = messages('zh').explore;
    const own = actions(post({ author: { kind: 'user', name: 'Me', avatar: null, mine: true } }));
    expect(own).not.toContain(x.follow);
    expect(own).not.toContain(x.myReeCan);
    expect(own).toContain(x.buildForIt);
  });

  it('draws the card with them in place of the foot, the AI’s answer shown when there is one', () => {
    const x = messages('zh').explore;
    const feed = (view: PostView) => html(createElement(PostsFeed, { tab: 'unanswered', q: null, initial: { items: [view], next: null }, now: NOW, signedIn: true, hasRees: true, empty: null }));
    const empty = feed(post());
    expect(empty).toContain(x.noAnswerYet);
    expect(empty).toContain(x.myReeCan);
    /* The design's card: the actions in place of the foot. */
    expect(empty).not.toContain('pcard-foot');
    const withAi = feed(post({ aiAnswer: { id: 'ai1', state: 'answered', text: 'About three days.', truncated: false, vote: null, cost: 0, retry: false, folded: false, mine: false, review: 'passed', private: false } }));
    expect(withAi).toContain('About three days.');
    expect(withAi).toContain(x.follow);
    /* With the AI's answer, its foot (有帮助, 收藏, 分享) stays, under the actions. */
    expect(withAi.indexOf('xpl-pc-acts')).toBeLessThan(withAi.indexOf('pcard-foot'));
    expect(withAi).toContain(messages('zh').posts.card.share);
    /* An answered card keeps its foot. */
    const answered = feed(post({ answered: 1, answers: [{ id: 'a1', reeId: 'r1', reeSlug: 'dive', reeName: 'Dive desk', reeAvatar: null, reeColor: 'default', ownerName: 'O', price: 20, official: false, similarity: 0.8, state: 'answered', text: 'Three days.', truncated: false, citations: [], helpful: 0, voted: false, pinned: false, paid: false, unhelpful: 0, unvoted: false, cost: null }] }));
    expect(answered).not.toContain(x.follow);
  });
});

describe('我的 Ree 能答’s list', () => {
  const words = messages('zh').explore.mineErrors;
  const body = (rees: Parameters<typeof MineBody>[0]['rees'], locale: 'zh' | 'en' = 'zh') => html(createElement(MineBody, { rees, busy: false, onRetry: none, onOffer: none }), locale);

  it('says why there is nothing to pick when the post no longer waits (404), not that the reader has no Rees', () => {
    const x = messages('zh').explore;
    expect(mineReply({ ok: false, status: 404, reply: { error: 'not_found' } }, words)).toEqual({ error: 'not_found' });
    expect(mineReply({ ok: false, status: 409, reply: { error: 'answered' } }, words)).toEqual({ error: 'answered' });
    expect(mineReply({ ok: false, status: 409, reply: { error: 'own' } }, words)).toEqual({ error: 'own' });
    expect(mineReply({ ok: false, status: 500, reply: {} }, words)).toEqual({ error: 'failed' });
    expect(mineReply({ ok: false, status: 0, reply: {} }, words)).toEqual({ error: 'failed' });
    expect(mineReply({ ok: true, status: 200, reply: { rees: [] } }, words)).toEqual([]);
    const gone = body({ error: 'not_found' });
    expect(gone).toContain(words.not_found);
    expect(gone).not.toContain(x.mineEmpty);
    expect(body({ error: 'answered' })).toContain(words.answered);
    expect(body({ error: 'answered' }, 'en')).toContain(messages('en').explore.mineErrors.answered);
    expect(body({ error: 'failed' })).toContain(messages('zh').common.actions.retry);
    expect(body([])).toContain(x.mineEmpty);
  });

  it('says why a follow was refused: answered, or (404) gone, in the panel’s words; anything else is the generic line', () => {
    for (const locale of ['zh', 'en'] as const) {
      const x = messages(locale).explore;
      expect(followError(409, { error: 'answered' }, x)).toBe(x.followAnswered);
      expect(followError(404, { error: 'not_found' }, x)).toBe(x.mineErrors.not_found);
      expect(followError(404, {}, x)).toBe(x.mineErrors.not_found);
      expect(followError(500, {}, x)).toBeNull();
      expect(followError(0, {}, x)).toBeNull();
    }
  });

  it('lists the reader’s Rees, those that cannot offer disabled with why', () => {
    const x = messages('zh').explore;
    const out = body([
      { reeId: 'r1', reeSlug: 'a', reeName: 'Dive desk', reeAvatar: null, reeColor: 'default', paid: true, state: 'ok' },
      { reeId: 'r2', reeSlug: 'b', reeName: 'Old notes', reeAvatar: null, reeColor: 'default', paid: false, state: 'asked' },
    ]);
    expect(out).toContain(x.minePaid);
    expect(out).toMatch(new RegExp(`disabled=""[^>]*>.*Old notes.*${x.mineState.asked}`));
  });
});

describe('the follower’s notice', () => {
  it('is in 帖子, names the Ree and the post, and links to its answers, in zh and en', () => {
    expect(groupOf('post_follow_answered')).toBe('posts');
    const item = { id: 'n1', kind: 'post_follow_answered', text: '', params: { question: 'PADI in Phuket?', ree: 'Dive desk' }, refId: '00000000-0000-4000-8000-000000000001', readAt: null, createdAt: '2026-12-08T10:00:00.000Z' };
    const zh = html(createElement(NoticesTab, { items: [item], total: 1, page: 1, size: 20, unread: 1, now: NOW }));
    expect(zh).toContain('你关注的帖子「PADI in Phuket?」有 Ree 回答了：Dive desk。');
    expect(zh).toContain('href="/zh/p/00000000-0000-4000-8000-000000000001#answers"');
    const en = html(createElement(NoticesTab, { items: [item], total: 1, page: 1, size: 20, unread: 1, now: NOW }), 'en');
    expect(en).toContain('Dive desk answered “PADI in Phuket?”, a post you asked to hear about.');
  });

  it('tells an author a Ree offers to answer, in 帖子, linking to the post, in zh and en', () => {
    expect(groupOf('post_ree_offer')).toBe('posts');
    const item = { id: 'n2', kind: 'post_ree_offer', text: '', params: { question: 'PADI in Phuket?', ree: 'Dive desk' }, refId: '00000000-0000-4000-8000-000000000001', readAt: null, createdAt: '2026-12-08T10:00:00.000Z' };
    const zh = html(createElement(NoticesTab, { items: [item], total: 1, page: 1, size: 20, unread: 1, now: NOW }));
    expect(zh).toContain('Dive desk 想回答你的帖子「PADI in Phuket?」，等你确认；确认前不扣 credits。');
    expect(zh).toContain('href="/zh/p/00000000-0000-4000-8000-000000000001"');
    const en = html(createElement(NoticesTab, { items: [item], total: 1, page: 1, size: 20, unread: 1, now: NOW }), 'en');
    expect(en).toContain('Dive desk offers to answer your post “PADI in Phuket?”. Nothing is charged unless you agree.');
  });
});

describe('这些 Ree 可能知道', () => {
  it('shows the shapes of rows while the suggestions load, in the guide and the rail', () => {
    const loading = html(createElement(SuggestedRees, { postId: '00000000-0000-4000-8000-000000000002', busy: () => false, onAsk: none }));
    expect(loading).toContain('这些 Ree 可能知道');
    expect(loading).toContain('aria-busy="true"');
    expect(loading.match(/ui-skeleton is-person is-row/g)).toHaveLength(2);
    const rail = html(createElement(SuggestedRail, { postId: '00000000-0000-4000-8000-000000000002' }));
    expect(rail).toContain('ui-skeleton is-person is-row');
    expect(rail).not.toContain('postpg-rel-none');
  });

  it('names each Ree, whose it is, and asks it at its price, in zh and en', () => {
    const rees = [
      { reeId: 'r1', reeSlug: 'dive-desk', reeName: 'Dive desk', reeAvatar: null, reeColor: 'default', ownerName: 'Mia', price: 20, paid: false },
      { reeId: 'r2', reeSlug: 'phuket', reeName: 'Phuket notes', reeAvatar: null, reeColor: 'sage', ownerName: 'Tom', price: 35, paid: true },
    ];
    const zh = html(createElement(SuggestedRows, { rees, busy: (id: string) => id === 'r2', onAsk: none }));
    expect(zh).toContain('这些 Ree 可能知道');
    expect(zh).toContain('href="/zh/r/dive-desk"');
    expect(zh).toContain('<small>Mia</small>');
    expect(zh).toContain('请它回答 · 20 credits');
    expect(zh).toMatch(/disabled=""[^>]*>请它回答 · 35 credits/);
    const en = html(createElement(SuggestedRows, { rees, busy: () => false, onAsk: none }), 'en');
    expect(en).toContain('These Rees might know');
    expect(en).toContain('Ask it · 35 credits');
    expect(html(createElement(SuggestedRows, { rees: [], busy: () => false, onAsk: none }))).toBe('');
  });
});
