'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { RECENT_RANGES } from '@/lib/constants';
import {
  FINANCE_METRICS,
  financeAxisLabel,
  financeBarLabel,
  type FinanceKind,
  type FinanceMetric,
  type FinanceTrend,
} from '@/lib/domain/admin-finance';
import { formatCentsUsd } from '@/lib/domain/payouts';
import {
  PERIODS,
  periodDays,
  periodParams,
  recentRange,
  reportingDate,
  reportingWeek,
  selectionOf,
  validRange,
  type Period,
  type PeriodFilter,
} from '@/lib/domain/statistics';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { periodLabel } from '@/components/statistics/shared';
import { Panel, ToggleChips, textActionClass } from '@/components/ui/kit/records';
import './cn-money.css';

/**
 * A finance list's chart (the mockup's 充值交易统计 / 提现审核统计 card): the
 * amount / count switch (links that keep the page), the total for the
 * period, one bar per bucket (all statuses together; each bar's tooltip
 * gives every status's share) and the note on what is counted. The trend is
 * computed on the server from the whole matching set; the period sits above
 * it (`ConsolePeriodControls`).
 */
export function FinanceChart({
  kind,
  trend,
  metric,
  metricHrefs,
}: {
  kind: FinanceKind;
  trend: FinanceTrend;
  metric: FinanceMetric;
  metricHrefs: Record<FinanceMetric, string>;
  /** The chart's period: shown above it now, by `ConsolePeriodControls`. */
  filter?: PeriodFilter;
}) {
  const { t, locale } = useI18n();
  const f = t.consolePayouts.finance;
  const count = metric === 'count';
  const field = count ? 'count' : 'cents';
  const n = (value: number) => formatNumber(value, locale);
  const records = (value: number) => fill(f.records, { n: n(value) });
  const usd = formatCentsUsd;
  const value = (amount: number) => (count ? records(amount) : usd(amount));
  const label = (key: string) =>
    kind === 'purchases'
      ? t.consoleUsers.purchases.status[key as keyof typeof t.consoleUsers.purchases.status]
      : t.consolePayouts.payoutStatus[key as keyof typeof t.consolePayouts.payoutStatus];
  const sum = (values: Record<string, { cents: number; count: number }>) => trend.keys.reduce((all, key) => all + values[key]![field], 0);
  const total = sum(trend.totals);
  const heights = trend.bars.map((bar) => sum(bar.values));
  const max = Math.max(0, ...heights);
  const grouping =
    trend.grouping === 'days' || trend.grouping === 'months' ? fill(f.grouping[trend.grouping], { n: trend.step }) : f.grouping[trend.grouping];
  const title = f.titles[kind];
  const describe = (index: number) => {
    const bar = trend.bars[index]!;
    const parts = trend.keys.map((key) => {
      const values = bar.values[key]!;
      return `${label(key)} ${value(values[field])}${count ? '' : ` (${records(values.count)})`}`;
    });
    return `${financeBarLabel(trend, bar)} · ${parts.join(' · ')}`;
  };
  const legend = trend.keys.map((key) => `${label(key)} ${usd(trend.totals[key]!.cents)} · ${records(trend.totals[key]!.count)}`).join('　');

  return (
    <Panel title={title}>
      <ToggleChips
        label={f.metricLabel}
        items={FINANCE_METRICS.map((option) => ({ key: option, label: f.metrics[option], pressed: metric === option, href: metricHrefs[option] }))}
      />
      <p className="cn-money-total" title={legend}>
        <b>{value(total)}</b> <span className="ui-fine">{f.metrics[metric]}</span>
      </p>
      {total ? (
        <div className="ui-bars" role="list" aria-label={`${title} · ${f.metrics[metric]} ${value(total)} · ${grouping}`}>
          {trend.bars.map((bar, index) => {
            const description = describe(index);
            return (
              <div key={bar.start} role="listitem" tabIndex={0} className="cn-money-bar" aria-label={description} title={description}>
                <i style={{ height: `${max ? (heights[index]! / max) * 100 : 0}%` }} />
                <small>{financeAxisLabel(trend, index) || '\u00a0'}</small>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="ui-fine">{f.empty[kind]}</p>
      )}
      <p className="ui-fine">
        {f.notes[kind]}
        {trend.missingTime > 0 && ` ${fill(f.missing, { n: n(trend.missingTime) })}`}
      </p>
    </Panel>
  );
}

const DAY = 24 * 60 * 60 * 1000;
const PERIOD_KEYS = ['period', 'date', 'start', 'end', 'page'];

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** The weeks (Monday first) a month's calendar shows. */
function calendarWeeks(cursor: string): string[][] {
  const first = `${cursor.slice(0, 7)}-01`;
  const end = new Date(`${first}T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(0);
  const last = end.toISOString().slice(0, 10);
  const weeks: string[][] = [];
  for (let day = periodDays({ period: 'week', date: first })!.first; day <= last; day = addDays(day, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, index) => addDays(day, index)));
  }
  return weeks;
}

/** A picked day as the period's own first day, or null past today. */
function pickable(period: Period, date: string, today: string): string | null {
  const normalized = period === 'week' ? periodDays({ period: 'week', date })!.first : period === 'month' ? `${date.slice(0, 7)}-01` : date;
  return normalized <= today ? normalized : null;
}

function moveCursor(cursor: string, period: Period, direction: number): string {
  const date = new Date(`${cursor.slice(0, 7)}-01T00:00:00Z`);
  if (period === 'month') date.setUTCFullYear(date.getUTCFullYear() + direction);
  else date.setUTCMonth(date.getUTCMonth() + direction);
  return date.toISOString().slice(0, 10);
}

/** The prototype's calendar glyph on the date trigger (statistics-period.js `calendarIcon`). */
function CalendarGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M7 3v4m10-4v4M3 11h18" />
    </svg>
  );
}

/**
 * A list's reporting period (the mockup's rs-per): 全部时间 / 天 / 周 / 月 /
 * 自定义 as chips (links that keep the current pathname and query, so the
 * list's filters survive), then for the others the date trigger with its
 * calendar, and the time zone note.
 */
export function ConsolePeriodControls({ filter, id }: { filter: PeriodFilter; id: string }) {
  const { t } = useI18n();
  const p = t.statistics.period;
  const pathname = usePathname();
  const search = useSearchParams();
  const hrefWith = (next: PeriodFilter | { period: 'all' }) => {
    const params = new URLSearchParams(search.toString());
    for (const key of PERIOD_KEYS) params.delete(key);
    for (const [key, value] of Object.entries(next.period === 'all' ? {} : periodParams(next as PeriodFilter))) params.set(key, value);
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  const today = reportingDate();
  const active = filter.period !== 'all';
  const tabHref = (period: Period) => {
    if (period === 'all') return hrefWith({ period: 'all' });
    if (period === 'custom') {
      const range = filter.period === 'custom' ? { start: filter.start!, end: filter.end! } : { start: `${filter.date.slice(0, 7)}-01`, end: filter.date };
      return hrefWith({ period, date: range.end, ...range });
    }
    return hrefWith({ period, date: filter.date });
  };
  const stepper = filter.period === 'day' || filter.period === 'week' || filter.period === 'month' ? filter.period : null;
  return (
    <section className="ui-chipbar is-wrap" aria-label={p.label}>
      <div role="group" aria-label={p.tabsLabel}>
        {PERIODS.map((period) => (
          <Link key={period} className="ui-chip" href={tabHref(period)} scroll={false} aria-current={filter.period === period ? 'page' : undefined}>
            {p.names[period]}
          </Link>
        ))}
      </div>
      {active && (
        <form id={id} className="cn-money-period" onSubmit={(event) => event.preventDefault()}>
          <input type="hidden" name="period" value={filter.period} />
          {filter.period === 'custom' ? (
            <>
              <input type="hidden" name="start" value={filter.start} />
              <input type="hidden" name="end" value={filter.end} />
            </>
          ) : (
            <input type="hidden" name="selection" value={selectionOf(filter.period, filter.date)} />
          )}
          <DateControl filter={filter} today={today} hrefWith={hrefWith} />
          {stepper && (
            <Link className={textActionClass()} href={hrefWith({ period: stepper, date: today })} scroll={false}>
              {p.quick[stepper]}
            </Link>
          )}
        </form>
      )}
      <span className="ui-fine">{p.timezone}</span>
    </section>
  );
}

function DateControl({ filter, today, hrefWith }: { filter: PeriodFilter; today: string; hrefWith: (next: PeriodFilter) => string }) {
  const { t, locale } = useI18n();
  const p = t.statistics.period;
  const c = t.statistics.calendar;
  const router = useRouter();
  const period = filter.period;
  const custom = period === 'custom';
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(`${(custom ? filter.start! : filter.date).slice(0, 7)}-01`);
  const [range, setRange] = useState<{ start: string; end: string; phase: 'start' | 'end' }>({ start: filter.start ?? '', end: filter.end ?? '', phase: 'start' });
  const [error, setError] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = p.pick[period as Exclude<Period, 'all'>];
  const value = periodLabel(t, filter);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    root.current?.querySelector<HTMLButtonElement>('[data-pick][aria-pressed="true"]:not(:disabled), [data-pick]:not(:disabled)')?.focus();
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setCursor(`${(custom ? filter.start! : filter.date).slice(0, 7)}-01`);
    setRange({ start: filter.start ?? '', end: filter.end ?? '', phase: 'start' });
    setError('');
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const go = (next: PeriodFilter) => {
    setOpen(false);
    router.push(hrefWith(next), { scroll: false });
  };
  const applyRange = (start: string, end: string) => {
    if (!validRange(start, end)) {
      setError(p.invalidRange);
      return;
    }
    setError('');
    go({ period: 'custom', date: end, start, end });
  };
  const pick = (day: string) => {
    const date = pickable(period, day, today);
    if (!date) return;
    if (!custom) {
      go({ period, date });
      return;
    }
    if (range.phase === 'start') {
      setRange({ start: date, end: '', phase: 'end' });
      return;
    }
    const [start, end] = [range.start || filter.start!, date].sort() as [string, string];
    setRange({ start, end, phase: 'start' });
    applyRange(start, end);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      close();
      return;
    }
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-pick]');
    if (!target) return;
    const vertical = period === 'day' || custom ? 7 : period === 'month' ? 3 : 1;
    const delta = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -vertical, ArrowDown: vertical } as Record<string, number>)[event.key];
    if (!delta) return;
    event.preventDefault();
    const buttons = [...(root.current?.querySelectorAll<HTMLButtonElement>('[data-pick]') ?? [])];
    const nextButton = buttons[buttons.indexOf(target) + delta];
    if (nextButton && !nextButton.disabled) nextButton.focus();
  };

  const year = Number(cursor.slice(0, 4));
  const month = Number(cursor.slice(5, 7));
  const nowYear = Number(today.slice(0, 4));
  const years = Array.from({ length: nowYear - Math.min(2000, year) + 1 }, (_, index) => nowYear - index);
  const monthName = (m: number) =>
    locale === 'zh' ? fill(c.monthName, { n: m }) : new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, m - 1, 1)));
  const previousCursor = moveCursor(cursor, period, -1);
  const nextCursor = moveCursor(cursor, period, 1);
  const nextDisabled = period === 'month' ? year >= nowYear : nextCursor.slice(0, 7) > today.slice(0, 7);
  const selected = (day: string) => (custom ? day === range.start || day === range.end : selectionOf(period, day) === selectionOf(period, filter.date));
  const inRange = (day: string) => custom && Boolean(range.start && range.end) && day > range.start && day < range.end;
  const weeks = period === 'month' ? [] : calendarWeeks(cursor);
  const outside = (day: string) => day.slice(5, 7) !== cursor.slice(5, 7);
  const hint = custom ? (range.phase === 'start' ? c.hint.start : c.hint.end) : c.hint[period as 'day' | 'week' | 'month'];
  const cell = (day: string, ariaLabel: string) => ({
    type: 'button' as const,
    'data-pick': true,
    'aria-label': ariaLabel,
    'aria-pressed': selected(day),
    disabled: !pickable(period, day, today),
    onClick: () => pick(day),
  });
  const browse = (target: string, backwards: boolean, disabled = false) => (
    <button
      type="button"
      className={`cn-money-calnav${backwards ? ' is-prev' : ''}`}
      onClick={() => setCursor(target)}
      disabled={disabled}
      aria-label={period === 'month' ? (backwards ? c.previousYear : c.nextYear) : backwards ? c.previousMonth : c.nextMonth}
    >
      <CI name="arrow" />
    </button>
  );

  return (
    <div ref={root} className="cn-money-date" data-period={period} data-date={custom ? filter.start : filter.date} onKeyDown={onKeyDown}>
      <span>{label}</span>
      <button ref={trigger} type="button" className="cn-money-trigger" onClick={toggle} aria-label={`${label}：${value}`} aria-haspopup="dialog" aria-expanded={open}>
        <span>{value}</span>
        <CalendarGlyph />
      </button>
      <div className="cn-money-cal" role="dialog" aria-label={label} hidden={!open}>
        {open && (
          <>
            {custom && (
              <>
                <div className="cn-money-presets" role="group" aria-label={c.presets}>
                  {RECENT_RANGES.map((days) => {
                    const recent = recentRange(days)!;
                    return (
                      <button key={days} type="button" aria-pressed={range.start === recent.start && range.end === recent.end} onClick={() => applyRange(recent.start, recent.end)}>
                        {fill(c.recent, { n: days })}
                      </button>
                    );
                  })}
                </div>
                <div className="cn-money-fields">
                  {(['start', 'end'] as const).map((bound) => (
                    <button key={bound} type="button" aria-pressed={range.phase === bound} onClick={() => setRange((current) => ({ ...current, phase: bound }))}>
                      <small>{bound === 'start' ? c.start : c.end}</small>
                      <strong>{range[bound] || c.choose}</strong>
                    </button>
                  ))}
                </div>
              </>
            )}
            <div className="cn-money-calhead">
              {browse(previousCursor, true)}
              <div>
                <select aria-label={c.year} value={year} onChange={(event) => setCursor(`${event.target.value}-${String(month).padStart(2, '0')}-01`)}>
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
                {period !== 'month' && (
                  <select aria-label={c.month} value={month} onChange={(event) => setCursor(`${year}-${String(event.target.value).padStart(2, '0')}-01`)}>
                    {Array.from({ length: 12 }, (_, index) => (
                      <option key={index} value={index + 1}>
                        {monthName(index + 1)}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {browse(nextCursor, false, nextDisabled)}
            </div>
            {period === 'month' ? (
              <div className="cn-money-months">
                {Array.from({ length: 12 }, (_, index) => {
                  const day = `${year}-${String(index + 1).padStart(2, '0')}-01`;
                  return (
                    <button key={day} {...cell(day, fill(p.monthLabel, { year, month: index + 1 }))}>
                      {monthName(index + 1)}
                    </button>
                  );
                })}
              </div>
            ) : (
              <>
                <div className={`cn-money-wd${period === 'week' ? ' is-weeks' : ''}`}>
                  {period === 'week' && <span>{c.week}</span>}
                  {c.weekdays.split(',').map((day) => (
                    <span key={day}>{day}</span>
                  ))}
                </div>
                {period === 'week' ? (
                  <div className="cn-money-weeks">
                    {weeks.map((days) => (
                      <button key={days[0]} {...cell(days[0]!, `${reportingWeek(days[0]!)} · ${days[0]} — ${days[6]}`)}>
                        <small>{Number(reportingWeek(days[0]!).slice(6))}</small>
                        {days.map((day) => (
                          <span key={day} className={outside(day) ? 'is-out' : undefined}>
                            {Number(day.slice(8))}
                          </span>
                        ))}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="cn-money-days">
                    {weeks.flat().map((day) => (
                      <button
                        key={day}
                        {...cell(day, day)}
                        className={outside(day) ? 'is-out' : undefined}
                        data-in-range={inRange(day) ? 'true' : undefined}
                        aria-current={day === today ? 'date' : undefined}
                      >
                        {Number(day.slice(8))}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            <p className="ui-fine" aria-live="polite">
              {hint}
            </p>
            {error && (
              <p className="cn-money-err" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
