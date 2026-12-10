import { periodDays, shiftDate, validRange, validReportDate, type Period, type PeriodFilter } from '@/lib/domain/statistics';

/*
 * What each control of the ledger's dates leads to, in the reporting
 * calendar (lib/domain/statistics.ts). The server reads the address again
 * with `periodFilter`, so this only decides what the address says.
 */

/** Another kind of period, around the day that is chosen now; a custom one starts as that month so far. */
export function choosePeriod(period: Period, current: PeriodFilter): PeriodFilter {
  if (period !== 'custom') return { period, date: current.date };
  const range = current.period === 'custom' ? { start: current.start!, end: current.end! } : { start: `${current.date.slice(0, 7)}-01`, end: current.date };
  return { period, date: range.end, ...range };
}

/** The day, week or month before or after; null past today. */
export function stepPeriod(period: 'day' | 'week' | 'month', date: string, direction: 1 | -1, today: string): PeriodFilter | null {
  const next = shiftDate(period, date, direction);
  return next <= today ? { period, date: next } : null;
}

/** The day, week or month a typed day is in, as its first day; null when it is not a day or the period starts after today. */
export function typedDate(period: 'day' | 'week' | 'month', date: string, today: string): PeriodFilter | null {
  if (!validReportDate(date)) return null;
  const first = periodDays({ period, date })!.first;
  return first <= today ? { period, date: first } : null;
}

/** Both days typed, or null when they are not a range (`validRange`). */
export function typedRange(start: string, end: string, now: Date = new Date()): PeriodFilter | null {
  return validRange(start, end, now) ? { period: 'custom', date: end, start, end } : null;
}
