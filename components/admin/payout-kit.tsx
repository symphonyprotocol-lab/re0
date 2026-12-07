import type { KycStatus, PayoutStatus } from '@/db/schema';
import type { Messages } from '@/i18n';
import type { Locale } from '@/i18n/locale';
import { fill } from '@/i18n/format';
import { Tag } from '@/components/admin/list-kit';
import './cn-money.css';

export { formatCentsUsd as centsUsd, formatCreditsUsd as creditsUsd } from '@/lib/domain/payouts';

const ZONE = 'Asia/Kuching';
const parts = (date: Date, options: Intl.DateTimeFormatOptions) =>
  Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hourCycle: 'h23', ...options }).formatToParts(date).map((part) => [part.type, part.value]));

/** A day in UTC+8 as the mockup's record heads write it: 11 月 27 日 / 27 Nov, with the year when it is not this one. */
export function shortDay(value: Date, locale: Locale, now = new Date()): string {
  const day = parts(value, { year: 'numeric', month: 'numeric', day: 'numeric' });
  const thisYear = parts(now, { year: 'numeric' }).year === day.year;
  if (locale === 'zh') return `${thisYear ? '' : `${day.year} 年 `}${day.month} 月 ${day.day} 日`;
  const month = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, month: 'short' }).format(value);
  return `${day.day} ${month}${thisYear ? '' : ` ${day.year}`}`;
}

/** A moment in UTC+8 as the mockup's record facts write it: 11-28 10:02, with the year when it is not this one. */
export function shortTime(value: Date | null | undefined, now = new Date()): string {
  if (!value) return '—';
  const at = parts(value, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const thisYear = parts(now, { year: 'numeric' }).year === at.year;
  return `${thisYear ? '' : `${at.year}-`}${at.month}-${at.day} ${at.hour}:${at.minute}`;
}

/* Badge tones follow the mockup: done green, waiting orange, refused red, sent back for a recheck blue. */
export function KycStatusTag({ t, status, prefixed = false }: { t: Messages; status: KycStatus | 'none'; /** Reads "KYC 已验证", for a column that holds more than KYC. */ prefixed?: boolean }) {
  if (status === 'none') return <Tag>{t.consoleUsers.users.kyc.none}</Tag>;
  const tone = status === 'verified' ? 'green' : status === 'rejected' ? 'red' : status === 'pending' ? 'orange' : 'blue';
  const label = t.consolePayouts.kycStatus[status];
  return <Tag tone={tone}>{prefixed ? fill(t.consolePayouts.payouts.kycBadge, { status: label }) : label}</Tag>;
}

/* As the mockup: waiting for review or a failed transfer orange, waiting for the transfer blue, paid green, rejected red. */
export function PayoutStatusTag({ t, status }: { t: Messages; status: PayoutStatus }) {
  const tone = status === 'paid' ? 'green' : status === 'rejected' ? 'red' : status === 'pending' || status === 'failed' ? 'orange' : 'blue';
  return <Tag tone={tone}>{t.consolePayouts.payoutStatus[status]}</Tag>;
}
