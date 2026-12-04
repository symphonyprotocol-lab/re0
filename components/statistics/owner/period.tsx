'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { PeriodPicker, tabPeriod } from '@/components/ui/kit/period-picker';
import { useI18n } from '@/i18n/client';
import { periodDays, periodParams, type PeriodFilter } from '@/lib/domain/statistics';
import './owner-stats.css';

export { tabPeriod };

const PERIOD_KEYS = ['period', 'date', 'start', 'end', 'page'];

/** The address of another period: everything else in the query stays, and the list starts at page 1. */
export function periodHref(pathname: string, search: string, next: PeriodFilter): string {
  const params = new URLSearchParams(search);
  for (const key of PERIOD_KEYS) params.delete(key);
  for (const [key, value] of Object.entries(periodParams(next))) params.set(key, value);
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/**
 * The reporting period of the owner's statistics, in the address: the kit
 * PeriodPicker with the statistics texts. The bold summary is the days the
 * period covers ("2026-11-23 — 2026-11-29").
 */
export function OwnerPeriod({ filter }: { filter: PeriodFilter }) {
  const { t } = useI18n();
  const p = t.statistics.period;
  const o = t.statistics.owner;
  const router = useNavigationRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const days = filter.period === 'day' || filter.period === 'week' || filter.period === 'month' ? periodDays(filter) : null;
  return (
    <PeriodPicker
      value={filter}
      onChange={(next) => router.push(periodHref(pathname, search, next), { scroll: false })}
      labels={{ label: p.label, tabsLabel: p.tabsLabel, names: p.names, timezone: p.timezone, pick: p.pick, quick: p.quick, previous: o.previous, next: o.next, start: o.start, end: o.end, invalidRange: p.invalidRange }}
      summary={days ? (days.first === days.last ? days.first : `${days.first} — ${days.last}`) : undefined}
    />
  );
}
