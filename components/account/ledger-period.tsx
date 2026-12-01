'use client';

import { useState } from 'react';
import { RECENT_RANGES } from '@/lib/constants';
import { periodDays, PERIODS, periodParams, recentRange, reportingDate, type PeriodFilter } from '@/lib/domain/statistics';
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
      <div className="acct-bar">
        <div className="acct-chips" role="group" aria-label={p.tabsLabel}>
          {PERIODS.map((period) => (
            <button key={period} type="button" className="ui-chip" aria-pressed={filter.period === period} onClick={() => onChange(choosePeriod(period, filter))}>
              {p.names[period]}
            </button>
          ))}
        </div>
        <span className="ui-small">{p.timezone}</span>
      </div>
      {/* A new period starts its fields again. */}
      {filter.period === 'custom' ? (
        <CustomRange key={JSON.stringify(periodParams(filter))} filter={filter} onChange={onChange} />
      ) : (
        filter.period !== 'all' && <OnePeriod key={JSON.stringify(periodParams(filter))} period={filter.period} date={filter.date} onChange={onChange} />
      )}
    </section>
  );
}

function OnePeriod({ period, date, onChange }: { period: 'day' | 'week' | 'month'; date: string; onChange: (filter: PeriodFilter) => void }) {
  const { t } = useI18n();
  const p = t.statistics.period;
  const words = t.account.ledger;
  const today = reportingDate();
  const [typed, setTyped] = useState(date);
  const days = periodDays({ period, date })!;
  const previous = stepPeriod(period, date, -1, today);
  const next = stepPeriod(period, date, 1, today);
  const target = typedDate(period, typed, today);
  return (
    <form
      className="acct-dates"
      onSubmit={(event) => {
        event.preventDefault();
        if (target) onChange(target);
      }}
    >
      <IconButton icon="arrowLeft" flat label={words.previous} disabled={!previous} onClick={() => previous && onChange(previous)} />
      <Input type="date" aria-label={p.pick[period]} max={today} required value={typed} onChange={(event) => setTyped(event.target.value)} />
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
