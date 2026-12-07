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
export function LinkTabs({ label, items, toTop = false }: {
  label: string;
  toTop?: boolean;
  /** `disabled`: shown greyed, not a link (a page that is not built yet); `title` says why. */
  items: readonly { href: string; label: ReactNode; current: boolean; count?: number; disabled?: boolean; title?: string }[];
}) {
  const { locale } = useI18n();
  return (
    <nav className="ui-tabs" aria-label={label}>
      {items.map((item) => {
        const inside = (
          <>
            {item.label}
            {item.count !== undefined && <small>{formatNumber(item.count, locale)}</small>}
          </>
        );
        return item.disabled ? (
          <span key={item.href} className="ui-tab" aria-disabled="true" title={item.title}>
            {inside}
          </span>
        ) : (
          <Link key={item.href} href={item.href} className="ui-tab" aria-current={item.current ? 'page' : undefined} scroll={toTop} title={item.title}>
            {inside}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Previous, "3 / 12", next. With `hrefs` they are links (a public list); otherwise buttons calling `onPage`.
 * `look="text"`: words beside the arrows, spread across the list's width, and a step that cannot be taken stays, greyed.
 */
export function Pagination({ page, pages, onPage, hrefs, look = 'icons', label }: { page: number; pages: number; onPage?: (page: number) => void; hrefs?: { previous: string | null; next: string | null }; look?: 'icons' | 'text'; label?: string }) {
  const { t, locale } = useI18n();
  const text = look === 'text';
  if (pages <= 1 && !text) return null;
  const steps = [
    { key: 'previous', icon: 'arrowLeft', label: text ? t.ui.previous : t.common.pager.previous, to: page - 1, off: page <= 1, href: hrefs?.previous, rel: 'prev' },
    { key: 'next', icon: 'arrow', label: text ? t.ui.next : t.common.pager.next, to: page + 1, off: page >= pages, href: hrefs?.next, rel: 'next' },
  ] as const;
  const [previous, next] = steps.map((step) => {
    const inside = text ? (
      step.key === 'previous' ? (
        <>
          <Icon name={step.icon} className="" />
          {step.label}
        </>
      ) : (
        <>
          {step.label}
          <Icon name={step.icon} className="" />
        </>
      )
    ) : (
      <Icon name={step.icon} className="" />
    );
    const className = text ? 'ui-page-step' : 'ui-icon-btn';
    const named = text ? {} : { 'aria-label': step.label, title: step.label };
    if (hrefs) {
      if (step.href) {
        return (
          <Link key={step.key} href={step.href} rel={step.rel} className={className} {...named}>
            {inside}
          </Link>
        );
      }
      return text ? (
        <span key={step.key} className={className} aria-disabled="true">
          {inside}
        </span>
      ) : null;
    }
    return (
      <button key={step.key} type="button" className={className} {...named} disabled={step.off} onClick={() => onPage?.(step.to)}>
        {inside}
      </button>
    );
  });
  return (
    <nav className={`ui-pages${text ? ' is-text' : ''}`} aria-label={label ?? t.ui.pages}>
      {previous}
      <span>{fill(t.ui.pageOf, { page: formatNumber(page, locale), pages: formatNumber(Math.max(1, pages), locale) })}</span>
      {next}
    </nav>
  );
}
