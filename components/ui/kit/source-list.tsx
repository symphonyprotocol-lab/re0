import type { ComponentProps, ReactNode } from 'react';
import { Icon, type IconName } from '@/components/ui/icons';
import './source-list.css';

/*
 * Sources grouped by the source policy: mock-up v48 `.srcs`, `.sg`, `.srow`
 * and `.pol`. The publish dialog lists a Ree's sources with them, and
 * 来源策略 (/legal/source) lists the policy table. No state, so a server
 * component can render them too.
 */

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/** The rounded box the groups and rows sit in; `upload` for the owner's own uploads. */
export function SourceList({ upload = false, className, children }: { upload?: boolean; className?: string; children: ReactNode }) {
  return <div className={cx('ui-srcs', upload && 'is-upl', className)}>{children}</div>;
}

/**
 * A group's head: an icon, its name in bold, then what it means. `tone`
 * colours the whole line (禁止 red, 你上传的 coral); `children` come after
 * the note, such as a pill.
 */
export function SourceGroup({ icon, title, note, tone, children }: { icon: IconName; title: ReactNode; note?: ReactNode; tone?: 'deny' | 'upl'; children?: ReactNode }) {
  return (
    <div className={cx('ui-sg', tone && `is-${tone}`)}>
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
 * One source: its title (an icon before it if given), its pill and an
 * action on the right, and a line under it across the row. `meta` is how
 * that line reads: `url` an address in mono, `file` an upload's size and
 * status, `note` a sentence.
 */
export function SourceRow({ icon, title, pol, action, sub, meta = 'url' }: { icon?: IconName; title: ReactNode; pol?: ReactNode; action?: ReactNode; sub?: ReactNode; meta?: 'url' | 'file' | 'note' }) {
  return (
    <div className="ui-srow">
      <span className="ui-srow-t">
        {icon && <Icon name={icon} className="" />}
        {title}
      </span>
      {(action || pol) && (
        <span className="ui-srow-a">
          {action}
          {pol}
        </span>
      )}
      {sub ? <span className={cx('ui-srow-u', meta !== 'url' && `is-${meta}`)}>{sub}</span> : null}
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
