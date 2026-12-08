/** The account's pages: where the ledger's dates lead, the notices' groups, and the connection a client is shown. */
import { describe, expect, it } from 'vitest';
import { NOTICE_KINDS } from '@/db/schema';
import { groupOf, kindsIn, noticeGroup, NOTICE_GROUPS, noticePageSize, noticesHref } from '@/lib/domain/notice-groups';
import { periodFilter, periodParams, type Period, type PeriodFilter } from '@/lib/domain/statistics';
import { choosePeriod, stepPeriod, typedDate, typedRange } from '@/components/account/ledger-dates';
import { claudeCommand, codexConfig, expiresIn, freshKeySnippet } from '@/components/settings/api-keys-tab';

const TODAY = '2026-12-01';
const now = new Date(`${TODAY}T04:00:00Z`);
/** What the server makes of the address a choice leads to. */
const landed = (filter: PeriodFilter | null) => periodFilter(new URLSearchParams(periodParams(filter!)), now);

describe('the ledger’s dates', () => {
  it('goes from all time through each kind of period and back, around the same day', () => {
    let at: PeriodFilter = landed({ period: 'all', date: TODAY });
    const go = (period: Period) => (at = landed(choosePeriod(period, at)));
    expect(go('month')).toEqual({ period: 'month', date: TODAY });
    at = landed(stepPeriod('month', at.date, -1, TODAY));
    expect(at).toEqual({ period: 'month', date: '2026-11-01' });
    at = landed(typedDate('month', '2026-10-15', TODAY));
    expect(at).toEqual({ period: 'month', date: '2026-10-01' });
    expect(go('custom')).toEqual({ period: 'custom', date: '2026-10-01', start: '2026-10-01', end: '2026-10-01' });
    at = landed(typedRange('2026-10-05', '2026-10-20', now));
    expect(at).toEqual({ period: 'custom', date: '2026-10-20', start: '2026-10-05', end: '2026-10-20' });
    /* Chosen again, a range stays; another kind keeps its last day and none of the range. */
    expect(go('custom')).toEqual({ period: 'custom', date: '2026-10-20', start: '2026-10-05', end: '2026-10-20' });
    expect(go('week')).toEqual({ period: 'week', date: '2026-10-20' });
    expect(periodParams(at)).toEqual({ period: 'week', date: '2026-10-20' });
    expect(periodParams(choosePeriod('all', at))).toEqual({});
  });

  it('steps by a day, a Monday-first week or a month, across a year, and never past today', () => {
    expect(stepPeriod('day', '2026-03-01', -1, TODAY)).toEqual({ period: 'day', date: '2026-02-28' });
    expect(stepPeriod('week', '2026-01-01', -1, TODAY)).toEqual({ period: 'week', date: '2025-12-22' });
    expect(stepPeriod('month', '2026-01-31', -1, TODAY)).toEqual({ period: 'month', date: '2025-12-01' });
    expect(stepPeriod('day', '2026-11-30', 1, TODAY)).toEqual({ period: 'day', date: TODAY });
    for (const period of ['day', 'week', 'month'] as const) expect(stepPeriod(period, TODAY, 1, TODAY)).toBeNull();
  });

  it('takes a typed day as the period it is in, and nothing that is not one', () => {
    expect(typedDate('day', '2026-11-29', TODAY)).toEqual({ period: 'day', date: '2026-11-29' });
    expect(typedDate('week', '2026-11-29', TODAY)).toEqual({ period: 'week', date: '2026-11-23' });
    for (const bad of ['', '2026-02-30', '29/11/2026', '2026-12-02']) expect(typedDate('day', bad, TODAY), bad).toBeNull();
    /* Later this week: the week itself has begun. */
    expect(typedDate('week', '2026-12-03', TODAY)).toEqual({ period: 'week', date: '2026-11-30' });
  });

  it('refuses a range that is empty, backwards or past today', () => {
    expect(typedRange('2026-11-20', '2026-11-10', now)).toBeNull();
    expect(typedRange('2026-11-20', '2026-12-02', now)).toBeNull();
    expect(typedRange('', TODAY, now)).toBeNull();
    expect(typedRange(TODAY, TODAY, now)).toEqual({ period: 'custom', date: TODAY, start: TODAY, end: TODAY });
  });
});

