/** A post's page, apart from how it looks (components/post-page/rules.ts). */
import { describe, expect, it } from 'vitest';
import { AI_WAIT_MS, followupToken, isSettled, listedRounds, shownState, threadOf, unfoldFor, withAi, withRequests, withVote } from '@/components/post-page/rules';
import type { AiAnswerView, FollowupView, PaidRequestView, PostAnswerView, PostView } from '@/lib/domain/post';

const AT = '2026-12-01T00:00:00.000Z';
const start = Date.parse(AT);
const later = start + AI_WAIT_MS;

const answer = (id: string, more: Partial<PostAnswerView> = {}): PostAnswerView => ({
  id, reeId: `r-${id}`, reeSlug: id, reeName: id, reeAvatar: null, reeColor: 'default', ownerName: 'Owner', price: 20, official: false, similarity: 0.8, state: 'answered', text: 'x', truncated: false, citations: [], helpful: 2, voted: false, pinned: false, paid: false,
  unhelpful: 1, unvoted: false, cost: null, ...more,
});
const round = (id: string, more: Partial<FollowupView> = {}): FollowupView => ({
  id, author: { name: 'A', avatar: null, poster: false, mine: false }, question: 'q', mentions: [], status: 'published', hiddenBy: null, answerState: 'done', candidates: 1, skipped: 0, createdAt: AT, answers: [], awaiting: 0, paidRequests: [],
  declined: [], spent: null, aiAnswer: null, aiOnly: false, ...more,
});
const ai: AiAnswerView = { id: 'ai', state: 'answered', text: 'x', truncated: false, vote: null, cost: 20, retry: false, folded: false, mine: true, review: 'passed', private: false };
const request = (id: string, more: Partial<PaidRequestView> = {}): PaidRequestView => ({ id, reeId: id, reeSlug: id, reeName: id, reeAvatar: null, reeColor: 'default', ownerName: 'O', similarity: null, mentioned: false, price: 70, state: 'awaiting', ...more });
const post = (more: Partial<PostView> = {}): PostView => ({
  id: 'p', visibility: 'public', title: null, pinned: false, archived: false, publishedCopyId: null, question: 'q', detail: '', lang: 'zh', category: null, author: { kind: 'user', name: 'A', avatar: null, mine: true }, status: 'published',
  answerState: 'done', answered: 1, candidates: 1, skipped: 0, helpful: 5, voted: false, saved: false, following: false, createdAt: AT, answers: [answer('a1')], summary: null, summaryStale: false, summaryRewriteFree: false, hiddenBy: null, quote: null, quotes: 0,
  images: [], channels: [], paidRequests: [], spent: null, aiAnswer: null, followupCount: 0, followups: [], followupCandidates: [], followupBlocked: null, followupAiOnly: false, deleted: false, ...more,
});

