import type { ComponentProps, ReactNode } from 'react';
import { Icon, type IconName } from '@/components/ui/icons';
import './source-list.css';

/*
 * Sources grouped by the source policy: mock-up v48 `.srcs`, `.sg`, `.srow`
 * and `.pol`. The publish dialog lists a Ree's sources with them, and
 * 来源策略 (/legal/source) lists the rules and the policy table. No state,
 * so a server component can render them too.
 *
 * The look is one; the markup follows what it holds. As `div` (the
 * default) they are boxes. As `dl` a list's groups are terms and their
 * meanings. As `table` the list is a table whose header row is read but
 * not shown, and each row is a row of cells: domain, rule, then the line
 * under them. Explicit roles keep the table a table to assistive
 * technology although its parts are laid out as blocks and grids.
 */

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

type ListProps = { upload?: boolean; className?: string; children: ReactNode };

/** The rounded box the groups and rows sit in; `upload` for the owner's own uploads. */
export function SourceList(props: ListProps & ({ as?: 'div' | 'dl' } | { as: 'table'; columns: readonly [string, string, string] })) {
  const { upload = false, className, children } = props;
  const names = cx('ui-srcs', upload && 'is-upl', className);
  if (props.as === 'table') {
    return (
      <table className={names} role="table">
        <thead className="ui-sr" role="rowgroup">
          <tr role="row">
            {props.columns.map((column) => (
              <th key={column} scope="col" role="columnheader">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">{children}</tbody>
      </table>
    );
  }
  if (props.as === 'dl') return <dl className={names}>{children}</dl>;
  return <div className={names}>{children}</div>;
}

/**
 * A group's head: an icon, its name in bold, then what it means. `tone`
 * colours the whole line (禁止 red, 你上传的 coral); `children` come after
 * the note, such as a pill. In a `dl` list (`as="dl"`) the icon and name
 * are the term and the note its meaning.
 */
export function SourceGroup({ icon, title, note, tone, as = 'div', children }: { icon: IconName; title: ReactNode; note?: ReactNode; tone?: 'deny' | 'upl'; as?: 'div' | 'dl'; children?: ReactNode }) {
  const names = cx('ui-sg', tone && `is-${tone}`);
  if (as === 'dl') {
    return (
      <div className={names}>
        <dt>
          <Icon name={icon} className="" />
          <b>{title}</b>
        </dt>
        {note !== undefined && <dd>{note}</dd>}
        {children}
      </div>
    );
  }
  return (
    <div className={names}>
      <Icon name={icon} className="" />
      <b>{title}</b>
      {note !== undefined && <span>{note}</span>}
      {children}
    </div>
  );
}

export type PolicyTone = 'deny' | 'attr' | 'unk' | 'ok' | 'upl';

/** A source's rule as a small pill: 禁止, 需要署名, 未核实, 已署名, 文件… */
export function PolicyPill({ tone, icon, children }: { tone: PolicyTone; icon?: IconName; children: ReactNode }) {
  return (
    <span className={`ui-pol is-${tone}`}>
      {icon && <Icon name={icon} className="" />}
      {children}
    </span>
  );
}

/**
 * One source: its title (an icon before it if given; `mono` for a domain),
 * its pill and an action on the right, and a line under it across the row.
 * `meta` is how that line reads: `url` an address in mono, `file` an
 * upload's size and status, `note` a sentence. As `tr` (in a `table` list)
 * the three are cells, and the last is there even when empty.
 */
export function SourceRow({ icon, title, mono = false, pol, action, sub, meta = 'url', as = 'div' }: {
  icon?: IconName;
  title: ReactNode;
  mono?: boolean;
  pol?: ReactNode;
  action?: ReactNode;
  sub?: ReactNode;
  meta?: 'url' | 'file' | 'note';
  as?: 'div' | 'tr';
}) {
  const titleClass = cx('ui-srow-t', mono && 'is-mono');
  const subClass = cx('ui-srow-u', meta !== 'url' && `is-${meta}`);
  const heading = (
    <>
      {icon && <Icon name={icon} className="" />}
      {title}
    </>
  );
  if (as === 'tr') {
    return (
      <tr className="ui-srow" role="row">
        <td className={titleClass} role="cell">
          {heading}
        </td>
        <td className="ui-srow-a" role="cell">
          {action}
          {pol}
        </td>
        <td className={subClass} role="cell">
          {sub}
        </td>
      </tr>
    );
  }
  return (
    <div className="ui-srow">
      <span className={titleClass}>{heading}</span>
      {(action || pol) && (
        <span className="ui-srow-a">
          {action}
          {pol}
        </span>
      )}
      {sub ? <span className={subClass}>{sub}</span> : null}
    </div>
  );
}

/** The last row of a long group: how many more, pressed to show them. */
export function SourceMore({ children, ...rest }: Omit<ComponentProps<'button'>, 'className' | 'type'>) {
  return (
    <button type="button" className="ui-srow is-more" {...rest}>
      {children}
    </button>
  );
}
