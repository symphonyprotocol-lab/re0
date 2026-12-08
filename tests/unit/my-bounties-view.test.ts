/** 我的悬赏 (components/my-rees/my-bounties.tsx) and the kit parts it uses, as v47 `myBounties()` draws them; and the badge's state (`entryState`). */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import type { MyBounties, MyBountyEntry, ReeBounty } from '@/lib/services/my-bounties';

vi.mock('next/navigation', () => ({ usePathname: () => '/rees', useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { MyBountiesView, entryBadgeWords, entryFootWords } = await import('@/components/my-rees/my-bounties');
const { entryState, stateRun } = await import('@/lib/services/my-bounties');
const { BountyMark } = await import('@/components/ui/kit/bounty');
const { waitWords } = await import('@/components/bounties/words');
const { BountySideCard, BountyVisibilityNote } = await import('@/components/ree-form/bounty-side');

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
    expect(html).toContain('今天 15:08');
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
    for (const words of ['reward in review', 'credits spent on runs', 'Passed · make public to collect', 'Not passed · 2 runs left', '海洋爬行动物笔记 · snapshot 28 Nov', '2 of 3 runs used', 'Try again in 6 hours · ends 15 Jan', 'Browse open bounties', 'Cretaceous marine reptiles', 'today 15:08']) expect(html, words).toContain(words);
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
    expect(entryState({ ...base, status: 'closed', bounty: { status: 'ended', deadlineAt: base.bounty.deadlineAt }, lastRun: { status: 'failed' }, runsLeft: 2 }, now)).toBe('closed');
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

describe('a card’s foot, the waits and one of a thing', () => {
  const zh = messages('zh');
  const en = messages('en');
  const foot = (value: MyBountyEntry, locale: 'zh' | 'en' = 'zh') => entryFootWords(value, messages(locale).myBounties, messages(locale).bounties, NOW, locale);

  it('says when a reward arrived, how long to wait, how many runs are used, and when the bounty ends or ended', () => {
    expect(foot(entry({ state: 'awarded', status: 'awarded', reward: 10000, awardedAt: '2026-11-30T02:02:00.000Z' }))).toBe('11 月 30 日到账');
    expect(foot(failed)).toBe('6 小时后可以再试 · 1 月 15 日截止');
    expect(foot(entry())).toBe('用了 0 / 3 次 · 1 月 15 日截止');
    expect(foot(entry({ state: 'closed', runsUsed: 1, bounty: { status: 'ended', deadlineAt: '2026-12-01T04:00:00.000Z' } }))).toBe('用了 1 / 3 次 · 12 月 1 日结束');
    expect(foot(passed)).toBe('用了 2 / 3 次');
    /* A wait already over counts runs again. */
    expect(foot({ ...failed, cooldownEndsAt: new Date(NOW - HOUR).toISOString() })).toBe('用了 1 / 3 次 · 1 月 15 日截止');
    expect(foot({ ...failed, cooldownEndsAt: new Date(NOW + 1.2 * HOUR).toISOString() }, 'en')).toBe('Try again in 2 hours · ends 15 Jan');
  });

  it('rounds a wait up: whole hours from the first hour, else minutes, never less than one', () => {
    const wait = (ms: number, locale: 'zh' | 'en') => waitWords(new Date(NOW + ms), NOW, messages(locale).bounties);
    expect(wait(30 * 60_000, 'zh')).toBe('30 分钟');
    expect(wait(30 * 60_000, 'en')).toBe('30 minutes');
    expect(wait(60 * 60_000, 'en')).toBe('1 hour');
    expect(wait(61 * 60_000, 'en')).toBe('2 hours');
    expect(wait(1_000, 'en')).toBe('1 minute');
    expect(wait(-5_000, 'en')).toBe('1 minute');
    expect(wait(60 * 60_000, 'zh')).toBe('1 小时');
  });

  it('says one run, one day and one hour in the singular in English', () => {
    const one = entry({ state: 'failed', runsLeft: 1, runsUsed: 2, bounty: { maxRunsPerUser: 1 } });
    expect(entryBadgeWords(one, en.myBounties, 'en')).toBe('Not passed · 1 run left');
    expect(entryBadgeWords(one, zh.myBounties, 'zh')).toBe('没过关 · 还能跑 1 次');
    expect(entryBadgeWords({ ...one, runsLeft: 2 }, en.myBounties, 'en')).toBe('Not passed · 2 runs left');
    expect(foot(entry({ bounty: { maxRunsPerUser: 1 } }), 'en')).toBe('0 of 1 run used · ends 15 Jan');
    expect(foot(entry({ bounty: { maxRunsPerUser: 1 } }), 'zh')).toBe('用了 0 / 1 次 · 1 月 15 日截止');
  });
});

describe('the settings page’s bounty note and card', () => {
  const won = (over: Partial<Extract<ReeBounty, { kind: 'won' }>> = {}): ReeBounty => ({ kind: 'won', slug: 'singapore-tenancy', title: { zh: '新加坡租房合同', en: 'Singapore tenancy agreements' }, reward: 20000, awardedAt: '2026-11-30T02:02:00.000Z', keepPublicUntil: '2027-02-28T04:00:00.000Z', ...over });
  const entered = (over: Partial<Extract<ReeBounty, { kind: 'entered' }>> = {}): ReeBounty => ({ kind: 'entered', slug: 'ming-maritime-bans', title: { zh: '明代海禁与朝贡贸易', en: 'Ming maritime bans' }, state: 'failed', last: { status: 'failed', passedCount: 7, totalCount: 10 }, runsLeft: 2, cooldownEndsAt: null, ...over });
  const show = (node: ReturnType<typeof createElement>, locale: 'zh' | 'en' = 'zh') => renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: node }));
  const card = (value: ReeBounty, locale: 'zh' | 'en' = 'zh') => show(createElement(BountySideCard, { bounty: value }), locale);
  const note = (value: ReeBounty, published = false, locale: 'zh' | 'en' = 'zh') => show(createElement(BountyVisibilityNote, { bounty: value, published }), locale);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('within the keep-public period: the date with its year and the days to go, and the warning', () => {
    const html = card(won());
    expect(html).toContain('拿到奖励 20,000 · 11 月 30 日');
    expect(html).toContain('要公开到 2027 年 2 月 28 日 · 还剩 82 天');
    expect(html).not.toContain('公开要求已经满了');
    expect(card(won(), 'en')).toContain('Public until 28 Feb 2027 · 82 days to go');
    /* A date this year still says its year. */
    expect(card(won({ keepPublicUntil: '2026-12-09T04:00:00.000Z' }), 'en')).toContain('Public until 9 Dec 2026 · 1 day to go');
    expect(note(won())).toContain('要保持公开到 2027 年 2 月 28 日');
  });

  it('after the period: the card says it was kept and the note says nothing; with no period on record, the warning without a date', () => {
    const over = won({ keepPublicUntil: '2026-12-01T04:00:00.000Z' });
    expect(card(over)).toContain('公开要求已经满了');
    expect(note(over)).toBe('');
    const none = won({ keepPublicUntil: null });
    expect(note(none)).toContain('这个 Ree 拿了悬赏「新加坡租房合同」的奖励。提前转私有或删除不追回奖励');
    expect(card(none)).not.toMatch(/要公开到|公开要求已经满了/);
  });

  it('shows a clawed-back winner’s reward as what is left of it', () => {
    expect(card(won({ reward: 4000 }))).toContain('拿到奖励 4,000 · 11 月 30 日');
  });

  it('a failure waiting for its cooldown says when, today by the clock and another day with the date; one not waiting says only the snapshot', () => {
    expect(card(entered({ cooldownEndsAt: '2026-12-08T13:11:00.000Z' }))).toContain('21:11 后可以再试。');
    expect(card(entered({ cooldownEndsAt: '2026-12-09T00:30:00.000Z' }))).toContain('12 月 9 日 08:30 后可以再试。');
    const idle = card(entered());
    expect(idle).not.toContain('后可以再试');
    expect(idle).toContain('每次盲测开始时拍知识快照。');
    expect(idle).toContain('没过关 7 / 10 · 还能跑 2 次');
    expect(card(entered({ runsLeft: 1 }), 'en')).toContain('Failed 7/10 · 1 run left');
    expect(card(entered({ runsLeft: 0, state: 'no_runs' }))).toContain('没过关 7 / 10 · 次数用完');
  });

  it('asks a Ree in a bounty to go public until it is published', () => {
    expect(note(entered())).toContain('它在参加悬赏；要拿奖励得先公开并发布。');
    expect(note(entered(), true)).toBe('');
  });
});