describe('whether the page still has to ask for the post', () => {
  it('asks while anything is on its way', () => {
    expect(isSettled(post(), start)).toBe(true);
    for (const more of [
      { status: 'pending' }, { answerState: 'answering' }, { summary: { state: 'running', content: '', sources: [] } }, { paidRequests: [request('q', { state: 'answering' })] }, { aiAnswer: { ...ai, state: 'running' } },
      { followups: [round('f', { status: 'pending' })] }, { followups: [round('f', { answerState: 'answering' })] }, { followups: [round('f', { paidRequests: [request('q', { state: 'answering' })] })] }, { followups: [round('f', { aiAnswer: { ...ai, state: 'running' } })] },
    ] as Partial<PostView>[]) {
      expect(isSettled(post(more), later), JSON.stringify(more)).toBe(false);
    }
    /* Waiting for its author, or over: nothing comes by itself. */
    for (const state of ['awaiting', 'refunded', 'no_answer', 'exhausted'] as const) expect(isSettled(post({ paidRequests: [request('q', { state })] }), start)).toBe(true);
  });

  it('waits a while for the AI answer to the viewer’s own round, and for nobody else’s', () => {
    const none = { answered: 0, answers: [] };
    expect(isSettled(post(none), start)).toBe(false);
    expect(isSettled(post(none), later - 1)).toBe(false);
    expect(isSettled(post(none), later)).toBe(true);
    for (const more of [{ author: { kind: 'user', name: 'A', avatar: null, mine: false } }, { author: { kind: 'visitor' } }, { author: { kind: 'example' } }, { deleted: true }, { status: 'hidden' }, { paidRequests: [request('q')] }, { aiAnswer: ai }] as Partial<PostView>[]) {
      expect(isSettled(post({ ...none, ...more }), start), JSON.stringify(more)).toBe(true);
    }
    const own = { author: { name: 'A', avatar: null, poster: false, mine: true } };
    expect(isSettled(post({ followups: [round('f', own)] }), start)).toBe(false);
    for (const more of [{}, { ...own, awaiting: 1 }, { ...own, answers: [answer('a2')] }, { ...own, status: 'rejected' as const }]) expect(isSettled(post({ followups: [round('f', more)] }), start)).toBe(true);
  });

  it('knows when what the server drew beside it is out of date', () => {
    const before = shownState(post({ followups: [round('f')] }));
    expect(shownState(post({ followups: [round('f')], helpful: 9, saved: true }))).toBe(before);
    for (const more of [{ answered: 2 }, { spent: 20 }, { aiAnswer: ai }, { paidRequests: [request('q')] }, { followups: [round('f', { spent: 20 })] }, { followups: [round('f', { answers: [answer('a2')] })] }, { followups: [round('f', { paidRequests: [request('q')] })] }] as Partial<PostView>[]) {
      expect(shownState(post({ followups: [round('f')], ...more })), JSON.stringify(more)).not.toBe(before);
    }
  });
});

describe('the thread', () => {
  const ids = (list: ReturnType<typeof listedRounds>) => list.map((entry) => ('fold' in entry ? entry.fold : entry.id));
  const many = (count: number) => Array.from({ length: count }, (_, index) => round(`f${index + 1}`));

  it('leaves out its middle once it is long, until it is opened', () => {
    expect(ids(listedRounds(many(5), false))).toEqual(['f1', 'f2', 'f3', 'f4', 'f5']);
    expect(ids(listedRounds(many(7), false))).toEqual(['f1', 'f2', 2, 'f5', 'f6', 'f7']);
    expect(ids(listedRounds(many(7), true))).toHaveLength(7);
  });

  it('counts the rounds everyone can see, and folds 继续问 AI once a Ree has answered', () => {
    const rounds = [round('f1'), round('f2', { status: 'pending' }), round('f3', { status: 'hidden' }), round('f4', { status: 'rejected' }), round('f5', { aiOnly: true })];
    expect([...threadOf(post({ followups: rounds })).numberOf]).toEqual([['f1', 1], ['f3', 2]]);
    expect(threadOf(post({ followups: rounds })).aiRounds.map((entry) => entry.id)).toEqual(['f5']);
    const none = threadOf(post({ answers: [], followups: rounds }));
    expect(none.aiRounds).toEqual([]);
    expect(none.numberOf.get('f5')).toBe(3);
  });

  it('unfolds what an address points at, and nothing more', () => {
    const rounds = many(8);
    rounds[3] = round('f4', { answers: ['b1', 'b2', 'b3'].map((id) => answer(id)) });
    rounds[4] = round('f5', { aiAnswer: { ...ai, id: 'ai5' } });
    rounds[7] = round('f8', { answers: [answer('w', { state: 'answering' }), ...['c1', 'c2', 'c3'].map((id) => answer(id))] });
    const full = post({ followups: [...rounds, round('x', { aiOnly: true, aiAnswer: { ...ai, id: 'aix' } })] });
    expect(unfoldFor('#f-f4', full)).toEqual({ thread: true, ai: false, round: null });
    expect(unfoldFor('#a-b1', full)).toEqual({ thread: true, ai: false, round: null });
    expect(unfoldFor('#a-b3', full)).toEqual({ thread: true, ai: false, round: 'f4' });
    expect(unfoldFor('#ai-ai5', full)).toEqual({ thread: true, ai: false, round: null });
    expect(unfoldFor('#a-c2', full)).toEqual({ thread: false, ai: false, round: null });
    expect(unfoldFor('#a-c3', full)).toEqual({ thread: false, ai: false, round: 'f8' });
    expect(unfoldFor('#f-f1', full)).toEqual({ thread: false, ai: false, round: null });
    expect(unfoldFor('#ai-aix', full)).toEqual({ thread: false, ai: true, round: null });
    for (const hash of ['', '#', '#answers', '#followup', '#a-a1', '#f-', '#f-gone', '#x-f4']) expect(unfoldFor(hash, full), hash).toBeNull();
  });
});

