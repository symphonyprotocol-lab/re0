/** 我的悬赏 (components/my-rees/my-bounties.tsx) and the kit parts it uses, as v47 `myBounties()` draws them; and the badge's state (`entryState`). */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import type { MyBounties, MyBountyEntry } from '@/lib/services/my-bounties';

vi.mock('next/navigation', () => ({ usePathname: () => '/rees', useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { MyBountiesView } = await import('@/components/my-rees/my-bounties');
const { entryState, stateRun } = await import('@/lib/services/my-bounties');
const { BountyMark } = await import('@/components/ui/kit/bounty');

/* 2026-12-08 15:00 in UTC+8. */
const NOW = Date.parse('2026-12-08T07:00:00.000Z');
const HOUR = 3_600_000;

const entry = (over: Partial<Omit<MyBountyEntry, 'bounty'>> & { bounty?: Partial<MyBountyEntry['bounty']> } = {}): MyBountyEntry => {
  const { bounty, ...rest } = over;
  return {
    entryId: crypto.randomUUID(),
    bounty: { id: 'b1', slug: 'cretaceous-marine-reptiles', subject: 'paleo', title: { zh: '白垩纪海洋爬行动物', en: 'Cretaceous marine reptiles' }, status: 'live', deadlineAt: '2027-01-15T04:00:00.000Z', rewardCredits: 20000, runFeeCredits: 200, maxRunsPerUser: 3, placesLeft: 3, ...bounty },
    ree: { id: 'r1', name: '海洋爬行动物笔记' },
    status: 'entered',
    state: 'joined',
    snapshotAt: null,
    runs: [],
    runsUsed: 0,
    runsLeft: 3,
    cooldownEndsAt: null,
    reward: null,
    awardedAt: null,
    ...rest,
  };
};

const passed = entry({
  state: 'pass_private',
  status: 'pending_review',
  snapshotAt: '2026-11-28T04:00:00.000Z',
  runs: [
    { n: 1, id: 'a', status: 'failed', score: 81, passedCount: 6, totalCount: 8, feeCredits: 200, createdAt: '2026-11-28T04:00:00.000Z' },
    { n: 2, id: 'b', status: 'passed', score: 100, passedCount: 8, totalCount: 8, feeCredits: 200, createdAt: '2026-12-08T07:08:00.000Z' },
  ],
  runsUsed: 2,
  runsLeft: 1,
});
const failed = entry({
  bounty: { id: 'b2', slug: 'reading-notes', subject: 'history', title: { zh: '2026 读书笔记', en: 'Reading Notes 2026' } },
  ree: { id: 'r2', name: '读书笔记' },
  state: 'failed',
  snapshotAt: '2026-11-25T04:00:00.000Z',
  runs: [
    { n: 1, id: 'c', status: 'failed', score: 64, passedCount: 7, totalCount: 10, feeCredits: 200, createdAt: '2026-11-25T04:00:00.000Z' },
    { n: 2, id: 'd', status: 'error', score: null, passedCount: null, totalCount: 10, feeCredits: 200, createdAt: '2026-11-26T04:00:00.000Z' },
  ],
  runsUsed: 1,
  runsLeft: 2,
  cooldownEndsAt: new Date(NOW + 5.5 * HOUR).toISOString(),
});
const data: MyBounties = { stats: { inReview: 20000, paidOut: 0, spent: 600, entered: 2 }, entries: [passed, failed] };

const render = (value: MyBounties, locale: 'zh' | 'en' = 'zh') =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: createElement(MyBountiesView, { data: value, t: messages(locale), locale, now: NOW }) }));

