'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { HTML_LANG, LOCALE_NAMES } from '@/i18n/locale';
import { ADMIN_SESSION_IDLE_MS } from '@/lib/constants';
import type { RecoveryNotice } from '@/lib/services/admin-recovery';
import { CI, type ConsoleIconName } from '@/components/admin/console-icon';
import { RouteMotion } from '@/components/shell/workspace-main';
import { useLanguageChoices } from '@/components/ui/language-menu';
import { Menu } from '@/components/ui/kit/menu';
import { UI_ROOT } from '@/components/ui/kit/root';
import { Badge } from '@/components/ui/kit/parts';
import { ToastProvider } from '@/components/ui/toast';
import './console.css';

export type ConsoleEnvironment = 'production' | 'preview' | 'development';

type NavKey = 'overview' | 'traffic' | 'models' | 'firecrawl' | 'rate-limits' | 'pricing' | 'redeem-codes' | 'invites' | 'users' | 'verifications' | 'model-calls' | 'knowledge-costs' | 'kyc' | 'purchases' | 'payouts' | 'payout-history' | 'rees' | 'posts' | 'bounties' | 'audit' | 'sql' | 'administrators';
/** In the mockup's navigation, not built yet: shown, never a link. */
type SoonKey = 'mcp' | 'policy';
type NavItem = { key: NavKey; icon: ConsoleIconName } | { key: SoonKey; icon: ConsoleIconName; soon: true; tag?: 'new' };

/* The mockup's groups, order and glyphs (CN_NAV). */
const NAV: { group: 'platform' | 'usageCosts' | 'trust' | 'governance'; items: NavItem[] }[] = [
  {
    group: 'platform',
    items: [
      { key: 'overview', icon: 'chart' },
      { key: 'traffic', icon: 'activity' },
      { key: 'models', icon: 'cpu' },
      { key: 'firecrawl', icon: 'globe' },
      { key: 'rate-limits', icon: 'clock' },
      { key: 'pricing', icon: 'coins' },
      { key: 'redeem-codes', icon: 'gift' },
      { key: 'invites', icon: 'hand' },
      { key: 'users', icon: 'users' },
      { key: 'verifications', icon: 'check' },
    ],
  },
  { group: 'usageCosts', items: [{ key: 'model-calls', icon: 'flask' }, { key: 'knowledge-costs', icon: 'file' }] },
  {
    group: 'trust',
    items: [
      { key: 'kyc', icon: 'eye' },
      { key: 'purchases', icon: 'wallet' },
      { key: 'payouts', icon: 'coins' },
      { key: 'payout-history', icon: 'list' },
    ],
  },
  {
    group: 'governance',
    items: [
      { key: 'rees', icon: 'book' },
      { key: 'posts', icon: 'msg' },
      { key: 'bounties', icon: 'trophy' },
      { key: 'mcp', icon: 'plug', soon: true, tag: 'new' },
      { key: 'policy', icon: 'shield', soon: true, tag: 'new' },
      { key: 'audit', icon: 'list' },
      { key: 'sql', icon: 'term' },
      { key: 'administrators', icon: 'key' },
    ],
  },
];

interface ConsoleShellState {
  environment: ConsoleEnvironment;
  /** Administrator recovery steps of the past week, which every page shows. */
  recoveries: RecoveryNotice[];
}

const ConsoleShellContext = createContext<ConsoleShellState>({ environment: 'production', recoveries: [] });

