import type { BountyText } from '@/lib/domain/bounty';
import type { Messages } from '@/i18n';
import { fill, formatNumber } from '@/i18n/format';

/* Words the bounty pages share (docs/design/bounties.md §7.1): a bounty's own text in the reader's language, and the numbers its rules quote. */

type Locale = 'zh' | 'en';
type Words = Messages['bounties'];

/** A bounty's text in `locale`, else in the other language. */
export const textIn = (text: BountyText, locale: Locale): string => text[locale] || text[locale === 'zh' ? 'en' : 'zh'];

/** The wait between runs: 「6 小时」/ "6 hours", or minutes when it is not whole hours; `adjective` for "a 6-hour wait". */
export function gapWords(minutes: number, b: Words, adjective = false): string {
  const forms = adjective ? b.gapAdj : b.gap;
  return minutes % 60 === 0 ? fill(forms.hours, { n: minutes / 60 }) : fill(forms.minutes, { n: minutes });
}

/** 「名额 5 · 剩 3」/ "3 of 5 places left". */
export const placesWords = (item: { maxWinners: number; placesLeft: number }, b: Words, locale: Locale): string =>
  fill(b.placesLeft, { total: formatNumber(item.maxWinners, locale), left: formatNumber(item.placesLeft, locale) });

export const creditsWords = (n: number, b: Words, locale: Locale): string => fill(b.feeValue, { n: formatNumber(n, locale) });
