'use client';

import { useI18n } from '@/i18n/client';
import { fill, formatShortDate } from '@/i18n/format';

/**
 * 「11 月 30 日发布」/ "published 30 Nov" beside 已发布 on a Ree's settings
 * page (mock-up v47 rs-pubrow): the date of its current publish, with the
 * year when it is not this year. Nothing when it has none on record.
 */
export function PublishedDate({ at, now = Date.now() }: { at: Date | string | null; now?: number }) {
  const { t, locale } = useI18n();
  if (!at) return null;
  return <span className="rform-fine">{fill(t.myRees.settings.publishedOn, { date: formatShortDate(at, now, locale) })}</span>;
}
