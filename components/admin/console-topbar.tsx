'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Children, type ReactNode } from 'react';
import { useI18n } from '@/i18n/client';
import { formatDateTime } from '@/i18n/format';
import { useConsoleShell } from '@/components/admin/console-shell';
import { BackLink } from '@/components/ui/kit/records';
import { LinkTabs } from '@/components/ui/kit/choices';
import { Note } from '@/components/ui/kit/parts';

export interface Crumb {
  label: string;
  href?: string;
}

export interface ConsoleTab {
  label: ReactNode;
  href: string;
  active: boolean;
  /** A page not built yet: greyed, not a link; `title` says why. */
  disabled?: boolean;
  title?: string;
  /** How many wait there, beside the name. */
  count?: number;
}

/** A record's tabs, as addresses (the mockup's adm-tabs). */
export function ConsoleTabs({ tabs, label }: { tabs: ConsoleTab[]; label: string }) {
  return <LinkTabs label={label} items={tabs.map((tab) => ({ href: tab.href, label: tab.label, current: tab.active, disabled: tab.disabled, title: tab.title, count: tab.count }))} />;
}

/**
 * The top of a console page (the mockup's crumb): on a record, the way back
 * to the list it belongs to, by the list's name. The console's home and the
 * page itself are not shown: the navigation says where you are. Tabs, a
 * second row and actions, when a page still passes them here, follow it.
 */
export function ConsoleTopbar({
  crumbs,
  tabs,
  tabsLabel,
  secondRow,
  actions,
}: {
  crumbs: Crumb[];
  tabs?: ConsoleTab[];
  tabsLabel?: string;
  secondRow?: ReactNode;
  actions?: ReactNode;
}) {
  const parent = crumbs.length > 2 ? crumbs[crumbs.length - 2] : undefined;
  if (!parent?.href && !tabs?.length && !secondRow && !actions) return null;
  return (
    <>
      {parent?.href && <BackLink href={parent.href}>{parent.label}</BackLink>}
      {actions && <div className="cn-acts">{actions}</div>}
      {tabs?.length ? <ConsoleTabs tabs={tabs} label={tabsLabel ?? ''} /> : secondRow}
    </>
  );
}

/** Says that administrators were recovered, frozen or made owner in the past week; it cannot be dismissed. */
function RecoveryNotices() {
  const { t, locale } = useI18n();
  const { recoveries } = useConsoleShell();
  if (!recoveries.length) return null;
  const n = t.consoleRecovery.notice;
  return (
    <section aria-label={n.title}>
      <Note tone="warn" icon="shield">
        <span className="cn-recover">
          <b>{n.title}</b>
          <ul>
            {recoveries.map((item) => (
              <li key={item.id}>
                {[formatDateTime(item.createdAt, locale), (t.console.actions as Record<string, string>)[item.action] ?? item.action, item.email].filter(Boolean).join(' · ')}
              </li>
            ))}
          </ul>
          <span>
            {n.body} <Link href="/admin/audit?q=admin.recovery">{n.link}</Link>
          </span>
        </span>
      </Note>
    </section>
  );
}

/**
 * A console page: its content in the page's `main`, after the recovery
 * notices, and the console's foot line under it (the mockup's cn-foot).
 */
export function ConsolePage({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <main id="main" tabIndex={-1} className="cn-main">
      <RecoveryNotices />
      {Children.toArray(children)}
      <p className="cn-foot">{t.console.footer}</p>
    </main>
  );
}
