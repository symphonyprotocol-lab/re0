/** The owner statistics' period (components/statistics/owner/period.tsx): what each choice does to the address. */
import { describe, expect, it } from 'vitest';
import { periodHref, tabPeriod } from '@/components/statistics/owner/period';
import { periodFilter } from '@/lib/domain/statistics';

const now = new Date('2026-12-01T04:00:00Z');
const at = '/workspace/answers';

describe('the period in the address', () => {
  it('keeps the other choices and starts the list at page 1', () => {
    expect(periodHref(at, 'ree=abc&view=records&q=tide&page=4&period=day&date=2026-11-02', { period: 'week', date: '2026-11-02' })).toBe(`${at}?ree=abc&view=records&q=tide&period=week&date=2026-11-02`);
  });

  it('leaves nothing behind for all time', () => {
    expect(periodHref(at, 'period=custom&start=2026-11-01&end=2026-11-05&page=2', { period: 'all', date: '2026-11-05' })).toBe(at);
  });

  it('is read back as the same period', () => {
    for (const filter of [
      { period: 'day' as const, date: '2026-11-30' },
      { period: 'month' as const, date: '2026-10-15' },
      { period: 'custom' as const, date: '2026-11-20', start: '2026-11-03', end: '2026-11-20' },
    ]) {
      const search = new URL(periodHref(at, '', filter), 'https://re0.test').searchParams;
      expect(periodFilter(search, now)).toEqual(filter);
    }
  });
});

describe('a period’s tab', () => {
  it('carries the day over', () => {
    expect(tabPeriod({ period: 'day', date: '2026-11-18' }, 'month')).toEqual({ period: 'month', date: '2026-11-18' });
  });

  it('starts a range as that month so far, and keeps one already chosen', () => {
    expect(tabPeriod({ period: 'week', date: '2026-11-18' }, 'custom')).toEqual({ period: 'custom', date: '2026-11-18', start: '2026-11-01', end: '2026-11-18' });
    const range = { period: 'custom' as const, date: '2026-11-20', start: '2026-10-30', end: '2026-11-20' };
    expect(tabPeriod(range, 'custom')).toEqual(range);
  });
});
