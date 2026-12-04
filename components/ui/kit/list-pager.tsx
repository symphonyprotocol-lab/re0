'use client';

import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import './list-pager.css';

/** The pages to show: the first, the last, and the ones next to this one. */
export function nearPages(page: number, pages: number): number[] {
  return [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
}

/**
 * Under a list (the mock-up's `.ml-pg`): "第 1–12 项，共 27 项", the page
 * numbers, and 每页. With `pageHref` the pages are links; otherwise buttons
 * calling `onPage`. `sizes` empty: no 每页.
 */
export function ListPager({ page, size, total, sizes = [], sizeLabel, onPage, pageHref, onSize, className }: {
  page: number;
  size: number;
  total: number;
  sizes?: readonly number[];
  /** What 每页 changes, for a screen reader ("我的 Ree 每页数量"). */
  sizeLabel?: string;
  onPage?: (page: number) => void;
  pageHref?: (page: number) => string;
  onSize?: (size: number) => void;
  className?: string;
}) {
  const { t, locale } = useI18n();
  const n = (value: number) => formatNumber(value, locale);
  const pages = Math.max(1, Math.ceil(total / size));
  const from = total ? (page - 1) * size + 1 : 0;
  const to = Math.min(total, page * size);
  const near = nearPages(page, pages);
  const step = (to: number, label: string, content: ReactNode, { off = false, current = false } = {}) =>
    pageHref && !off ? (
      <Link key={label} href={pageHref(to)} scroll={false} aria-label={label} aria-current={current ? 'page' : undefined}>
        {content}
      </Link>
    ) : (
      <button key={label} type="button" aria-label={label} aria-current={current ? 'page' : undefined} disabled={off} onClick={() => !current && onPage?.(to)}>
        {content}
      </button>
    );
  return (
    <div className={`ui-list-pager${className ? ` ${className}` : ''}`}>
      <span className="ui-list-pager-range">{total ? fill(t.common.pager.range, { from: n(from), to: n(to), total: n(total) }) : t.common.pager.empty}</span>
      {pages > 1 && (
        <nav aria-label={t.ui.pages}>
          {step(page - 1, t.common.pager.previous, <Icon name="arrowLeft" className="" />, { off: page <= 1 })}
          {near.map((value, index) => (
            <span key={value} className="ui-list-pager-n">
              {index > 0 && value - near[index - 1]! > 1 && <span aria-hidden="true">…</span>}
              {step(value, fill(t.ui.listPager.page, { n: n(value) }), n(value), { current: value === page })}
            </span>
          ))}
          {step(page + 1, t.common.pager.next, <Icon name="arrow" className="" />, { off: page >= pages })}
        </nav>
      )}
      {sizes.length > 0 && (
        <label className="ui-list-pager-size">
          {t.ui.listPager.perPage}
          <select aria-label={sizeLabel ?? t.ui.listPager.perPage} value={size} onChange={(event) => onSize?.(Number(event.target.value))}>
            {sizes.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <Icon name="chevronDown" className="" />
        </label>
      )}
    </div>
  );
}
