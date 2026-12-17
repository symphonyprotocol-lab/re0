import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import './records.css';

/*
 * The parts of a page of records (lists, filters, tables, figures, the facts
 * of one record), from the mockup's 管理后台: its adm-h, adm-kpi, cl-f,
 * adm-tbl, ml-pg, adm-card and cn-ln. Any page can use them; none of them
 * reads data or carries a page's own look. No state, so a server component
 * renders them as they are; a control's handlers come from its caller.
 *
 * Inside `.ui-dense` (the console's root) the kit's own parts take the
 * mockup's smaller console sizes too: see records.css.
 */

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/* ---- Heads ---- */

/** The way back to the list a record came from (the mockup's crumb): "← 用户". */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <div className="ui-back">
      <Link href={href} className="ui-link">
        <Icon name="arrowLeft" className="" />
        {children}
      </Link>
    </div>
  );
}

/** A page's title, a line under it, and its actions on the right. `level` 2 for a head inside a section. */
export function PageHead({ title, lede, actions, level = 1, className }: { title: ReactNode; lede?: ReactNode; actions?: ReactNode; level?: 1 | 2; className?: string }) {
  const Heading = level === 1 ? 'h1' : 'h2';
  return (
    <div className={cx('ui-head', className)}>
      <div>
        <Heading>{title}</Heading>
        {lede && <p>{lede}</p>}
      </div>
      {actions && <div className="ui-head-acts">{actions}</div>}
    </div>
  );
}

/** A person's or a record's head: a big avatar, the name with its badges, a line of facts. */
export function EntityHead({ avatar, title, sub }: { avatar?: ReactNode; title: ReactNode; sub?: ReactNode }) {
  return (
    <div className="ui-entity">
      {avatar}
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
    </div>
  );
}

/* ---- Figures ---- */

export interface Stat {
  value: ReactNode;
  label: ReactNode;
  note?: ReactNode;
  /** A figure that filters the list under it. */
  href?: string;
  /** This figure's filter is the one applied. */
  active?: boolean;
  title?: string;
}

