'use client';

import { useState } from 'react';
import { Icon } from '@/components/ui/icons';
import { Field, Input, Note } from '@/components/ui/kit/parts';
import { PERIODS, periodDays, reportingDate, shiftDate, validRange, validReportDate, type Period, type PeriodFilter } from '@/lib/domain/statistics';
import './period-picker.css';

/** Every text the picker shows; the page passes its own. */
export interface PeriodPickerLabels {
  /** Names the whole control for a screen reader. */
  label: string;
  tabsLabel: string;
  names: Record<Period, string>;
  /** "UTC+8 · 周一为每周起点", beside the chips. */
  timezone: string;
  /** The date input's name, per step ("选择日期"…). */
  pick: Record<'day' | 'week' | 'month', string>;
  /** Back to now, per step ("今天", "本周", "本月"). */
  quick: Record<'day' | 'week' | 'month', string>;
  previous: string;
  next: string;
  start: string;
  end: string;
  invalidRange: string;
}

/** Where a period's chip leads: the same day carries over, and a custom range starts as that month so far. */
export function tabPeriod(filter: PeriodFilter, period: Period): PeriodFilter {
  if (period !== 'custom') return { period, date: filter.date };
  if (filter.period === 'custom') return filter;
  return { period, date: filter.date, start: `${filter.date.slice(0, 7)}-01`, end: filter.date };
}

/**
 * The reporting period (the mock-up's `period()`): 全部时间 / 天 / 周 / 月 /
 * 自定义 chips with the time zone beside them; a day, week or month steps
 * back and forth from a date; a custom range has a start and an end, applied
 * as soon as both make a valid pair. An invalid pair shows an alert in
 * `.ui-period-err`; a page may hide what is under it with `:has()`.
 * `summary` is the bold text after the step row ("2026-11-23 — 2026-11-29").
 */
export function PeriodPicker({ value, onChange, labels, summary, today = reportingDate(), className }: {
  value: PeriodFilter;
  onChange: (next: PeriodFilter) => void;
  labels: PeriodPickerLabels;
  summary?: string;
  today?: string;
  className?: string;
}) {
  const step = value.period === 'day' || value.period === 'week' || value.period === 'month' ? value.period : null;
  const next = step && shiftDate(step, value.date, 1);
  const canNext = Boolean(next && periodDays({ period: step!, date: next })!.first <= today);

  return (
    <section className={`ui-period${className ? ` ${className}` : ''}`} aria-label={labels.label}>
      <div className="ui-period-head">
        <div className="ui-period-chips" role="group" aria-label={labels.tabsLabel}>
          {PERIODS.map((period) => (
            <button key={period} type="button" className="ui-period-chip" aria-pressed={value.period === period} onClick={() => value.period !== period && onChange(tabPeriod(value, period))}>
              {labels.names[period]}
            </button>
          ))}
        </div>
        <span className="ui-period-fine">{labels.timezone}</span>
      </div>
      {step && (
        <div className="ui-period-row">
          <button type="button" className="ui-period-step" aria-label={labels.previous} title={labels.previous} onClick={() => onChange({ period: step, date: shiftDate(step, value.date, -1) })}>
            <Icon name="arrowLeft" className="" />
          </button>
          <Input
            key={value.date}
            type="date"
            className="ui-period-date"
            aria-label={labels.pick[step]}
            max={today}
            defaultValue={value.date}
            /* While it is being typed a date can be partly filled in, or years away. */
            onChange={(event) => {
              const date = event.target.value;
              if (validReportDate(date) && date >= '2000-01-01' && date <= today && date !== value.date) onChange({ period: step, date });
            }}
          />
          <button type="button" className="ui-period-step" aria-label={labels.next} title={labels.next} disabled={!canNext} onClick={() => next && onChange({ period: step, date: next })}>
            <Icon name="arrow" className="" />
          </button>
          <button type="button" className="ui-period-now" onClick={() => value.date !== today && onChange({ period: step, date: today })}>
            {labels.quick[step]}
          </button>
          {summary && <b>{summary}</b>}
        </div>
      )}
      {value.period === 'custom' && <CustomRange key={`${value.start}|${value.end}`} value={value} today={today} labels={labels} onApply={(start, end) => onChange({ period: 'custom', date: end, start, end })} />}
    </section>
  );
}

function CustomRange({ value, today, labels, onApply }: { value: PeriodFilter; today: string; labels: PeriodPickerLabels; onApply: (start: string, end: string) => void }) {
  const [range, setRange] = useState({ start: value.start ?? '', end: value.end ?? '' });
  const [error, setError] = useState(false);

  function change(next: { start: string; end: string }) {
    setRange(next);
    if (!next.start || !next.end) return;
    if (!validRange(next.start, next.end)) return setError(true);
    setError(false);
    if (next.start !== value.start || next.end !== value.end) onApply(next.start, next.end);
  }

  return (
    <>
      <div className="ui-period-row is-range">
        <Field id="ui-period-start" label={labels.start}>
          <Input id="ui-period-start" type="date" className="ui-period-date" max={today} value={range.start} aria-invalid={error || undefined} onChange={(event) => change({ ...range, start: event.target.value })} />
        </Field>
        <Field id="ui-period-end" label={labels.end}>
          <Input id="ui-period-end" type="date" className="ui-period-date" max={today} value={range.end} aria-invalid={error || undefined} onChange={(event) => change({ ...range, end: event.target.value })} />
        </Field>
      </div>
      {error && (
        <div className="ui-period-err">
          <Note tone="err" role="alert">
            {labels.invalidRange}
          </Note>
        </div>
      )}
    </>
  );
}
