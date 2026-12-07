/**
 * i18n/format.ts: the mock-up's 今天 14:02 / "today 14:02" (the 2026-12-07
 * audit, ws sources).
 */
import { describe, expect, it } from 'vitest';
import { formatTodayOrDate } from '@/i18n/format';

describe('formatTodayOrDate', () => {
  /* 2026-12-01 12:00 in UTC+8. */
  const now = new Date('2026-12-01T04:00:00Z').getTime();

  it('gives the time today and the short date before, in UTC+8', () => {
    expect(formatTodayOrDate(new Date('2026-12-01T06:02:00Z'), now, 'zh')).toBe('今天 14:02');
    expect(formatTodayOrDate(new Date('2026-12-01T06:02:00Z'), now, 'en')).toBe('today 14:02');
    /* 23:30 UTC the day before is already 07:30 today in UTC+8. */
    expect(formatTodayOrDate(new Date('2026-11-30T23:30:00Z'), now, 'en')).toBe('today 07:30');
    expect(formatTodayOrDate(new Date('2026-11-20T02:00:00Z'), now, 'en')).toBe('20 Nov');
    expect(formatTodayOrDate(new Date('2026-11-20T02:00:00Z'), now, 'zh')).toBe('11 月 20 日');
    expect(formatTodayOrDate(new Date('2025-11-20T02:00:00Z'), now, 'en')).toBe('20 Nov 2025');
  });
});