describe('what a press changes', () => {
  it('takes the server’s numbers, and a first-round answer’s votes count for the post', () => {
    const before = post({ followups: [round('f', { answers: [answer('a2')] })] });
    const first = withVote(before, 'a1', { helpful: 3, voted: true });
    expect([first.helpful, first.answers[0]!.helpful, first.answers[0]!.voted]).toEqual([6, 3, true]);
    const follow = withVote(before, 'a2', { helpful: 3, voted: true });
    expect([follow.helpful, follow.followups[0]!.answers[0]!.helpful]).toEqual([5, 3]);
    expect(withVote(before, 'gone', { helpful: 9, voted: true })).toBe(before);
  });

  it('有帮助 and 没帮助 take each other back', () => {
    const down = post({ helpful: 2, answers: [answer('a1', { helpful: 0, unhelpful: 1, unvoted: true })] });
    expect(withVote(down, 'a1', { helpful: 1, voted: true }).answers[0]).toMatchObject({ helpful: 1, voted: true, unhelpful: 0, unvoted: false });
    const up = post({ helpful: 2, answers: [answer('a1', { helpful: 1, unhelpful: 0, voted: true })] });
    const turned = withVote(up, 'a1', { helpful: 0, voted: false, unhelpful: 1, unvoted: true });
    expect(turned.answers[0]).toMatchObject({ helpful: 0, voted: false, unhelpful: 1, unvoted: true });
    expect(turned.helpful).toBe(1);
  });

  it('changes one round’s requests and AI answer, not another’s', () => {
    const before = post({ paidRequests: [request('q')], followups: [round('f', { paidRequests: [request('q2')] }), round('g', { paidRequests: [request('q3')] })] });
    const first = withRequests(before, null, () => []);
    expect([first.paidRequests.length, first.followups.map((entry) => entry.paidRequests.length)]).toEqual([0, [1, 1]]);
    const follow = withRequests(before, 'f', () => []);
    expect([follow.paidRequests.length, follow.followups.map((entry) => entry.paidRequests.length)]).toEqual([1, [0, 1]]);
    expect(withAi(before, null, ai)).toMatchObject({ aiAnswer: ai, followups: [{ aiAnswer: null }, { aiAnswer: null }] });
    expect(withAi(before, 'g', ai)).toMatchObject({ aiAnswer: null, followups: [{ aiAnswer: null }, { aiAnswer: ai }] });
  });
});

describe('sending a follow-up again', () => {
  it('is the same one until its words or its Rees change', () => {
    let made = 0;
    const token = (last: Parameters<typeof followupToken>[0], asked: Parameters<typeof followupToken>[1]) => followupToken(last, asked, () => `t${++made}`);
    const asked = { question: 'And in winter?', mentions: ['r1'], added: [] };
    const first = token(null, asked);
    expect(token(first, { ...asked }).token).toBe('t1');
    expect(token(first, { ...asked, question: ' And in winter? ' }).token).toBe('t1');
    expect(token(first, { ...asked, question: 'And in summer?' }).token).toBe('t2');
    expect(token(first, { ...asked, mentions: ['r2'] }).token).toBe('t3');
    expect(token(first, { ...asked, mentions: [], added: ['r1'] }).token).toBe('t4');
  });
});