describe('我的悬赏', () => {
  it('shows the four figures, a card per bounty with its badge, snapshot and runs, and the way to open bounties', () => {
    const html = render(data);
    for (const words of ['20,000', '待审核的奖励', '已到账', '600', '盲测花掉的 credits', '参加中的悬赏']) expect(html).toContain(words);
    expect(html.match(/<article class="ui-bent">/g)).toHaveLength(2);
    expect(html).toContain('过关 · 公开后领奖');
    expect(html).toContain('没过关 · 还能跑 2 次');
    expect(html).toContain('海洋爬行动物笔记 · 快照 11 月 28 日');
    expect(html).toMatch(/<a class="[^"]*ui-bent-title" href="\/zh\/bounties\/cretaceous-marine-reptiles">白垩纪海洋爬行动物/);
    /* Runs: numbered, today's at its clock, the earlier at its date, passed and failed marked, an error refunded. */
    expect(html).toContain('#1');
    expect(html).toContain('15:08');
    expect(html).toContain('11 月 28 日');
    expect(html).toContain('<span role="cell" class="is-ok">过关</span>');
    expect(html).toContain('<span role="cell" class="is-err">没过</span>');
    expect(html).toContain('退回 · 系统出错');
    expect(html).toContain('— / 10');
    /* Feet: runs used; the wait rounded up and the deadline. */
    expect(html).toContain('用了 2 / 3 次');
    expect(html).toContain('6 小时后可以再试 · 1 月 15 日截止');
    expect(html).toMatch(/href="\/zh\/bounties"[^>]*>看看进行中的悬赏/);
  });

  it('reads in English too', () => {
    const html = render(data, 'en');
    for (const words of ['reward in review', 'credits spent on runs', 'Passed · make public to collect', 'Not passed · 2 runs left', '海洋爬行动物笔记 · snapshot 28 Nov', '2 of 3 runs used', 'Try again in 6 hours · ends 15 Jan', 'Browse open bounties', 'Cretaceous marine reptiles']) expect(html, words).toContain(words);
  });

  it('asks to look at the open bounties when none was entered', () => {
    const html = render({ stats: { inReview: 0, paidOut: 0, spent: 0, entered: 0 }, entries: [] });
    expect(html).toContain('还没参加过悬赏');
    expect(html).toMatch(/href="\/zh\/bounties"[^>]*>.*看看进行中的悬赏/);
    expect(html).not.toContain('ui-bent');
  });

  it('marks a winner green and an entrant amber, both with the trophy', () => {
    const won = renderToStaticMarkup(createElement(BountyMark, { kind: 'won', children: '拿过悬赏奖励' }));
    const entered = renderToStaticMarkup(createElement(BountyMark, { kind: 'entered', children: '参加悬赏中' }));
    expect(won).toMatch(/^<span class="ui-badge is-ok"><svg[^>]*>.*<\/svg>拿过悬赏奖励<\/span>$/);
    expect(entered).toMatch(/^<span class="ui-badge is-warn">/);
  });
});

describe('an entry’s state', () => {
  const now = new Date(NOW);
  const base = { status: 'entered' as const, bounty: { status: 'live' as const, deadlineAt: new Date(NOW + 30 * 24 * HOUR) }, reePublic: false, slotHeldUntil: null, reviewNote: null, lastRun: null, runsLeft: 3 };

  it('reads the entry first, then its runs, then the bounty', () => {
    expect(entryState(base, now)).toBe('joined');
    expect(entryState({ ...base, lastRun: { status: 'running' } }, now)).toBe('running');
    expect(entryState({ ...base, lastRun: { status: 'failed' }, runsLeft: 2 }, now)).toBe('failed');
    expect(entryState({ ...base, lastRun: { status: 'failed' }, runsLeft: 0 }, now)).toBe('no_runs');
    expect(entryState({ ...base, lastRun: { status: 'error' } }, now)).toBe('joined');
    expect(entryState({ ...base, bounty: { status: 'ended', deadlineAt: base.bounty.deadlineAt } }, now)).toBe('closed');
    expect(entryState({ ...base, bounty: { status: 'live', deadlineAt: new Date(NOW - 1) } }, now)).toBe('closed');
    expect(entryState({ ...base, status: 'pending_review', slotHeldUntil: new Date(NOW + HOUR) }, now)).toBe('pass_private');
    expect(entryState({ ...base, status: 'pending_review', reePublic: true }, now)).toBe('review');
    expect(entryState({ ...base, status: 'pending_review', reviewNote: '补一个示例问题' }, now)).toBe('more');
    for (const status of ['approved', 'awarded', 'rejected', 'withdrawn', 'disqualified'] as const) expect(entryState({ ...base, status }, now)).toBe(status);
  });

  it('reads an open run first, else the latest decided one; a refunded run hides nothing', () => {
    expect(stateRun([{ status: 'failed' }, { status: 'error' }, { status: 'cancelled' }])).toEqual({ status: 'failed' });
    expect(stateRun([{ status: 'failed' }, { status: 'queued' }])).toEqual({ status: 'queued' });
    expect(stateRun([{ status: 'passed' }, { status: 'failed' }])).toEqual({ status: 'failed' });
    expect(stateRun([{ status: 'error' }])).toBeNull();
    expect(stateRun([])).toBeNull();
  });
});
