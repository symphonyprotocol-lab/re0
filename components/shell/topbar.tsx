'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Fragment, type ReactNode } from 'react';
import { useI18n } from '@/i18n/client';
import { Icon } from '@/components/ui/icons';

export interface Crumb {
  label: string;
  href?: string;
}

export interface ContextTab {
  label: string;
  href: string;
  active: boolean;
  icon?: Parameters<typeof Icon>[0]['name'];
}

/**
 * The bar every old signed-in page renders first (prototype app.js `shell`
 * / `workspaceHeader`, styles in ./shell.css): breadcrumbs (the way back
 * up), page actions, and an optional context row -- a Ree's tabs, the
 * settings tabs, or the wizard's steps -- that scrolls sideways on a phone.
 * The site's header above it scrolls away; this bar then sticks to the top.
 *
 * On a phone it is the page's title row: the last crumb as the title, with
 * ← to the nearest crumb above it, in place of the breadcrumbs.
 *
 * `mobileBack` is a Ree's pages on a phone (prototype `.ree-workspace-shell`):
 * the first row is only ← back and the Ree's name, and
 * `rowActions` (the public page link, a source's previous / next) sit at the
 * end of the context row at every width.
 */
export function Topbar({
  crumbs,
  tabs,
  tabsLabel,
  secondRow,
  actions,
  rowActions,
  mobileBack,
}: {
  crumbs: Crumb[];
  tabs?: ContextTab[];
  tabsLabel?: string;
  secondRow?: ReactNode;
  actions?: ReactNode;
  rowActions?: ReactNode;
  mobileBack?: { href: string; label: string; title: string };
}) {
  const { t } = useI18n();
  const nav = t.common.nav;
  const hasRow = Boolean(tabs?.length || secondRow);
  /* A phone's title row: the page's name, and ← to the nearest crumb above it that links somewhere. */
  const current = crumbs[crumbs.length - 1];
  const up = crumbs.slice(0, -1).reverse().find((crumb) => crumb.href);
  return (
    <>
      <header data-topbar className={`topbar${mobileBack ? ' ree-workspace-shell' : ''}`}>
        <div className="topbar-main">
          <div className="topbar-location">
            {mobileBack && (
              <div className="ree-mobile-location">
                <Link href={mobileBack.href} className="ree-mobile-back" aria-label={mobileBack.title} title={mobileBack.title}>
                  <Icon name="arrowLeft" className="" />
                </Link>
                <span title={mobileBack.label}>{mobileBack.label}</span>
              </div>
            )}
            {!mobileBack && current && (
              <div className="topbar-phone-title">
                {up?.href && (
                  <Link href={up.href} className="icon-btn" aria-label={`${t.common.actions.back} · ${up.label}`} title={up.label}>
                    <Icon name="arrowLeft" className="" />
                  </Link>
                )}
                <span title={current.label}>{current.label}</span>
              </div>
            )}
            <nav className="header-breadcrumbs" aria-label={nav.breadcrumb}>
              {crumbs.map((crumb, index) => {
                const last = index === crumbs.length - 1;
                return (
                  <Fragment key={`${crumb.label}-${index}`}>
                    {index > 0 && <Icon name="chevronRight" className="" />}
                    {crumb.href && !last ? (
                      <Link href={crumb.href} title={crumb.label}>
                        {crumb.label}
                      </Link>
                    ) : (
                      <span aria-current={last ? 'page' : undefined} title={crumb.label}>
                        {crumb.label}
                      </span>
                    )}
                  </Fragment>
                );
              })}
            </nav>
          </div>
          <div className="topbar-right">
            {/* No language or 返回官网 here: the site's header has them. */}
            {actions && <div className="flex items-center gap-2">{actions}</div>}
          </div>
        </div>
        {hasRow && (
          <div className="context-nav-row">
            {tabs ? (
              <nav aria-label={tabsLabel} className="header-tabs">
                {tabs.map((tab) => (
                  <Link
                    key={tab.href}
                    href={tab.href}
                    icon={tab.icon}
                    className={tab.active ? 'active' : undefined}
                    aria-current={tab.active ? 'page' : undefined}
                    ref={(node) => {
                      if (node && tab.active) node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                    }}
                  >
                    {tab.label}
                  </Link>
                ))}
              </nav>
            ) : (
              secondRow
            )}
            {rowActions && <div className="context-nav-actions">{rowActions}</div>}
          </div>
        )}
      </header>
      <div aria-hidden="true" className="topbar-spacer" />
    </>
  );
}
