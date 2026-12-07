/**
 * i18n/format.ts: a count's English singular ("1 Ree", never "1 Rees"; the
 * 2026-12-07 audit), and the mock-up's 今天 14:02 / "today 14:02".
 */
import { describe, expect, it } from 'vitest';
import { fill, formatTodayOrDate, plural } from '@/i18n/format';
import { messages } from '@/i18n';

describe('plural', () => {
  const en = messages('en');
  const zh = messages('zh');
  const picked = (n: number, locale: 'zh' | 'en', t = locale === 'en' ? en : zh) => fill(plural(n, locale, { one: t.postPage.chosenOne, other: t.postPage.chosen }), { n });

  it('says one in the singular in English, and keeps Chinese as it is', () => {
    expect(picked(1, 'en')).toBe('1 Ree you picked');
    expect(picked(2, 'en')).toBe('2 Rees you picked');
    expect(picked(0, 'en')).toBe('0 Rees you picked');
    expect(picked(1, 'zh')).toBe('你选的 1 个 Ree');
    expect(fill(plural(1, 'en', { one: en.postPage.costAllOne, other: en.postPage.costAll }), { n: 1, fee: 20 })).toBe('Up to 1 Ree · 20 credits each, you pay');
    expect(plural(1, 'en', { one: en.share.page.facts.answersOne, other: en.share.page.facts.answers })).toBe('successful answer');
    expect(plural(3, 'en', { one: en.share.page.facts.sourcesOne, other: en.share.page.facts.sources })).toBe('knowledge sources');
  });
});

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
