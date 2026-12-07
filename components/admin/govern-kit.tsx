/**
 * Small pieces the console's usage, cost, audit and administrator pages
 * share: times as the mockup writes them (2026-11-29 14:02, UTC+8), short
 * figures, durations and dollar amounts, the copy line of a one-time link,
 * and the failed / not found state cards with the console's own glyphs.
 */
import type { ReactNode } from 'react';
import type { Locale, Messages } from '@/i18n';
import { CI, type ConsoleIconName } from '@/components/admin/console-icon';
import './cn-govern.css';

const ZONE = 'Asia/Kuching';

/** A moment in UTC+8: 2026-11-29 14:02, or with `seconds` 2026-11-29 14:02:11. */
export function stamp(value: Date | string, seconds = false): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}${seconds ? `:${parts.second}` : ''}`;
}

/** A day in UTC+8 as the mockup's lists write it: 1 月 3 日 / 3 Jan, with the year when it is not this one. */
export function shortDay(value: Date | string, locale: Locale, now = new Date()): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const get = (at: Date) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(at).map((part) => [part.type, part.value]));
  const day = get(date);
  const thisYear = get(now).year === day.year;
  if (locale === 'zh') return `${thisYear ? '' : `${day.year} 年 `}${day.month} 月 ${day.day} 日`;
  const month = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, month: 'short' }).format(date);
  return `${day.day} ${month}${thisYear ? '' : ` ${day.year}`}`;
}

/** The console page a path is under, by its name in the navigation (/admin/users/… → 用户); empty when it has none. */
export function consolePageName(t: Messages, pathname: string): string {
  const name = (t.console.nav as Record<string, unknown>)[pathname.split('/')[2] ?? ''];
  return typeof name === 'string' ? name : '';
}

/** A big count in short: 412M, 88K, 916. */
export function compact(value: number): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

/** Milliseconds as seconds with one decimal: 3.1 s. */
export function secondsOf(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** A dollar total with grouping and at least two decimals ($1,802.40); the exact amount is on hover. */
export function Dollars({ value }: { value: string }) {
  const amount = Number(value);
  const text = amount > 0 && amount < 0.00000001 ? '< $0.00000001' : `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 })}`;
  return (
    <data value={value} title={`$${value}`}>
      {text}
    </data>
  );
}

/** A value in the console's monospace (the mockup's cn-mono). */
export function Mono({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span className="cn-mono" title={title}>
      {children}
    </span>
  );
}

/**
 * A state in place of a page or a list (the mockup's up-empty with its
 * dz-art): the console's glyph, a title, a line, then what to do next.
 * `error` is the red one, announced as an alert.
 */
export function ConsoleState({ icon, title, body, error = false, actions }: { icon: ConsoleIconName; title: ReactNode; body?: ReactNode; error?: boolean; actions?: ReactNode }) {
  return (
    <section className={`ui-card ui-state${error ? ' is-error' : ''}`} role={error ? 'alert' : undefined}>
      <span className="ui-state-icon">
        <CI name={icon} />
      </span>
      <h2>{title}</h2>
      {body && <p>{body}</p>}
      {actions && <div className="ui-state-actions">{actions}</div>}
    </section>
  );
}

/** A one-time value to hand over (the mockup's ep): the code, selectable whole, and its copy button. */
export function CopyLine({ value, children }: { value: string; children?: ReactNode }) {
  return (
    <div className="cn-govern-copy">
      <code>{value}</code>
      {children}
    </div>
  );
}
