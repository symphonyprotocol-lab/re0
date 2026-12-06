/**
 * What the redeem code pages share on the server: a batch's phase colours,
 * what it gives and its credits (docs/design/redeem-codes.md 6.1).
 */
import type { BatchSummary } from '@/lib/services/admin-redeem';
import type { Messages } from '@/i18n';
import { fill, formatDay, formatNumber } from '@/i18n/format';

export const PHASE_TONES = { active: 'green', scheduled: 'blue', expired: 'grey', disabled: 'red' } as const;

type Gives = Pick<BatchSummary, 'kind' | 'planMonths' | 'packQuantity' | 'credits'>;

/** What a batch gives: "Plan · 3 个月", "Pack × 1". */
export function batchGives(t: Messages, batch: Gives): string {
  const r = t.redeemAdmin;
  return batch.kind === 'plan' ? fill(r.target.plan, { months: batch.planMonths ?? 0 }) : fill(r.target.pack, { quantity: batch.packQuantity ?? 0 });
}

/** The credits it gives: "100,000 credits", or a month's for a Plan. */
export function batchCredits(t: Messages, locale: 'zh' | 'en', batch: Gives): string {
  const r = t.redeemAdmin;
  return fill(batch.kind === 'plan' ? r.credits.plan : r.credits.pack, { credits: formatNumber(batch.credits, locale) });
}

/** A time in UTC+8 as 2026-11-30 16:02, the same in every language (the mockup's tables). */
export function stamp(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuching', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  return `${formatDay(date)} ${clock}`;
}