describe('the notices’ groups', () => {
  it('put every kind the database allows in exactly one', () => {
    const grouped = NOTICE_GROUPS.filter((group) => group !== 'all').flatMap((group) => kindsIn(group));
    expect([...grouped].sort()).toEqual([...NOTICE_KINDS].sort());
    for (const kind of NOTICE_KINDS) expect(kindsIn(groupOf(kind)!)).toContain(kind);
    for (const unknown of ['later_kind', 'toString']) expect(groupOf(unknown)).toBeNull();
  });

  it('read the address as it is written, and anything else as all of them', () => {
    for (const group of NOTICE_GROUPS) {
      const url = new URL(noticesHref(group, 3), 'https://example.test');
      expect([noticeGroup(url.searchParams.get('type')), url.searchParams.get('page')]).toEqual([group, '3']);
    }
    expect(noticesHref('all')).toBe('/notifications');
    expect(noticesHref('all', 1, 20)).toBe('/notifications');
    expect(noticesHref('posts', 2, 50)).toBe('/notifications?type=posts&page=2&size=50');
    expect([20, 50, '50', '20', 10, 100, '', null, 'x'].map(noticePageSize)).toEqual([20, 50, 50, 20, 20, 20, 20, 20, 20]);
    for (const other of [undefined, null, '', 'mcp', ['posts'], 'toString']) expect(noticeGroup(other)).toBe('all');
    expect(noticesHref('bounty')).toBe('/notifications?type=bounty');
  });
});

describe('connecting a client', () => {
  it('leaves the key out of Codex’s file, and quotes the address', () => {
    const url = 'https://re0.example/api/mcp';
    expect(codexConfig(url)).toBe(`[mcp_servers.re0]\nurl = "${url}"\nbearer_token_env_var = "RE0_API_KEY"`);
    expect(codexConfig(url)).not.toContain('re0_sk_');
  });

  it('reads the key from RE0_API_KEY in the Claude Code command (v48)', () => {
    const url = 'https://re0.example/api/mcp';
    expect(claudeCommand(url)).toBe('claude mcp add --transport http re0 https://re0.example/api/mcp \\\n  --header "Authorization: Bearer $RE0_API_KEY"');
    expect(claudeCommand(url)).not.toContain('re0_sk_');
    expect(freshKeySnippet(url, 're0_sk_abc')).toBe(`export RE0_API_KEY=re0_sk_abc\n${claudeCommand(url)}`);
  });

  it('says how many days a key has left', () => {
    const now = Date.parse('2026-12-08T00:00:00Z');
    const a = { expiresIn: { one: 'expires in {n} day', other: 'expires in {n} days' } };
    expect(expiresIn('2027-03-08T00:00:00Z', now, a)).toBe('expires in 90 days');
    expect(expiresIn('2026-12-08T12:00:00Z', now, a)).toBe('expires in 1 day');
    expect(expiresIn('2026-12-10T00:00:00Z', now, a)).toBe('expires in 2 days');
  });
});

describe('the payout request amount', () => {
  it('is checked as it is typed, as v48 draws po-int, po-min and po-over', async () => {
    const { payoutAmountError } = await import('@/components/payouts/payout-dialogs');
    expect(payoutAmountError(0, 500_000, 624_000)).toBe('amount');
    expect(payoutAmountError(200_000, 500_000, 624_000)).toBe('below_minimum');
    expect(payoutAmountError(900_000, 500_000, 624_000)).toBe('over_balance');
    expect(payoutAmountError(624_000, 500_000, 624_000)).toBeNull();
  });
});
