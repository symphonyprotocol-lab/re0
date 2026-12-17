import type { CSSProperties, ReactNode } from 'react';
import './data-table.css';

/** A cell: its content, and on a phone the column's name before it (`label`). */
export interface DataCell {
  content: ReactNode;
  /** The column's name, shown above the cell on a phone, where the header row is hidden. */
  label?: string;
  /** On a phone, the cell takes the whole row (a title, or a row's buttons). */
  wide?: boolean;
  className?: string;
  /** For a header cell that sorts. */
  sort?: 'ascending' | 'descending' | 'none';
}

export interface DataRow {
  key: string;
  cells: readonly (DataCell | ReactNode)[];
  selected?: boolean;
}

const isCell = (value: DataCell | ReactNode): value is DataCell => typeof value === 'object' && value !== null && 'content' in value;

/**
 * A table drawn as a grid of rows (the mock-up's `.adm-tbl` / `.adm-r`):
 * a header row on the page's grey, a line between rows, `selected` rows in
 * coral. `columns` is the grid template. On a phone (≤ 880px) the header
 * row is hidden and the cells fall into two columns, each under its own
 * `label` (`data-l`); `wide` cells take a whole row. `stack="phone"` keeps
 * it a table down to 681px and stacks it only on a phone (≤ 680px, the
 * account pages' phone width), for a table with the room (the account
 * ledger). `foot` is a last line under the rows. A page that wants other
 * phone columns sets them in its own CSS through `className`.
 *
 * The only stylesheet with the bare `.ui-table` / `.ui-table-row` rules:
 * records.tsx's table draws through this one.
 */
export function DataTable({ label, columns, head, rows, foot, className, stack = 'tablet' }: {
  label?: string;
  columns: string;
  head: readonly (DataCell | ReactNode)[];
  rows: readonly DataRow[];
  foot?: ReactNode;
  className?: string;
  stack?: 'tablet' | 'phone';
}) {
  const cell = (value: DataCell | ReactNode, index: number, role: 'columnheader' | 'cell') => {
    const item: DataCell = isCell(value) ? value : { content: value };
    const classes = [item.wide ? 'is-wide' : '', item.className ?? ''].filter(Boolean).join(' ') || undefined;
    return (
      <span key={index} role={role} className={classes} data-l={role === 'cell' ? item.label : undefined} aria-sort={role === 'columnheader' ? item.sort : undefined}>
        {item.content}
      </span>
    );
  };
  return (
    <div className={['ui-table', stack === 'phone' ? 'is-stack-phone' : '', className ?? ''].filter(Boolean).join(' ')} role="table" aria-label={label} style={{ '--ui-table-cols': columns } as CSSProperties}>
      <div className="ui-table-row is-head" role="row">
        {head.map((value, index) => cell(value, index, 'columnheader'))}
      </div>
      {rows.map((row) => (
        <div key={row.key} className={`ui-table-row${row.selected ? ' is-selected' : ''}`} role="row">
          {row.cells.map((value, index) => cell(value, index, 'cell'))}
        </div>
      ))}
      {foot && (
        <div className="ui-table-foot" role="row">
          <span role="cell">{foot}</span>
        </div>
      )}
    </div>
  );
}
