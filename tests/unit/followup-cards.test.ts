/**
 * The follow-up thread (mock-up v47 follow, fu-st and folds): every round
 * is a bubble; in a long thread anyone else's is a short card under
 * 「n 条追问」, two answers until it is opened. A refused round's AI answer
 * is still its asker's, and a round whose price its asker turned down says
 * only that.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import { fill } from '@/i18n/format';
import { AI_ANSWER_FEE, type AiAnswerView, type FollowupView, type PostAnswerView, type PostView } from '@/lib/domain/post';

vi.mock('next/navigation', () => ({ usePathname: () => '/p/x', useRouter: () => ({ refresh: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { PostView: PostPageView } = await import('@/components/post-page/post-view');

const zh = messages('zh');
const f = zh.posts.followups;
const now = Date.parse('2026-11-20T01:00:00Z');
const page = (post: PostView) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t: zh, children: createElement(PostPageView, { initial: post, viewerId: 'me', now }) }));

const answer = (id: string, name: string, text: string): PostAnswerView => ({
  id, reeId: `r-${id}`, reeSlug: id, reeName: name, reeAvatar: null, reeColor: 'default', ownerName: 'Owner', price: 20, official: false, similarity: null, state: 'answered',
  text, truncated: false, citations: [], helpful: 0, voted: false, pinned: false, paid: false, unhelpful: 0, unvoted: false, cost: null,
});
const ai: AiAnswerView = { id: 'ai1', state: 'answered', text: '一般以书面约定为准。', truncated: false, vote: null, cost: AI_ANSWER_FEE, retry: false, folded: false, mine: true, review: null, private: false };
const round = (o: Partial<FollowupView> & { id: string; question: string }): FollowupView => ({
  author: { name: '林夏', avatar: null, poster: true, mine: true }, mentions: [], status: 'published', hiddenBy: null, answerState: 'done',
  candidates: 1, skipped: 0, createdAt: '2026-11-20T00:30:00.000Z', answers: [], awaiting: 0, paidRequests: [], declined: [], spent: null, aiAnswer: null, aiOnly: false,
  ...o,
});
const someone = { name: 'Mei', avatar: null, poster: false, mine: false };
const base: PostView = {
  id: '00000000-0000-4000-8000-000000000001', visibility: 'public', title: null, pinned: false, archived: false, publishedCopyId: null, question: '试用期能延长吗？', detail: '', lang: 'zh', category: null,
  author: { kind: 'user', name: '林夏', avatar: null, mine: true }, status: 'published', answerState: 'done', answered: 1, candidates: 1, skipped: 0,
  helpful: 0, voted: false, saved: false, following: false, createdAt: '2026-11-20T00:00:00.000Z', answers: [answer('a0', '社保顾问', '可以延长。')],
  summary: null, summaryStale: false, summaryRewriteFree: false, hiddenBy: null, quote: null, quotes: 0, images: [], channels: [], paidRequests: [], spent: null,
  aiAnswer: null, followupCount: 0, followups: [], followupCandidates: [], followupBlocked: null, followupAiOnly: false, deleted: false,
};
const CARD = 'class="thread-card"';

describe('the follow-up thread', () => {
  it('draws every round of a short thread as a bubble, whoever asked, with no count over them', () => {
    const html = page({ ...base, followupCount: 2, followups: [round({ id: 'f1', question: '口头通知算数吗？', answers: [answer('a1', '社保顾问', '要书面通知。')] }), round({ id: 'f2', author: someone, question: '兼职也有试用期吗？', answers: [answer('a2', '社保顾问', '有。')] })] });
    expect(html.split('class="postpg-fu-q"').length - 1).toBe(2);
    expect(html).not.toContain(CARD);
    expect(html).not.toContain(fill(f.heading, { n: '2' }));
  });

  it('gives every round of a public post 没帮助 and 引用, as the first (mock-up v47 #qa-follow, #qa-mine; the 2026-12-07 audit)', () => {
    const html = page({ ...base, followupCount: 1, followups: [round({ id: 'f1', question: '口头通知算数吗？', answers: [answer('a1', '社保顾问', '要书面通知。')] })] });
    const w = zh.postPage;
    expect(html.split(`>${w.unhelpful}<`).length - 1).toBe(2);
    expect(html.split(`>${w.quote}<`).length - 1).toBe(2);
    expect(html).toContain('qa=a1');
  });

  it('counts a long thread and makes anyone else’s rounds in it cards: who, the round, the question and its answers in brief', () => {
    /* Past FOLLOWUP_FOLD_HEAD + FOLLOWUP_FOLD_TAIL (2 + 3) rounds, as in v47 folds. */
    const theirs = Array.from({ length: 5 }, (_, i) => round({ id: `g${i}`, author: someone, question: `问题 ${i}`, answers: [answer(`b${i}`, '社保顾问', '有 [1]。')] }));
    const html = page({ ...base, followupCount: 6, followups: [round({ id: 'f1', question: '口头通知算数吗？' }), ...theirs] });
    expect(html).toContain(fill(f.heading, { n: '6' }));
    /* The viewer's own stays a bubble; the folded middle is not drawn until opened. */
    expect(html.split('class="postpg-fu-q"').length - 1).toBe(1);
    expect(html.split(CARD).length - 1).toBe(4);
    expect(html).toContain(fill(f.more.one, { n: '1' }));
    expect(html).toContain(`${f.someone} · ${fill(f.round, { n: '3' })}`);
    /* The brief answer drops its source numbers. */
    expect(html).toMatch(/<b>社保顾问<\/b>有。/);
    /* Anyone else's question is never named by its asker. */
    expect(html).not.toContain('Mei');
  });

  it('shows two answers on a card until it is opened', () => {
    const answers = [answer('c1', '甲', '一。'), answer('c2', '乙', '二。'), answer('c3', '丙', '三。')];
    const rounds = Array.from({ length: 6 }, (_, i) => round({ id: `h${i}`, author: someone, question: `问题 ${i}`, answers: i === 0 ? answers : [] }));
    const html = page({ ...base, followupCount: 6, followups: rounds });
    expect(html).toContain('一。');
    expect(html).toContain('二。');
    expect(html).not.toContain('三。');
    expect(html).toContain(fill(f.moreAnswers.one, { n: '1' }));
  });

  it('says only that its asker turned the price down, not that the Ree had nothing', () => {
    const html = page({ ...base, followupCount: 1, followups: [round({ id: 'f1', question: '能帮我看合同吗？', mentions: [{ reeId: 'r-x', reeName: '律师' }], skipped: 1, declined: ['律师'] })] });
    expect(html).toContain(fill(f.declined, { names: '律师' }));
    expect(html).not.toContain(f.mentionNoAnswer);
    expect(html).not.toContain(f.noAnswerMine);
  });

  it('shows the asker a refused round’s AI answer, as its note says', () => {
    const html = page({ ...base, followupCount: 1, followups: [round({ id: 'f1', question: '（含广告的追问）', status: 'rejected', aiAnswer: ai })] });
    expect(html).toContain(f.rejectedAi);
    expect(html).toContain('一般以书面约定为准。');
  });
});
