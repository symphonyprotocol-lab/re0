import type { BountyText } from '@/lib/domain/bounty';
import type { Messages } from '@/i18n';
import { fill, formatNumber, formatShortDate, formatTodayOrDate, plural } from '@/i18n/format';

/* Words the bounty pages share (docs/design/bounties.md §7.1): a bounty's own text in the reader's language, and the numbers its rules quote. */

type Locale = 'zh' | 'en';
type Words = Messages['bounties'];

/** A bounty's text in `locale`, else in the other language. */
export const textIn = (text: BountyText, locale: Locale): string => text[locale] || text[locale === 'zh' ? 'en' : 'zh'];

/** A deadline: 「1 月 15 日」/ "15 Jan" while it is within half a year of `now` (across New Year too, as v47 shows it), else with its year. */
export function deadlineWords(value: string | Date, now: number, locale: Locale): string {
  const at = new Date(value).getTime();
  return formatShortDate(value, Math.abs(at - now) < 183 * 86_400_000 ? at : now, locale);
}

/** 「21:11」 for a time later today (UTC+8), else 「12 月 9 日」-style words from `formatTodayOrDate`. */
export function clockOrDate(value: string | Date, now: number, locale: Locale): string {
  const day = (at: Date | number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuching', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  const at = new Date(value);
  if (day(at) !== day(now)) return formatTodayOrDate(at, now, locale);
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuching', hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
}

/** 「21:11」 later today, else 「12 月 9 日 21:11」/ "9 Dec 21:11": a moment a notice names (§10.1 「{时间} 之后可以再跑」). */
export function momentWords(value: string | Date, now: number, locale: Locale): string {
  const clock = clockOrDate(value, now, locale);
  if (/^\d\d:\d\d$/.test(clock)) return clock;
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuching', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
  return `${formatShortDate(value, now, locale)} ${time}`;
}

/** What is left of a wait, rounded up: 「6 小时」/ "6 hours" from the first hour, else minutes (at least one). */
export function waitWords(until: string | Date, now: number, b: Words): string {
  const minutes = Math.max(1, Math.ceil((new Date(until).getTime() - now) / 60_000));
  if (minutes < 60) return fill(plural(minutes, b.gap.minutes), { n: minutes });
  const hours = Math.ceil(minutes / 60);
  return fill(plural(hours, b.gap.hours), { n: hours });
}

/** The wait between runs: 「6 小时」/ "6 hours", or minutes when it is not whole hours; `adjective` for "a 6-hour wait". */
export function gapWords(minutes: number, b: Words, adjective = false): string {
  const whole = minutes % 60 === 0;
  const n = whole ? minutes / 60 : minutes;
  if (adjective) return fill(whole ? b.gapAdj.hours : b.gapAdj.minutes, { n });
  return fill(plural(n, whole ? b.gap.hours : b.gap.minutes), { n });
}

/** 「名额 5 · 剩 3」/ "3 of 5 places left". */
export const placesWords = (item: { maxWinners: number; placesLeft: number }, b: Words, locale: Locale): string =>
  fill(b.placesLeft, { total: formatNumber(item.maxWinners, locale), left: formatNumber(item.placesLeft, locale) });

export const creditsWords = (n: number, b: Words, locale: Locale): string => fill(b.feeValue, { n: formatNumber(n, locale) });
