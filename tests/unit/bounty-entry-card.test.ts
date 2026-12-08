/**
 * 参赛卡 (components/bounties/entry-card.tsx): a failed run may be appealed
 * within 14 days of its end, so the card offers the appeal on each failed
 * run still inside them -- the latest, and the ones before it -- shows an
 * earlier one's appeal once sent, and leaves out the ones past 14 days. An
 * entry closed with its bounty keeps its score and appeals, and frees its Ree.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import type { PublicBounty, ViewerAppeal, ViewerRun, ViewerState } from '@/lib/services/bounties';

vi.mock('next/navigation', () => ({
  usePathname: () => '/zh/bounties/b',
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const { EntryCard } = await import('@/components/bounties/entry-card');

const NOW = Date.parse('2026-12-08T04:00:00.000Z');
const DAY = 86_400_000;
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

const item = {
  id: 'b1',
  slug: 'b',
  status: 'live',
  subject: 'paleo',
  title: { zh: '悬赏', en: 'Bounty' },
  scope: { zh: '范围', en: 'Scope' },
  rewardCredits: 20_000,
  runFeeCredits: 200,
  maxWinners: 5,
  placesLeft: 3,
  deadlineAt: '2026-12-31T15:59:59.000Z',
  questionCount: 8,
  maxRunsPerUser: 5,
  brief: { zh: '', en: '' },
  knowledgePoints: [],
  lang: 'zh',
  runCooldownMinutes: 0,
  keepPublicDays: 90,
  publishedAt: at(30),
  briefUpdatedAt: null,
  cancelReason: null,
  entrants: 3,
  pool: 100_000,
  winners: [],
  awarded: 0,
} satisfies PublicBounty;

const failed = (id: string, daysAgo: number, passed: number): ViewerRun => ({
  id,
  status: 'failed',
  totalCount: 8,
  done: 8,
  passedCount: passed,
  score: passed * 10,
  feeCredits: 200,
  createdAt: at(daysAgo),
  finishedAt: at(daysAgo),
  snapshotAt: at(daysAgo),
  snapshotSources: 4,
  paidFrom: [{ source: 'pack', amount: 200 }],
  errorCode: null,
});

const runAppeal = (runId: string): ViewerAppeal => ({ id: `a-${runId}`, kind: 'run', entryId: 'e1', runId, rejectionNo: null, status: 'open', note: 'Mine.', decisionNote: null, createdAt: at(0), decidedAt: null });

const viewer = (runs: ViewerRun[], appeals: ViewerAppeal[] = []): ViewerState => ({
  refusal: 'already_entered',
  entry: {
    id: 'e1',
    status: 'entered',
    reeId: 'r1',
    reeName: '海洋爬行动物笔记',
    reeSlug: 'notes',
    reePublic: true,
    createdAt: at(25),
    slotHeldUntil: null,
    reviewDueAt: null,
    reviewNote: null,
    reviewedAt: null,
    approvedAt: null,
    awardedAt: null,
    keepPublicUntil: null,
    rejections: 0,
    rejectReason: null,
  },
  runs,
  runsUsed: runs.filter((run) => run.status !== 'error').length,
  runsLeft: 5 - runs.length,
  cooldownEndsAt: null,
  appeals,
  appealsLeft: 3 - appeals.length,
  rees: [],
  reesMore: false,
  balance: { plan: 0, welcome: 0, pack: 1_000 },
  payFrom: [{ source: 'pack', amount: 200, left: 800 }],
});

const render = (state: ViewerState, bounty: PublicBounty = item) =>
  renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t: messages('zh'), children: createElement(EntryCard, { item: bounty, viewer: state, now: NOW, onAppeal: () => {} }) }));
const t = messages('zh').bounties.card;

/** The same person's entry, closed when the bounty ended or was cancelled (§2.2). */
const closed = (runs: ViewerRun[], appeals: ViewerAppeal[] = []): ViewerState => {
  const state = viewer(runs, appeals);
  return { ...state, refusal: 'closed', entry: { ...state.entry!, status: 'closed' } };
};
const ended: PublicBounty = { ...item, status: 'ended' };

