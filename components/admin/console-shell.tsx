'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { usePathname } from 'next/navigation';
import { Fragment, createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { ADMIN_SESSION_IDLE_MS } from '@/lib/constants';
import type { RecoveryNotice } from '@/lib/services/admin-recovery';
import { CI, type ConsoleIconName } from '@/components/admin/console-icon';
import { BrandMark, BrandName } from '@/components/ui/brand-mark';
import { RouteMotion } from '@/components/shell/workspace-main';
import './console.css';

type NavKey = 'traffic' | 'model-calls' | 'knowledge-costs' | 'pricing' | 'redeem-codes' | 'invites' | 'overview' | 'users' | 'verifications' | 'purchases' | 'rees' | 'posts' | 'models' | 'firecrawl' | 'rate-limits' | 'audit' | 'kyc' | 'payouts' | 'payout-history' | 'administrators';
export type ConsoleEnvironment = 'production' | 'preview' | 'development';

/* Console navigation order and icons; group labels mark the first item in each category. */
const NAV: { key: NavKey; icon: ConsoleIconName }[] = [
  { key: 'overview', icon: 'layers' },
  { key: 'traffic', icon: 'chart' },
  { key: 'models', icon: 'code' },
  { key: 'firecrawl', icon: 'lock' },
  { key: 'rate-limits', icon: 'clock' },
  { key: 'pricing', icon: 'wallet' },
  { key: 'redeem-codes', icon: 'check' },
  { key: 'invites', icon: 'users' },
  { key: 'users', icon: 'users' },
  { key: 'verifications', icon: 'shield' },
  { key: 'model-calls', icon: 'clock' },
  { key: 'knowledge-costs', icon: 'file' },
  { key: 'kyc', icon: 'shield' },
  { key: 'purchases', icon: 'wallet' },
  { key: 'payouts', icon: 'check' },
  { key: 'payout-history', icon: 'clock' },
  { key: 'rees', icon: 'dot' },
  { key: 'posts', icon: 'file' },
  { key: 'audit', icon: 'file' },
  { key: 'administrators', icon: 'users' },
];

interface ConsoleShellState {
  collapsed: boolean;
  environment: ConsoleEnvironment;
  /** Administrator recovery steps of the past week, which every page shows. */
  recoveries: RecoveryNotice[];
  toggleCollapsed: () => void;
  openDrawer: () => void;
}

const ConsoleShellContext = createContext<ConsoleShellState>({ collapsed: false, environment: 'production', recoveries: [], toggleCollapsed: () => {}, openDrawer: () => {} });

/** The rail's folded state and the drawer, for the top bar each page renders (`ConsoleTopbar`). */
export function useConsoleShell(): ConsoleShellState {
  return useContext(ConsoleShellContext);
}

/** The RE0 mark beside the name (prototype `wordmark()`, icon.svg). */
export function ConsoleWordmark({ label }: { label: string }) {
  return (
    <Link className="wordmark" href="/" aria-label={label}>
      <BrandMark />
      <BrandName />
    </Link>
  );
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}` : (words[0] ?? 'AD').slice(0, 2);
  return letters.toUpperCase();
}

/**
 * The console frame (prototype suite.js `adminShell`, suite.css
 * `.console-*`, navigation.css): the sidebar with the console's pages in the
 * prototype's groups, the environment, the way back to the site and the
 * signed-in administrator with sign-out; on phones it opens as a drawer from
 * the top bar's menu button. On desktop it folds to an icon rail; the folded
 * state shares the workspace's `re0_sidebar` cookie (the prototype keeps one
 * `sidebarCollapsed` for both). Each page renders its fixed top bar and its
 * content through `ConsolePage`, inside `.console-main`.
 */
export function ConsoleShell({
  name,
  email,
  environment,
  pendingVerifications,
  openPayouts = 0,
  recoveries = [],
  initialCollapsed = false,
  children,
}: {
  name: string;
  email: string;
  environment: ConsoleEnvironment;
  initialCollapsed?: boolean;
  pendingVerifications: number;
  openPayouts?: number;
  recoveries?: RecoveryNotice[];
  children: ReactNode;
}) {
  const { t, locale } = useI18n();
  const c = t.console;
  const pathname = usePathname();
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setDrawer(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);
  const toggleCollapsed = () => {
    setCollapsed((value) => {
      document.cookie = `re0_sidebar=${value ? 'open' : 'collapsed'}; path=/; max-age=31536000; samesite=lax`;
      return !value;
    });
  };
  const badge = (key: NavKey) => (key === 'verifications' ? pendingVerifications : key === 'payouts' ? openPayouts : null);

  return (
    <ConsoleShellContext.Provider value={{ collapsed, environment, recoveries, toggleCollapsed, openDrawer: () => setDrawer(true) }}>
      <div className="console-app">
        <aside className={`console-sidebar ${collapsed ? 'is-collapsed' : ''} ${drawer ? 'mobile-open' : ''}`} id="sidebar">
          <div className="console-brand">
            <ConsoleWordmark label={t.common.brand} />
            <span>CONSOLE</span>
          </div>
          <button type="button" className="icon-btn sidebar-close" aria-label={c.nav.close} title={c.nav.close} onClick={() => setDrawer(false)}>
            <CI name="close" />
          </button>
          <div className="console-workspace">
            <span>
              <CI name="shield" />
            </span>
            <div>
              <strong>{c.nav.workspace}</strong>
              <small>{c.nav.environment[environment]}</small>
            </div>
          </div>
          <p className="nav-label">{c.nav.platform}</p>
          <nav aria-label={c.nav.label}>
            {NAV.map((item) => {
              const href = `/admin/${item.key}`;
              const active = pathname === href || pathname.startsWith(`${href}/`);
              const count = badge(item.key);
              return (
                <Fragment key={item.key}>
                  {item.key === 'model-calls' && <p className="nav-label">{c.nav.usageCosts}</p>}
                  {item.key === 'kyc' && <p className="nav-label">{c.nav.trust}</p>}
                  {item.key === 'rees' && <p className="nav-label">{c.nav.governance}</p>}
                  <Link href={href} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}>
                    <CI name={item.icon} />
                    <span>{c.nav[item.key]}</span>
                    {count !== null && <small>{formatNumber(count, locale)}</small>}
                  </Link>
                </Fragment>
              );
            })}
          </nav>
          <div className="console-sidebar-bottom">
            <div className="console-status">
              <i className="dot" />
              {fill(c.nav.session, { minutes: ADMIN_SESSION_IDLE_MS / 60_000 })}
            </div>
            <Link href="/" className="console-back">
              <CI name="external" />
              {c.nav.backToSite}
            </Link>
            <div className="console-user">
              <span className="avatar">{initials(name)}</span>
              <div>
                <strong>{name}</strong>
                <small>{email}</small>
              </div>
              <form action="/api/admin/auth/logout" method="post" style={{ display: 'contents' }}>
                <button type="submit" className="icon-btn" aria-label={c.nav.signOut} title={c.nav.signOut}>
                  <CI name="logout" />
                </button>
              </form>
            </div>
          </div>
        </aside>
        <RouteMotion className={`console-main ${collapsed ? 'sidebar-collapsed' : ''}`}>{children}</RouteMotion>
      </div>
    </ConsoleShellContext.Provider>
  );
}
