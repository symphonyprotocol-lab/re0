/**
 * The console's list and record pieces, on the kit's record parts
 * (components/ui/kit/records.tsx) in the mockup's 管理后台 look: page head,
 * figures, the table, the pages under it, badges and a record's facts.
 * Server components; the interactive bits live in `list-client.tsx`.
 */
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import type { ReactNode } from 'react';
import type { Messages } from '@/i18n';
import { fill } from '@/i18n/format';
import { Badge, StateCard, type Tone } from '@/components/ui/kit/parts';
import { ChipBar, DataTable, KeyValues, ListFooter, PageHead as KitPageHead, Panel, StatGrid, nearPages, textActionClass, type Column } from '@/components/ui/kit/records';
import type { ConsoleIconName } from '@/components/admin/console-icon';
import { PerPage } from '@/components/admin/list-client';

/** The page's title, a line under it and its actions (the mockup's adm-h). */
export function PageHead({ title, lede, actions }: { title: ReactNode; lede?: ReactNode; actions?: ReactNode; kicker?: string }) {
  return <KitPageHead title={title} lede={lede} actions={actions} />;
}

/** Figures (adm-kpi): the number, what it counts, a note. */
export function Stats({ items, columns }: { items: { label: ReactNode; value: ReactNode; note?: ReactNode; icon?: ConsoleIconName; href?: string }[]; columns?: 3 | 4 | 5 }) {
  return <StatGrid columns={columns ?? (items.length === 3 ? 3 : items.length === 5 ? 5 : 4)} items={items.map(({ label, value, note, href }) => ({ label, value, note, href }))} />;
}

/** The figures above a list; a figure with `href` filters the list, `active` marks the current filter. */
export function SummaryCards({ items, label }: { items: { label: string; value: ReactNode; href?: string; active?: boolean; title?: string }[]; label?: string }) {
  return <StatGrid label={label} columns={items.length === 3 ? 3 : items.length === 5 ? 5 : 4} items={items} />;
}

/** A list: its filters, table and pages, one under the other. */
export function RecordSection({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`cn-stack ${className}`}>{children}</section>;
}

/** Nothing matches the filters (the mockup's up-empty). */
export function EmptyRecords({ t, body }: { t: Messages; body?: ReactNode }) {
  return <StateCard icon="search" title={t.console.list.emptyTitle} body={body ?? t.console.list.emptyBody} />;
}

/**
 * A table of records (adm-tbl). The first column is the record's name; a
 * column headed by an empty label, or the last one when `actions` is set,
 * holds its actions. With no rows the empty state takes its place.
 */
export function RecordsTable({ head, rows, empty, label, actions = false, widths, t }: {
  head: ReactNode[];
  rows: ReactNode[][];
  empty: ReactNode;
  label?: string;
  actions?: boolean;
  /** Each column's share of the width (fr). */
  widths?: (number | string)[];
  /** Given, an empty list shows the console's empty card; `empty` is then its line. */
  t?: Messages;
}) {
  const columns: Column[] = head.map((cell, index) => ({
    label: cell,
    width: widths?.[index],
    actions: (actions && index === head.length - 1) || cell === '',
  }));
  const none = t ? <EmptyRecords t={t} body={empty} /> : <StateCard icon="search" title={empty} />;
  return <DataTable label={label} columns={columns} rows={rows} empty={none} />;
}

/** Page numbers around the current one, with gaps. */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  return nearPages(page, pages);
}

/** Under a list (ml-pg): which records are shown, the pages, and how many on a page. */
export function LinkPager({ t, page, total, size, href, sizes = [20, 50, 100], sizeName = 'size' }: {
  t: Messages;
  page: number;
  total: number;
  size: number;
  href: (page: number) => string;
  jumpId?: string;
  /** The choices of 每页; empty for a list whose page size is fixed. */
  sizes?: number[];
  sizeName?: string;
}) {
  const l = t.console.list;
  const pages = Math.max(1, Math.ceil(total / size));
  const from = total ? (page - 1) * size + 1 : 0;
  const to = Math.min(page * size, total);
  const range = total ? fill(l.range, { from: from.toLocaleString('en-US'), to: to.toLocaleString('en-US'), total: total.toLocaleString('en-US') }) : l.none;
  return (
    <ListFooter
      range={range}
      page={page}
      pages={pages}
      href={href}
      labels={{ pages: l.pagination, previous: l.previous, next: l.next, page: l.pageLabel }}
      size={sizes.length ? <PerPage name={sizeName} value={size} sizes={sizes} /> : undefined}
    />
  );
}