describe('a failed run’s appeal on the entry card', () => {
  it('offers it on the latest failed run and on each earlier one still within 14 days, not one past them', () => {
    const page = render(viewer([failed('r3', 1, 6), failed('r2', 4, 5), failed('r1', 20, 3)]));
    expect(page).toContain(t.fail.appeal);
    expect(page).toContain(t.fail.earlier);
    expect(page).toContain('第 2 次 · 过了 5 / 8 题');
    expect(page).toContain('申诉这一次（12 月 18 日 前）');
    expect(page).not.toContain('第 1 次 · 过了 3 / 8 题');
  });

  it('shows an earlier run’s appeal as sent, and nothing of earlier runs when none can be appealed', () => {
    const sent = render(viewer([failed('r3', 1, 6), failed('r2', 4, 5)], [runAppeal('r2')]));
    expect(sent).toContain('第 1 次 · 过了 5 / 8 题');
    expect(sent).not.toContain('申诉这一次');
    expect(sent).toContain(t.appealSent.badge);
    expect(render(viewer([failed('r3', 1, 6), failed('r1', 20, 3)]))).not.toContain(t.fail.earlier);
  });

  it('lists the earlier failed runs after a system error too', () => {
    const error: ViewerRun = { ...failed('r4', 0, 0), status: 'error', passedCount: null, score: null };
    const page = render(viewer([error, failed('r2', 4, 5)]));
    expect(page).toContain(t.fail.earlier);
    expect(page).toContain('申诉这一次');
  });
});

describe('an entry closed with its bounty on the entry card', () => {
  it('keeps the latest run’s score and its appeal, softens the outcome while an appeal may change it, and frees the Ree', () => {
    const page = render(closed([failed('r3', 1, 6), failed('r2', 4, 5)]), ended);
    expect(page).toContain(t.closed.badge);
    expect(page).toContain(t.closed.ended);
    expect(page).toContain('ui-score');
    expect(page).toContain('6 / 8');
    expect(page).toContain('「海洋爬行动物笔记」没有过关的盲测，不会获奖，除非申诉改变了某次结果。');
    expect(page).toContain(t.closed.freeAppeal);
    expect(page).toContain(t.fail.appeal);
    expect(page).toContain('申诉这一次（12 月 18 日 前）');
    /* No more runs: nothing to start, retry or wait for. */
    expect(page).not.toContain('再试一次');
    expect(page).not.toContain(t.fail.knowledge);
    expect(page).not.toContain(t.joined.title);
  });

  it('says plainly it will not win once no appeal is left to make or waiting', () => {
    const page = render(closed([failed('r1', 20, 3)]), ended);
    expect(page).toContain('「海洋爬行动物笔记」没有过关的盲测，不会获奖。');
    expect(page).not.toContain('除非申诉');
    expect(page).toContain(t.closed.free);
    expect(page).not.toContain(t.fail.appeal);
    /* An appeal still waiting keeps the softer words, and shows as sent. */
    const waiting = render(closed([failed('r1', 20, 3)], [runAppeal('r1')]), ended);
    expect(waiting).toContain('除非申诉改变了某次结果');
    expect(waiting).toContain(t.appealSent.badge);
  });

  it('shows the closed card, not the error card, after a system error, with no score; a cancelled bounty says so', () => {
    const error: ViewerRun = { ...failed('r4', 0, 0), status: 'error', passedCount: null, score: null };
    const page = render(closed([error, failed('r2', 4, 5)]), { ...item, status: 'cancelled' });
    expect(page).toContain(t.closed.cancelled);
    expect(page).not.toContain(t.error.badge);
    expect(page).not.toContain('ui-score');
    expect(page).toContain('申诉这一次');
    const none = render(closed([]), ended);
    expect(none).toContain(t.closed.ended);
    expect(none).toContain(t.closed.free);
  });
});
