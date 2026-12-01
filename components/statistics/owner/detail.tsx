import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { Pagination } from '@/components/ui/kit/choices';
import { Badge } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import { fill, formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import { locatorLabel, type CitationSnapshot } from '@/lib/domain/answer';
import './owner-stats.css';

/*
 * Parts of the owner's statistics (`/rees/[id]/statistics`,
 * `/workspace/answers`, `/workspace/sources`). No hooks, so the server
 * renders them. The console has its own in components/statistics/shared.tsx.
 */

/** A page's title, with who can see it. */
export function OwnerHeading({ title, lede, tag }: { title: string; lede: string; tag: string }) {
  return (
    <header className="ostat-title">
      <div>
        <h1 className="ui-h1">{title}</h1>
        <p>{lede}</p>
      </div>
      <Badge icon="lock">{tag}</Badge>
    </header>
  );
}

/** The way back to 我的 Ree, above the title of the pages that cover all of them. */
export function OwnerBack({ t }: { t: Messages }) {
  return (
    <Link href="/rees" className="ui-link ostat-back">
      <Icon name="arrowLeft" className="" />
      {t.rees.title}
    </Link>
  );
}

export interface Figure {
  label: string;
  value: string;
  note?: string;
  /** What the figure counts, to look through. */
  href?: string;
}

export function OwnerFigures({ items }: { items: Figure[] }) {
  return (
    <ul className="ostat-figures">
      {items.map(({ label, value, note, href }) => {
        const body = (
          <>
            <b>{value}</b>
            <span>{label}</span>
            {note && <small>{note}</small>}
          </>
        );
        return (
          <li key={label}>
            {href ? (
              <Link href={href} className="ostat-figure">
                {body}
              </Link>
            ) : (
              <div className="ostat-figure">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A table; on a phone each row is a block, with each cell named by its column. The first column names the row. */
export function OwnerTable({ label, heads, rows, empty }: { label: string; heads: string[]; rows: { key: string; cells: ReactNode[] }[]; empty: ReactNode }) {
  if (!rows.length) return <>{empty}</>;
  return (
    <table className="ostat-table">
      <caption className="ui-sr">{label}</caption>
      <thead>
        <tr>
          {heads.map((head) => (
            <th key={head} scope="col">
              {head}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            {row.cells.map((cell, index) => (
              <td key={heads[index]} data-label={index ? heads[index] : undefined}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Nothing in the list. It sits inside the list's card, so it is not a card itself. */
export function OwnerEmpty({ icon, title, body, action }: { icon: IconName; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="ui-state ostat-empty">
      <span className="ui-state-icon">
        <Icon name={icon} className="" />
      </span>
      <h2>{title}</h2>
      <p>{body}</p>
      {action && <div className="ui-state-actions">{action}</div>}
    </div>
  );
}

export function OwnerPager({ t, locale, page, size, total, href }: { t: Messages; locale: Locale; page: number; size: number; total: number; href: (page: number) => string }) {
  const p = t.statistics.pager;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, page), pages);
  const n = (value: number) => formatNumber(value, locale);
  return (
    <div className="ostat-foot">
      <span className="ui-small">{total ? fill(p.range, { from: n((current - 1) * size + 1), to: n(Math.min(current * size, total)), total: n(total) }) : p.empty}</span>
      <Pagination page={current} pages={pages} hrefs={{ previous: current > 1 ? href(current - 1) : null, next: current < pages ? href(current + 1) : null }} />
    </div>
  );
}

/** The question, and the answer once it is opened. */
export function OwnerAnswerCell({ question, answer, t }: { question: string; answer: string; t: Messages }) {
  const d = t.statistics.detail;
  return (
    <>
      <b>{question || d.noQuestion}</b>
      <details className="ostat-answer">
        <summary>{d.readAnswer}</summary>
        <div>{answer}</div>
      </details>
    </>
  );
}

export function OwnerCitationCell({ citation, t, locale }: { citation: CitationSnapshot | null; t: Messages; locale: Locale }) {
  if (!citation) return <>{t.statistics.detail.noSource}</>;
  return (
    <>
      {citation.title}
      <small>{locatorLabel(citation.locator, locale)}</small>
    </>
  );
}

export function OwnerTakenDown({ t }: { t: Messages }) {
  return (
    <Badge tone="err" icon="shield">
      {t.statistics.workspace.takenDown}
    </Badge>
  );
}