/** Counted in the footer now (`LinkPager`); export sits in the filters. Kept so a list can say a note above its table. */
export function ResultsLine({ note }: { t?: Messages; total?: number; page?: number; size?: number; exportHref?: string; note?: ReactNode }) {
  return note ? <p className="ui-fine">{note}</p> : null;
}

const TONES: Record<'green' | 'red' | 'orange' | 'blue' | 'grey', Tone | undefined> = { green: 'ok', red: 'err', orange: 'warn', blue: 'info', grey: undefined };

/** A status badge. */
export function Tag({ tone = 'grey', children }: { tone?: keyof typeof TONES; dot?: boolean; children: ReactNode }) {
  return <Badge tone={TONES[tone]}>{children}</Badge>;
}

/** The account-role badge: 认证 blue, 官方 green, 普通 grey. */
export function RoleBadge({ t, role, showNormal = false }: { t: Messages; role: 'normal' | 'verified' | 'official'; showNormal?: boolean }) {
  if (role === 'normal' && !showNormal) return null;
  return <Badge tone={role === 'official' ? 'ok' : role === 'verified' ? 'info' : undefined}>{t.console.roles[role]}</Badge>;
}

/** A value with the whole of it on hover. */
export function Clip({ value, className = '' }: { value: ReactNode; className?: string }) {
  const text = value === null || value === undefined || value === '' ? '—' : value;
  return (
    <span className={className || undefined} title={typeof text === 'string' || typeof text === 'number' ? String(text) : undefined}>
      {text}
    </span>
  );
}

const SWATCHES = ['var(--color-re-c1)', 'var(--color-re-c2)', 'var(--color-re-c3)', 'var(--color-re-c4)', 'var(--color-re-c5)', 'var(--color-re-c6)'];

/** A steady colour for a person's initials, from their name or email. */
export function personColor(key: string): string {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return SWATCHES[hash % SWATCHES.length]!;
}

/** Up to two letters for a person: the first of two words, or the first two. */
export function personInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [...words[0]!].slice(0, 1).join('') + [...words[1]!].slice(0, 1).join('') : [...(words[0] ?? '?')].slice(0, 2).join('');
  return letters.toUpperCase();
}

/** A person in a list (the mockup's who): initials, the name (to the user's page), the email under it. */
export function Person({ name, email, href }: { name: string; email?: string | null; href?: string }) {
  return (
    <span className="ui-who">
      <span className="ui-avatar" style={{ ['--c' as string]: personColor(email || name) }} aria-hidden="true">
        {personInitials(name || email || '?')}
      </span>
      <span>
        <b>
          {href ? (
            <Link className="cn-name" href={href}>
              {name || '—'}
            </Link>
          ) : (
            name || '—'
          )}
        </b>
        {email && <small>{email}</small>}
      </span>
    </span>
  );
}

/** The row's way into its record: a small text action (详情). */
export function OpenLink({ href, prefetch, children }: { href: string; prefetch?: false; children: ReactNode }) {
  return (
    <Link className={textActionClass()} href={href} prefetch={prefetch}>
      {children}
    </Link>
  );
}

/** A second line under a cell's value. */
export function Subline({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <small className={`cn-sub ${className}`}>{children}</small>;
}

/** A titled section on a record's page (adm-card). */
export function DetailSection({ title, children, className = '' }: { title: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Panel title={title} className={className || undefined}>
      {children}
    </Panel>
  );
}

/** Labels beside values (cn-ln). */
export function Fields({ items }: { items: [ReactNode, ReactNode][] }) {
  return <KeyValues items={items} />;
}

/** A list's period (the mockup's rs-per): chips as links, the time zone after them. */
export function PeriodChips({ label, note, items }: { label: string; note?: ReactNode; items: { key: string; label: ReactNode; href: string; current: boolean }[] }) {
  return (
    <ChipBar label={label} note={note}>
      {items.map((item) => (
        <Link key={item.key} className="ui-chip" href={item.href} aria-current={item.current ? 'page' : undefined} scroll={false}>
          {item.label}
        </Link>
      ))}
    </ChipBar>
  );
}
