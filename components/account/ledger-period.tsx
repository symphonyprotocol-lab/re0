'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { RECENT_RANGES } from '@/lib/constants';
import { periodDays, PERIODS, recentRange, reportingDate, type PeriodFilter } from '@/lib/domain/statistics';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { Button, Field, IconButton, Input, Note } from '@/components/ui/kit/parts';
import { choosePeriod, stepPeriod, typedDate, typedRange } from '@/components/account/ledger-dates';

/**
 * The ledger's dates (v45): the kind of period, then the browser's own date
 * field, with a step either way, or the two days of a custom range. Typed
 * days apply with 应用 or Enter, so a date half typed goes nowhere.
 */
export function LedgerPeriod({ filter, onChange }: { filter: PeriodFilter; onChange: (filter: PeriodFilter) => void }) {
  const { t } = useI18n();
  const p = t.statistics.period;
  return (
    <section className="acct-stack" aria-label={p.label}>
      <div className="acct-bar is-start">
        <div className="acct-chips" role="group" aria-label={p.tabsLabel}>
          {PERIODS.map((period) => (
            <button key={period} type="button" className="ui-chip" aria-pressed={filter.period === period} onClick={() => onChange(choosePeriod(period, filter))}>
              {p.names[period]}
            </button>
          ))}
        </div>
        <span className="ui-small">{p.timezone}</span>
      </div>
      {filter.period === 'custom' ? (
        <CustomRange filter={filter} onChange={onChange} />
      ) : (
        filter.period !== 'all' && <OnePeriod period={filter.period} date={filter.date} onChange={onChange} />
      )}
    </section>
  );
}

/**
 * Runs `reset` when the filter itself changes -- by a button here, or by
 * going back -- so typed days never outlive it. Not a `key`: the form stays,
 * and so does the focus in it.
 */
function useResetWith(filter: string, reset: () => void) {
  const [shown, setShown] = useState(filter);
  if (shown === filter) return;
  setShown(filter);
  reset();
}

function OnePeriod({ period, date, onChange }: { period: 'day' | 'week' | 'month'; date: string; onChange: (filter: PeriodFilter) => void }) {
  const { t } = useI18n();
  const p = t.statistics.period;
  const words = t.account.ledger;
  const today = reportingDate();
  const [typed, setTyped] = useState(date);
  useResetWith(`${period} ${date}`, () => setTyped(date));
  const form = useRef<HTMLFormElement>(null);
  const day = useRef<HTMLInputElement>(null);
  /* The button just used may have nowhere further to go, or nothing left to apply: the day takes its focus before the browser drops it. */
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active?.matches(':disabled') && form.current?.contains(active)) day.current?.focus();
  });
  const days = periodDays({ period, date })!;
  const previous = stepPeriod(period, date, -1, today);
  const next = stepPeriod(period, date, 1, today);
  const target = typedDate(period, typed, today);
  return (
    <form
      ref={form}
      className="acct-dates"
      onSubmit={(event) => {
        event.preventDefault();
        if (target) onChange(target);
      }}
    >
      <IconButton icon="arrowLeft" flat label={words.previous} disabled={!previous} onClick={() => previous && onChange(previous)} />
      <Input ref={day} type="date" aria-label={p.pick[period]} max={today} required value={typed} onChange={(event) => setTyped(event.target.value)} />
      <IconButton icon="arrow" flat label={words.next} disabled={!next} onClick={() => next && onChange(next)} />
      <Button type="submit" small disabled={!target || typed === date}>
        {words.apply}
      </Button>
      <Button small onClick={() => onChange({ period, date: today })}>
        {p.quick[period]}
      </Button>
      <strong>{days.first === days.last ? days.first : `${days.first} — ${days.last}`}</strong>
    </form>
  );
}

function CustomRange({ filter, onChange }: { filter: PeriodFilter; onChange: (filter: PeriodFilter) => void }) {
  const { t } = useI18n();
  const p = t.statistics.period;
  const c = t.statistics.calendar;
  const today = reportingDate();
  const [start, setStart] = useState(filter.start ?? '');
  const [end, setEnd] = useState(filter.end ?? '');
  const [invalid, setInvalid] = useState(false);
  useResetWith(`${filter.start} ${filter.end}`, () => {
    setStart(filter.start ?? '');
    setEnd(filter.end ?? '');
    setInvalid(false);
  });
  return (
    <form
      className="acct-stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const next = typedRange(start, end);
        setInvalid(!next);
        if (next) onChange(next);
      }}
    >
      <div className="acct-chips" role="group" aria-label={c.presets}>
        {RECENT_RANGES.map((days) => {
          const recent = recentRange(days)!;
          return (
            <button key={days} type="button" className="ui-chip" aria-pressed={filter.start === recent.start && filter.end === recent.end} onClick={() => onChange({ period: 'custom', date: recent.end, ...recent })}>
              {fill(c.recent, { n: days })}
            </button>
          );
        })}
      </div>
      <div className="acct-dates">
        <Field id="ledger-start" label={c.start}>
          <Input id="ledger-start" type="date" max={today} value={start} aria-invalid={invalid || undefined} onChange={(event) => setStart(event.target.value)} />
        </Field>
        <Field id="ledger-end" label={c.end}>
          <Input id="ledger-end" type="date" max={today} value={end} aria-invalid={invalid || undefined} onChange={(event) => setEnd(event.target.value)} />
        </Field>
        <Button type="submit">{t.account.ledger.apply}</Button>
      </div>
      {invalid && <Note tone="err" role="alert">{p.invalidRange}</Note>}
    </form>
  );
}
