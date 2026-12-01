import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { UI_ROOT } from '@/components/ui/kit/root';
import './account.css';

/*
 * The frame of the account's own pages (/settings, /settings/identity,
 * /notifications, /activities), from v45's 账户, 通知, 活动 and 身份验证.
 * Nothing here has state, so server and client components both use it.
 */

/** A page: its heading, then what it holds. `narrow` is v45's 820px column, `list` its 900px one. */
export function AccountPage({ title, lede, width, back, aside, children }: {
  title: ReactNode;
  lede?: ReactNode;
  width?: 'narrow' | 'list';
  back?: { href: string; label: string };
  /** Beside the heading. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className={`${UI_ROOT} ui-page`}>
      <div className={`ui-page-in acct-page${width ? ` is-${width}` : ''}`}>
        {back && <BackLink {...back} />}
        <PageHead title={title} lede={lede} aside={aside} />
        {children}
      </div>
    </main>
  );
}

export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="ui-link acct-back">
      <Icon name="arrowLeft" className="" />
      {label}
    </Link>
  );
}

export function PageHead({ title, lede, aside }: { title: ReactNode; lede?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="acct-head">
      <div>
        <h1 className="ui-h1">{title}</h1>
        {lede && <p>{lede}</p>}
      </div>
      {aside}
    </header>
  );
}

/** One white card with its heading. */
export function Section({ id, title, aside, className = '', children }: { id?: string; title?: ReactNode; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section id={id} className={`ui-card acct-card ${className}`.trim()}>
      {title && (
        <div className="acct-card-head">
          <h2>{title}</h2>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

/** A line of a list: what it is on the left, its state and its buttons on the right. */
export function Row({ icon, title, note, done = false, children }: { icon?: ReactNode; title: ReactNode; note?: ReactNode; done?: boolean; children?: ReactNode }) {
  return (
    <div className="acct-row">
      {icon && <span className={`acct-row-icon${done ? ' is-done' : ''}`}>{icon}</span>}
      <div className="acct-row-text">
        {title}
        {note}
      </div>
      {children && <div className="acct-row-acts">{children}</div>}
    </div>
  );
}

/** A ticked list of what something comes with. */
export function Perks({ items }: { items: string[] }) {
  return (
    <ul className="acct-perks">
      {items.map((item) => (
        <li key={item}>
          <Icon name="check" className="" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** The figures of a list, side by side. */
export function Figures({ items }: { items: { label: ReactNode; value: ReactNode }[] }) {
  return (
    <dl className="acct-figures">
      {items.map((item, index) => (
        <div key={index}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface AccountNavItem {
  href: string;
  label: string;
  icon: IconName;
  current: boolean;
}

/** The account's parts: a column beside the page, or pills above it on a narrow screen. */
export function AccountNav({ label, items }: { label: string; items: AccountNavItem[] }) {
  return (
    <nav className="acct-nav" aria-label={label}>
      {items.map((item) => (
        <Link key={item.href} href={item.href} aria-current={item.current ? 'page' : undefined}>
          <Icon name={item.icon} className="" />
          <span>{item.label}</span>
        </Link>
      ))}
    </nav>
  );
}
