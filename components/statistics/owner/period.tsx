'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { periodLabel } from '@/components/statistics/shared';
import { Icon } from '@/components/ui/icons';
import { Button, buttonClass, Field, fieldNote, Input } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { RECENT_RANGES } from '@/lib/constants';
import { PERIODS, periodDays, periodParams, recentRange, reportingDate, shiftDate, validRange, validReportDate, type Period, type PeriodFilter } from '@/lib/domain/statistics';
import './owner-stats.css';

const PERIOD_KEYS = ['period', 'date', 'start', 'end', 'page'];

/** The address of another period: everything else in the query stays, and the list starts at page 1. */
export function periodHref(pathname: string, search: string, next: PeriodFilter): string {
  const params = new URLSearchParams(search);
  for (const key of PERIOD_KEYS) params.delete(key);
  for (const [key, value] of Object.entries(periodParams(next))) params.set(key, value);
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/** Where a period's tab leads: the same day carries over, and a custom range starts as that month so far. */
export function tabPeriod(filter: PeriodFilter, period: Period): PeriodFilter {
  if (period !== 'custom') return { period, date: filter.date };
  if (filter.period === 'custom') return filter;
  return { period, date: filter.date, start: `${filter.date.slice(0, 7)}-01`, end: filter.date };
}

/**
 * The reporting period (UTC+8, weeks from Monday): all time, a day, a week,
 * a month or a range. Each is an address. A week and a month are picked by
 * any day in them.
 */
export function OwnerPeriod({ filter }: { filter: PeriodFilter }) {
  const { t } = useI18n();
  const p = t.statistics.period;
  const router = useNavigationRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const href = (next: PeriodFilter) => periodHref(pathname, search, next);
  const today = reportingDate();
  const step = filter.period === 'day' || filter.period === 'week' || filter.period === 'month' ? filter.period : null;
  const next = step && shiftDate(step, filter.date, 1);

  return (
    <section className="ostat-period" aria-label={p.label}>
      <nav className="ostat-chips" aria-label={p.tabsLabel}>
        {PERIODS.map((period) => (
          <Link key={period} href={href(tabPeriod(filter, period))} scroll={false} className="ui-chip" aria-current={filter.period === period ? 'page' : undefined}>
            <span>{p.names[period]}</span>
          </Link>
        ))}
      </nav>
      {step && (
        <div className="ostat-row">
          <Link href={href({ period: step, date: shiftDate(step, filter.date, -1) })} scroll={false} className="ui-icon-btn" aria-label={t.myRees.stats.previous} title={t.myRees.stats.previous}>
            <Icon name="arrowLeft" className="" />
          </Link>
          <Input
            key={filter.date}
            type="date"
            className="ostat-date"
            aria-label={p.pick[step]}
            max={today}
            defaultValue={filter.date}
            /* While it is being typed a date can be partly filled in, or years away. */
            onChange={(event) => {
              const date = event.target.value;
              if (validReportDate(date) && date >= '2000-01-01' && date <= today && date !== filter.date) router.push(href({ period: step, date }), { scroll: false });
            }}
          />
          {next && periodDays({ period: step, date: next })!.first <= today ? (
            <Link href={href({ period: step, date: next })} scroll={false} className="ui-icon-btn" aria-label={t.myRees.stats.next} title={t.myRees.stats.next}>
              <Icon name="arrow" className="" />
            </Link>
          ) : (
            <button type="button" className="ui-icon-btn" aria-label={t.myRees.stats.next} title={t.myRees.stats.next} disabled>
              <Icon name="arrow" className="" />
            </button>
          )}
          <Link href={href({ period: step, date: today })} scroll={false} className={buttonClass('white', { small: true })}>
            {p.quick[step]}
          </Link>
          <b>{periodLabel(t, filter)}</b>
        </div>
      )}
      {filter.period === 'custom' && <CustomRange key={`${filter.start}|${filter.end}`} filter={filter} today={today} onApply={(start, end) => router.push(href({ period: 'custom', date: end, start, end }), { scroll: false })} />}
      <p className="ui-small">{p.timezone}</p>
    </section>
  );
}

function CustomRange({ filter, today, onApply }: { filter: PeriodFilter; today: string; onApply: (start: string, end: string) => void }) {
  const { t } = useI18n();
  const p = t.statistics.period;
  const c = t.statistics.calendar;
  const [range, setRange] = useState({ start: filter.start ?? '', end: filter.end ?? '' });
  const [error, setError] = useState('');

  function apply(start: string, end: string) {
    if (!validRange(start, end)) return setError(p.invalidRange);
    setError('');
    onApply(start, end);
  }

  return (
    <form
      className="ostat-range"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        apply(range.start, range.end);
      }}
    >
      <Field id="ostat-start" label={c.start}>
        <Input id="ostat-start" type="date" max={today} value={range.start} aria-invalid={Boolean(error)} aria-describedby={error ? fieldNote('ostat-end') : undefined} onChange={(event) => setRange({ ...range, start: event.target.value })} />
      </Field>
      <Field id="ostat-end" label={c.end} error={error || undefined}>
        <Input id="ostat-end" type="date" max={today} value={range.end} aria-invalid={Boolean(error)} aria-describedby={error ? fieldNote('ostat-end') : undefined} onChange={(event) => setRange({ ...range, end: event.target.value })} />
      </Field>
      <Button type="submit" look="white">{t.statistics.detail.apply}</Button>
      <div className="ostat-chips" role="group" aria-label={c.presets}>
        {RECENT_RANGES.map((days) => {
          const recent = recentRange(days)!;
          return (
            <button key={days} type="button" className="ui-chip" aria-pressed={filter.start === recent.start && filter.end === recent.end} onClick={() => apply(recent.start, recent.end)}>
              {fill(c.recent, { n: days })}
            </button>
          );
        })}
      </div>
    </form>
  );
}