export function useConsoleShell(): ConsoleShellState {
  return useContext(ConsoleShellContext);
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}` : (words[0] ?? 'AD').slice(0, 2);
  return letters.toUpperCase();
}

/** The mark and name, back to the site (the mockup's brand at console size). */
export function ConsoleBrand() {
  const { t } = useI18n();
  return (
    <Link className="cn-brand" href="/" aria-label={t.common.brand}>
      <span className="cn-bub" aria-hidden="true">
        0
      </span>
      re0
    </Link>
  );
}

/** The language: a round button with the current one, the others in a menu (the console's own size of the site's). */
export function ConsoleLanguage() {
  const { t, locale } = useI18n();
  const { items, busy } = useLanguageChoices(false);
  return (
    <Menu
      label={fill(t.common.language.current, { name: LOCALE_NAMES[locale] })}
      menuLabel={t.common.language.label}
      triggerClassName="cn-lang"
      busy={busy}
      trigger={
        <>
          <CI name="globe" />
          <span className="cn-lang-full" lang={HTML_LANG[locale]}>
            {LOCALE_NAMES[locale]}
          </span>
          <span className="cn-lang-short" lang={HTML_LANG[locale]}>
            {locale === 'zh' ? '中' : 'EN'}
          </span>
          <CI name="chevd" className="cn-caret" />
        </>
      }
    >
      {items.map((item) => {
        const shared = { role: 'menuitemradio', 'aria-checked': item.checked, className: 'ui-menu-item', lang: item.lang } as const;
        const content = (
          <>
            <span>{item.label}</span>
            {item.checked && <CI name="check" />}
          </>
        );
        return item.href ? (
          <a key={item.label} {...shared} href={item.href} hrefLang={item.hrefLang} data-locale-switch="" onClick={(event) => item.onSelect(event)}>
            {content}
          </a>
        ) : (
          <button key={item.label} type="button" {...shared} onClick={() => item.onSelect()}>
            {content}
          </button>
        );
      })}
    </Menu>
  );
}

/** The signed-in administrator's initials; the menu under them says who, the session's idle limit, and signs out. */
function ConsoleMe({ name, email }: { name: string; email: string }) {
  const { t } = useI18n();
  const c = t.console;
  return (
    <Menu label={fill(c.nav.me, { name })} triggerClassName="cn-me" trigger={initials(name)}>
      <div className="cn-who">
        <b>{name}</b>
        <small>{email}</small>
        <small>{fill(c.nav.session, { minutes: ADMIN_SESSION_IDLE_MS / 60_000 })}</small>
      </div>
      <Link href="/" role="menuitem" className="ui-menu-item">
        <CI name="arrowLeft" />
        <span>{c.nav.backToSite}</span>
      </Link>
      <form action="/api/admin/auth/logout" method="post" className="cn-menu-form">
        <button type="submit" role="menuitem" className="ui-menu-item">
          <CI name="logout" />
          <span>{c.nav.signOut}</span>
        </button>
      </form>
    </Menu>
  );
}

/**
 * The console frame (the mockup's 管理后台): the top bar with the mark, the
 * console's label, the environment, the language and the administrator; the
 * pages by group on the left, and on a phone in a menu above the page. Each
 * page renders its content and the foot line through `ConsolePage`.
 */
export function ConsoleShell({
  name,
  email,
  environment,
  pendingVerifications,
  pendingKyc = 0,
  openPayouts = 0,
  recoveries = [],
  children,
}: {
  name: string;
  email: string;
  environment: ConsoleEnvironment;
  pendingVerifications: number;
  pendingKyc?: number;
  openPayouts?: number;
  recoveries?: RecoveryNotice[];
  children: ReactNode;
}) {
  const { t, locale } = useI18n();
  const c = t.console;
  const pathname = usePathname();
  const phoneMenu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (phoneMenu.current) phoneMenu.current.open = false;
  }, [pathname]);
  const counts: Partial<Record<NavKey, number>> = { verifications: pendingVerifications, kyc: pendingKyc, payouts: openPayouts };
  const isCurrent = (key: NavKey) => pathname === `/admin/${key}` || pathname.startsWith(`/admin/${key}/`);
  const current = NAV.flatMap((group) => group.items).find((item) => !('soon' in item) && isCurrent(item.key as NavKey)) ?? NAV[0]!.items[0]!;

  const links = NAV.map(({ group, items }) => (
    <div key={group} role="group" aria-label={c.nav[group]} className="cn-navgroup">
      <div className="cn-group" aria-hidden="true">
        {c.nav[group]}
      </div>
      {items.map((item) => {
        if ('soon' in item)
          return (
            <span key={item.key} className="cn-link" aria-disabled="true" title={c.nav.soon}>
              <CI name={item.icon} />
              {c.nav[item.key]}
              {item.tag === 'new' && <span className="cn-new">{c.nav.new}</span>}
            </span>
          );
        const count = counts[item.key];
        const on = isCurrent(item.key);
        return (
          <Link key={item.key} href={`/admin/${item.key}`} className="cn-link" aria-current={on ? 'page' : undefined}>
            <CI name={item.icon} />
            {c.nav[item.key]}
            {count ? <span className="cn-cnt">{formatNumber(count, locale)}</span> : null}
          </Link>
        );
      })}
    </div>
  ));

  return (
    <ConsoleShellContext.Provider value={{ environment, recoveries }}>
      {/* The new design's toast, as in the site's frame (the root layout's is the old look). */}
      <ToastProvider className={UI_ROOT}>
      <div className={`${UI_ROOT} ui-dense cn-app`}>
        <header className="cn-top">
          <ConsoleBrand />
          <span className="cn-lbl">{c.nav.admin}</span>
          <span className="cn-env">
            <Badge tone={environment === 'production' ? 'ok' : 'warn'}>{c.nav.environmentBadge[environment]}</Badge>
          </span>
          <span className="cn-sp" />
          <ConsoleLanguage />
          <ConsoleMe name={name} email={email} />
        </header>
        <div className="cn-body">
          <nav className="cn-nav" aria-label={c.nav.label}>
            {links}
          </nav>
          <RouteMotion className="cn-col">
            <details className="cn-pm" ref={phoneMenu}>
              <summary>
                <CI name={current.icon} />
                {c.nav[current.key]}
                <span className="cn-sp" />
                {c.nav.menu}
                <CI name="chevd" className="cn-caret" />
              </summary>
              <nav aria-label={c.nav.label}>{links}</nav>
            </details>
            {children}
          </RouteMotion>
        </div>
      </div>
      </ToastProvider>
    </ConsoleShellContext.Provider>
  );
}
