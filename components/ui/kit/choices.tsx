'use client';

import type { KeyboardEvent, ReactNode } from 'react';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';

export interface Choice<K extends string> {
  key: K;
  label: ReactNode;
  icon?: IconName;
  disabled?: boolean;
  title?: string;
  /** Tabs only: a number after the label. */
  count?: number;
}

/** Arrow keys, Home and End move the choice, as a radio group and a tab list both do; only the chosen one is a Tab stop. */
function moveWith<K extends string>(event: KeyboardEvent, items: readonly Choice<K>[], value: K, onChange: (key: K) => void) {
  const open = items.filter((item) => !item.disabled);
  const at = open.findIndex((item) => item.key === value);
  const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
  if (!open.length || (!step && event.key !== 'Home' && event.key !== 'End')) return;
  event.preventDefault();
  const next = open[event.key === 'Home' ? 0 : event.key === 'End' ? open.length - 1 : (at + step + open.length) % open.length]!;
  event.currentTarget.querySelector<HTMLElement>(`[data-key="${next.key}"]`)?.focus();
  if (next.key !== value) onChange(next.key);
}

/** Two or three choices side by side, one always chosen (公开 / 私密). */
export function Segmented<K extends string>({ label, items, value, onChange, disabled = false }: { label: string; items: readonly Choice<K>[]; value: K; onChange: (key: K) => void; disabled?: boolean }) {
  return (
    <div className="ui-seg" role="radiogroup" aria-label={label} onKeyDown={(event) => !disabled && moveWith(event, items, value, onChange)}>
      {items.map((item) => (
        <button key={item.key} type="button" role="radio" data-key={item.key} aria-checked={item.key === value} tabIndex={item.key === value ? 0 : -1} disabled={disabled || item.disabled} title={item.title} onClick={() => onChange(item.key)}>
          {item.icon && <Icon name={item.icon} className="" />}
          {item.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Tabs that swap a part of this page without a new address. Give that part
 * `role="tabpanel"`, `id={`${id}-panel`}` and
 * `aria-labelledby={`${id}-${value}`}`.
 */
export function Tabs<K extends string>({ id, label, items, value, onChange }: { id: string; label: string; items: readonly Choice<K>[]; value: K; onChange: (key: K) => void }) {
  const { locale } = useI18n();
  return (
    <div className="ui-tabs" role="tablist" aria-label={label} onKeyDown={(event) => moveWith(event, items, value, onChange)}>
      {items.map((item) => (
        <button key={item.key} id={`${id}-${item.key}`} type="button" role="tab" data-key={item.key} className="ui-tab" aria-selected={item.key === value} aria-controls={`${id}-panel`} tabIndex={item.key === value ? 0 : -1} disabled={item.disabled} onClick={() => onChange(item.key)}>
          {item.icon && <Icon name={item.icon} className="" />}
          {item.label}
          {item.count !== undefined && <small>{formatNumber(item.count, locale)}</small>}
        </button>
      ))}
    </div>
  );
}

/**
 * Tabs that are addresses: plain links in a `<nav>`, so they work without
 * JavaScript and can be crawled. Between parts of one page the reader stays
 * where they are; links that open another page pass `toTop` and start at
 * its top.
 */
export function LinkTabs({ label, items, toTop = false }: { label: string; toTop?: boolean; items: readonly { href: string; label: ReactNode; current: boolean; count?: number }[] }) {
  const { locale } = useI18n();
  return (
    <nav className="ui-tabs" aria-label={label}>
      {items.map((item) => (
        <Link key={item.href} href={item.href} className="ui-tab" aria-current={item.current ? 'page' : undefined} scroll={toTop}>
          {item.label}
          {item.count !== undefined && <small>{formatNumber(item.count, locale)}</small>}
        </Link>
      ))}
    </nav>
  );
}

/** Previous, "3 / 12", next. With `hrefs` they are links (a public list); otherwise buttons calling `onPage`. */
export function Pagination({ page, pages, onPage, hrefs }: { page: number; pages: number; onPage?: (page: number) => void; hrefs?: { previous: string | null; next: string | null } }) {
  const { t, locale } = useI18n();
  if (pages <= 1) return null;
  const steps = [
    { key: 'previous', icon: 'arrowLeft', label: t.common.pager.previous, to: page - 1, off: page <= 1, href: hrefs?.previous, rel: 'prev' },
    { key: 'next', icon: 'arrow', label: t.common.pager.next, to: page + 1, off: page >= pages, href: hrefs?.next, rel: 'next' },
  ] as const;
  const [previous, next] = steps.map((step) =>
    hrefs ? (
      step.href && (
        <Link key={step.key} href={step.href} rel={step.rel} className="ui-icon-btn" aria-label={step.label} title={step.label}>
          <Icon name={step.icon} className="" />
        </Link>
      )
    ) : (
      <button key={step.key} type="button" className="ui-icon-btn" aria-label={step.label} title={step.label} disabled={step.off} onClick={() => onPage?.(step.to)}>
        <Icon name={step.icon} className="" />
      </button>
    ),
  );
  return (
    <nav className="ui-pages" aria-label={t.ui.pages}>
      {previous}
      <span>{fill(t.ui.pageOf, { page: formatNumber(page, locale), pages: formatNumber(pages, locale) })}</span>
      {next}
    </nav>
  );
}