/** A row of figures: the number, what it counts, a note. Four across by default; two on a phone. */
export function StatGrid({ items, columns = 4, label, className }: { items: Stat[]; columns?: 3 | 4 | 5; label?: string; className?: string }) {
  return (
    <div className={cx('ui-stats', columns !== 4 && `is-${columns}`, className)} role={label ? 'group' : undefined} aria-label={label}>
      {items.map((item, index) => {
        const body = (
          <>
            <b>{item.value}</b>
            <span>{item.label}</span>
            {item.note && <small>{item.note}</small>}
          </>
        );
        return item.href ? (
          <Link key={index} href={item.href} className={cx('ui-stat', item.active && 'is-on')} title={item.title} aria-current={item.active ? 'true' : undefined}>
            {body}
          </Link>
        ) : (
          <div key={index} className={cx('ui-stat', item.active && 'is-on')}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

/* ---- Sections ---- */

/** A white section with a heading (and a quieter note beside it), then anything. */
export function Panel({ title, small, actions, className, id, children }: { title?: ReactNode; small?: ReactNode; actions?: ReactNode; className?: string; id?: string; children?: ReactNode }) {
  return (
    <section className={cx('ui-panel', className)} id={id}>
      {(title || actions) && (
        <div className="ui-panel-head">
          {title && (
            <h2>
              {title}
              {small && <small>{small}</small>}
            </h2>
          )}
          {actions && <div className="ui-panel-acts">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Labels and their values, one line each, the value on the right (left on a phone). */
export function KeyValues({ items, className }: { items: readonly (readonly [ReactNode, ReactNode])[]; className?: string }) {
  return (
    <dl className={cx('ui-kv', className)}>
      {items.map(([key, value], index) => (
        <div key={index}>
          <dt>{key}</dt>
          <dd>{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A person in a row: a small avatar, the name, a line under it. */
export function Who({ initials, color, image, name, sub }: { initials: string; color?: string; image?: string | null; name: ReactNode; sub?: ReactNode }) {
  return (
    <span className="ui-who">
      <span className="ui-avatar" style={{ '--c': color ?? 'var(--color-re-c2)' } as CSSProperties} aria-hidden="true">
        {image ? <img src={image} alt="" /> : initials}
      </span>
      <span>
        <b>{name}</b>
        {sub && <small>{sub}</small>}
      </span>
    </span>
  );
}

/* ---- Small text actions ---- */

/** The classes of a small text action (the mockup's ic-t), for a link that looks like one. */
export function textActionClass({ danger = false, className }: { danger?: boolean; className?: string } = {}): string {
  return cx('ui-act', danger && 'is-err', className);
}

/** A small, quiet action in a row or a filter bar: an icon and a word. */
export function TextAction({ danger = false, className, type = 'button', children, ...rest }: ComponentProps<'button'> & { danger?: boolean }) {
  return (
    <button type={type} className={textActionClass({ danger, className })} {...rest}>
      {children}
    </button>
  );
}

/* ---- Filters ---- */

/** The filters above a list, in one wrapping row: a search, the selects, then reset and export. Usually a `<form>`. */
export function FilterBar({ as = 'div', className, children, ...rest }: { as?: 'div' | 'form'; className?: string; children: ReactNode } & Omit<ComponentProps<'form'>, 'className' | 'children'>) {
  const Tag = as;
  return (
    <Tag className={cx('ui-filters', className)} {...(rest as object)}>
      {children}
    </Tag>
  );
}

/** The search box of a filter bar. Its placeholder is its name unless `aria-label` says otherwise. */
export function SearchField({ className, placeholder, ...rest }: ComponentProps<'input'>) {
  return (
    <label className={cx('ui-search', className)}>
      <Icon name="search" className="" />
      <input type="search" autoComplete="off" placeholder={placeholder} aria-label={rest['aria-label'] ?? placeholder} {...rest} />
    </label>
  );
}

/** A select in a filter bar: its small label, then the choice. */
export function FilterSelect({ label, className, children, ...rest }: ComponentProps<'select'> & { label: ReactNode }) {
  return (
    <label className={cx('ui-fselect', className)}>
      <small>{label}</small>
      <select {...rest}>{children}</select>
    </label>
  );
}

/** A row of chips (`ui-chip`) to choose one of, with a note after them: a list's period, say. */
export function ChipBar({ label, note, children, className }: { label: string; note?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx('ui-chipbar is-wrap', className)}>
      <div role="group" aria-label={label}>
        {children}
      </div>
      {note && <span className="ui-fine">{note}</span>}
    </div>
  );
}

/* ---- Tables ---- */

export interface Column {
  label: ReactNode;
  /** Its share of the width (fr), or any grid track. Default 1. */
  width?: number | string;
  /** The column of actions: no heading, aligned to the end, the whole row's width on a phone. */
  actions?: boolean;
  /** The column's name on a phone, when `label` is not plain text. */
  name?: string;
}

const track = (width: Column['width']) => (typeof width === 'string' ? width : `minmax(0, ${width ?? 1}fr)`);

/**
 * Rows of records on a grid. The first column is the record's name (a bold
 * line and a quieter one); on a phone every other cell is shown under its
 * column's name, two to a line. With no rows, `empty` takes the table's place.
 */
export function DataTable({ columns, rows, empty, label, more, className }: {
  columns: readonly Column[];
  rows: readonly (readonly ReactNode[])[];
  empty?: ReactNode;
  label?: string;
  /** A last line under the rows (how many more there are, a link to all). */
  more?: ReactNode;
  className?: string;
}) {
  if (!rows.length && empty) return <>{empty}</>;
  const style = { '--ui-table-cols': columns.map((column) => track(column.width)).join(' ') } as CSSProperties;
  const name = (column: Column) => column.name ?? (typeof column.label === 'string' ? column.label : undefined);
  return (
    <div className={cx('ui-table', className)} role="table" aria-label={label}>
      <div className="ui-table-row ui-table-head" role="row" style={style}>
        {columns.map((column, index) => (
          <span key={index} role="columnheader">
            {column.actions ? <span className="ui-sr">{column.label}</span> : column.label}
          </span>
        ))}
      </div>
      {rows.map((row, index) => (
        <div key={index} className="ui-table-row" role="row" style={style}>
          {row.map((cell, column) => {
            const spec = columns[column];
            return (
              <span key={column} role="cell" className={column === 0 ? 'ui-table-title' : spec?.actions ? 'ui-table-acts' : undefined} data-l={column === 0 || spec?.actions ? undefined : spec && name(spec)}>
                {cell}
              </span>
            );
          })}
        </div>
      ))}
      {more && (
        <div className="ui-table-more" role="row">
          <span role="cell">{more}</span>
        </div>
      )}
    </div>
  );
}

/** A record's name in a table's first column: the name, and a quieter line. */
export function RowTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <>
      <b>{children}</b>
      {sub && <small>{sub}</small>}
    </>
  );
}

/* ---- Under a list ---- */

/** Page numbers near the current one, with gaps: 1 … 4 [5] 6 … 20. */
export function nearPages(page: number, pages: number): (number | null)[] {
  const near = [...new Set([1, page - 1, page, page + 1, pages])].filter((value) => value >= 1 && value <= pages).sort((a, b) => a - b);
  return near.flatMap((value, index) => (index && value - near[index - 1]! > 1 ? [null, value] : [value]));
}

/**
 * Under a list: which records are shown, the pages as links, and how many on
 * a page (`size`, usually a FilterSelect-like control from the caller).
 */
export function ListFooter({ range, page, pages, href, labels, size, className }: {
  range: ReactNode;
  page: number;
  pages: number;
  href: (page: number) => string;
  /** `page` holds `{page}`. */
  labels: { pages: string; previous: string; next: string; page: string };
  size?: ReactNode;
  className?: string;
}) {
  const named = (value: number) => labels.page.replace('{page}', String(value));
  const step = (to: number, icon: 'arrowLeft' | 'arrow', label: string) =>
    to < 1 || to > pages ? (
      <span className="is-off" aria-hidden="true">
        <Icon name={icon} className="" />
      </span>
    ) : (
      <Link href={href(to)} aria-label={label} title={label}>
        <Icon name={icon} className="" />
      </Link>
    );
  return (
    <div className={cx('ui-listfoot', className)}>
      <span className="ui-fine">{range}</span>
      {pages > 1 && (
        <nav aria-label={labels.pages}>
          {step(page - 1, 'arrowLeft', labels.previous)}
          {nearPages(page, pages).map((value, index) =>
            value === null ? (
              <span key={`gap-${index}`}>…</span>
            ) : value === page ? (
              <span key={value} className="is-current" aria-current="page" aria-label={named(value)}>
                {value}
              </span>
            ) : (
              <Link key={value} href={href(value)} aria-label={named(value)}>
                {value}
              </Link>
            ),
          )}
          {step(page + 1, 'arrow', labels.next)}
        </nav>
      )}
      {size}
    </div>
  );
}

/** A round select standing alone (每页 20, 排序): its word, the choice, a caret. */
export function PillSelect({ label, className, children, ...rest }: ComponentProps<'select'> & { label: ReactNode }) {
  return (
    <label className={cx('ui-pillselect', className)}>
      {label}
      <select {...rest}>{children}</select>
      <Icon name="chevronDown" className="" />
    </label>
  );
}

/** Small grey print under a list or beside a control. */
export function Fine({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx('ui-fine', className)}>{children}</p>;
}

/* ---- Charts and small controls ---- */

export interface Bar {
  key: string;
  /** Its share of the tallest bar, 0–1. */
  share: number;
  /** The whole value with its date, on hover and for a screen reader. */
  title: string;
  /** The tick under it; empty for most bars. */
  tick?: ReactNode;
}

/** Bars over time (the mockup's rs-chart): one bar a day or a month, a tick under some. */
export function BarChart({ bars, label, className }: { bars: Bar[]; label: string; className?: string }) {
  return (
    <div className={cx('ui-bars', className)} role="img" aria-label={label}>
      {bars.map((bar) => (
        <div key={bar.key}>
          <i style={{ height: `${Math.max(0, Math.min(1, bar.share)) * 100}%` }} title={bar.title} />
          <small>{bar.tick ?? ' '}</small>
        </div>
      ))}
    </div>
  );
}

export interface Toggle {
  key: string;
  label: ReactNode;
  /** A small figure after the label. */
  note?: ReactNode;
  pressed: boolean;
  /** As a link to the same page with another choice; else `onClick`. */
  href?: string;
  onClick?: () => void;
}

/** Which figure a chart shows (the mockup's cn-fb / cn-sel): small pressed-or-not buttons. */
export function ToggleChips({ items, label, className }: { items: Toggle[]; label: string; className?: string }) {
  return (
    <div className={cx('ui-toggles', className)} role="group" aria-label={label}>
      {items.map((item) =>
        item.href ? (
          <Link key={item.key} href={item.href} className="ui-toggle" aria-current={item.pressed ? 'true' : undefined} scroll={false}>
            {item.label}
            {item.note !== undefined && <small>{item.note}</small>}
          </Link>
        ) : (
          <button key={item.key} type="button" className="ui-toggle" aria-pressed={item.pressed} onClick={item.onClick}>
            {item.label}
            {item.note !== undefined && <small>{item.note}</small>}
          </button>
        ),
      )}
    </div>
  );
}

export interface Pick {
  value: string;
  label: ReactNode;
  note?: ReactNode;
  disabled?: boolean;
  /** Why it cannot be picked, in the warning colour. */
  why?: ReactNode;
  /** Before the words: an avatar (the mock-up's `.pick.col .pk .av`). */
  lead?: ReactNode;
}

/**
 * One of a few choices as cards with a radio (the mockup's pick / pk). Pass
 * `value` and `onChange`, or `defaultValue` inside a form. `column` stacks
 * them; otherwise two to a row.
 */
export function ChoiceCards({
  name,
  items,
  value,
  defaultValue,
  onChange,
  label,
  column = false,
  className,
}: {
  name: string;
  items: Pick[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  label?: string;
  column?: boolean;
  className?: string;
}) {
  return (
    <div className={cx('ui-picks', column && 'is-col', className)} role="radiogroup" aria-label={label}>
      {items.map((item) => (
        <label key={item.value} className={cx('ui-pick', item.disabled && 'is-off', item.lead !== undefined && 'has-lead')}>
          <input
            type="radio"
            name={name}
            value={item.value}
            disabled={item.disabled}
            {...(value !== undefined ? { checked: value === item.value, onChange: () => onChange?.(item.value) } : { defaultChecked: defaultValue === item.value })}
          />
          {item.lead}
          <span>
            <b>{item.label}</b>
            {item.note && <small>{item.note}</small>}
            {item.why && <small className="ui-pick-why">{item.why}</small>}
          </span>
        </label>
      ))}
    </div>
  );
}

/** A short number in a sentence (the mockup's mini-in): round, right-aligned. `narrow` for two digits. */
export function MiniInput({ narrow = false, invalid = false, className, ...rest }: ComponentProps<'input'> & { narrow?: boolean; invalid?: boolean }) {
  return <input className={cx('ui-mini', narrow && 'is-narrow', className)} aria-invalid={invalid || undefined} {...rest} />;
}

/** Words around a MiniInput on one line (the mockup's fee): "每人最多 [20] 次". */
export function InlineFields({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('ui-inline', className)}>{children}</span>;
}

/** Things side by side that wrap (the mockup's row-wrap): buttons under a record. */
export function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('ui-row', className)}>{children}</div>;
}

/** Code or JSON, as is (the mockup's cn-code); `summary` folds it away. */
export function CodeBlock({ children, summary, className }: { children: ReactNode; summary?: ReactNode; className?: string }) {
  const pre = <pre className={cx('ui-code', className)}>{children}</pre>;
  if (!summary) return pre;
  return (
    <details className="ui-fold">
      <summary>{summary}</summary>
      {pre}
    </details>
  );
}

/** Anything folded away under a short line (the mockup's cx-det): "▸ 高级设置", "▸ 3 项". */
export function Fold({ summary, children, className, open }: { summary: ReactNode; children: ReactNode; className?: string; open?: boolean }) {
  return (
    <details className={cx('ui-fold', className)} open={open}>
      <summary>{summary}</summary>
      <div className="ui-fold-body">{children}</div>
    </details>
  );
}

/** Small checkboxes side by side that wrap (the mockup's cx-ops): which of a few things apply. */
export function CheckRow({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx('ui-checkrow', className)} role="group" aria-label={label}>
      {children}
    </div>
  );
}
