import type { CSSProperties, ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import './review-queue.css';

/*
 * A queue beside the item it opens (the mockup's adm-rv / aqr, 管理后台 ·
 * 盲测审核 and 申诉): a narrow column of people waiting for a decision, each a
 * link that opens it on the right, and the question-by-question rows of
 * what was asked (adm-tbl qa). Under 1100px the queue sits above the item.
 * No state: the open item is an address, so a server component renders it.
 */

/** The queue on the left (260px) and the open item on the right. */
export function QueueLayout({ label, queue, children }: { label: string; queue: ReactNode; children: ReactNode }) {
  return (
    <div className="ui-queue-layout">
      <nav className="ui-queue" aria-label={label}>
        {queue}
      </nav>
      <div className="ui-queue-open">{children}</div>
    </div>
  );
}

/** One person in the queue: an avatar, their name, a line or two under it, and a badge. */
export function QueueItem({ href, current, initials, color, name, lines, badge }: { href: string; current: boolean; initials: string; color?: string; name: ReactNode; lines: ReactNode[]; badge?: ReactNode }) {
  return (
    <Link href={href} className="ui-queue-item" aria-current={current ? 'page' : undefined} scroll={false}>
      <span className="ui-avatar" style={{ '--c': color ?? 'var(--color-re-c2)' } as CSSProperties} aria-hidden="true">
        {initials}
      </span>
      <span>
        <b>{name}</b>
        {lines.map((line, index) => (
          <small key={index}>{line}</small>
        ))}
      </span>
      {badge}
    </Link>
  );
}

export interface QaRow {
  /** The column's name, shown above the cell on a phone. */
  label: string;
  title: ReactNode;
  sub?: ReactNode;
  asideLabel: string;
  aside: ReactNode;
}

/** Rows of a question (or a source) and its answer, with a verdict on the right; `more` closes the list. */
export function QaRows({ rows, more }: { rows: QaRow[]; more?: ReactNode }) {
  return (
    <div className="ui-qa" role="list">
      {rows.map((row, index) => (
        <div key={index} className="ui-qa-row" role="listitem">
          <span className="ui-qa-main" data-l={row.label}>
            <b>{row.title}</b>
            {row.sub && <small>{row.sub}</small>}
          </span>
          <span className="ui-qa-aside" data-l={row.asideLabel}>
            {row.aside}
          </span>
        </div>
      ))}
      {more && (
        <div className="ui-qa-row is-more" role="listitem">
          {more}
        </div>
      )}
    </div>
  );
}
