'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { PlanUsage } from '@/lib/domain/billing';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { HTML_LANG, LOCALE_NAMES } from '@/i18n/locale';
import { stripLocale } from '@/i18n/paths';
import { AskDialog } from '@/components/ask/ask-dialog';
import { forgetAskDrafts } from '@/components/ask/drafts';
import { RouteMotion } from '@/components/shell/workspace-main';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { SignInLink } from '@/components/site/site-nav';
import { Icon, type IconName } from '@/components/ui/icons';
import { Menu } from '@/components/ui/kit/menu';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useLanguageChoices } from '@/components/ui/language-menu';
import { UserAvatar } from '@/components/ui/ree-avatar';
import { ToastProvider } from '@/components/ui/toast';
import './shell.css';
import './columns.css';
import './site-frame.css';

export interface ShellUser {
  /** The account's id: whose drafts the post window may show. */
  id: string;
  name: string;
  avatar: string | null;
  balance: number;
  /** Welcome credits included in `balance`: the 「含赠送」 note beside it. */
  welcome: number;
  /** Open debt (knowledge costs a failure kept that the balance could not cover), repaid from the next credits. */
  debt: number;
  plan: PlanUsage;
  reeCount: number;
  /** Unread in-app notices: the number on the bell. */
  unreadNotices: number;
  /** 活动 (`activitiesIndicator`): listed only while an activity is available to this account, with a dot when something calls for attention. */
  activities: { visible: boolean; dot: boolean };
}

/**
 * Every page's frame (docs/design/redesign-build.md): the header, the page,
 * the footer. One frame for both kinds of viewer -- `user` is null for a
 * visitor -- and one place for the post window and the toasts. The header
 * scrolls away, except on 首页 (`SiteHeader` `sticky`): elsewhere only a page's own bar
 * may stick.
 *
 * The header and the footer are the new design. The page between them is
 * either: a new page's outermost element is `.ui-page` and takes the whole
 * width; anything else is an old page, in the 1008px column and on the white
 * it was drawn for (site-frame.css).
 */
export function SiteFrame({ user, children }: { user: ShellUser | null; children: ReactNode }) {
  /* 首页 is the one page whose header stays at the top (v47). */
  const sticky = stripLocale(usePathname()) === '/';
  return (
    <ToastProvider className={UI_ROOT}>
      {user && <AskDialog owner={user.id} />}
      <div className="site-frame">
        <SiteHeader user={user} sticky={sticky} />
        <div className="xshell">
          <RouteMotion className="app-main">{children}</RouteMotion>
        </div>
        <SiteFooter visitor={!user} legal={!sticky} />
      </div>
    </ToastProvider>
  );
}

/** Which of the header's places the current page belongs to (`/en/explore` is Explore too). */
export function currentPlace(path: string): 'rees' | 'bounty' | 'mine' | 'pricing' | 'about' | null {
  const pathname = stripLocale(path);
  if (pathname === '/explore' || pathname.startsWith('/r/')) return 'rees';
  if (pathname === '/bounties' || pathname.startsWith('/bounties/')) return 'bounty';
  if (pathname.startsWith('/rees') || pathname.startsWith('/workspace')) return 'mine';
  if (pathname === '/pricing') return 'pricing';
  return pathname === '/about' ? 'about' : null;
}

function Brand() {
  const { t } = useI18n();
  return (
    <Link href="/" className="site-brand" aria-label={t.ui.home}>
      <span className="site-brand-bubble">0</span>
      {t.ui.brand}
    </Link>
  );
}

/** Scrolled this far, a header that stays at the top gets its shadow. */
const STUCK_AFTER_PX = 4;

/** Whether the page has scrolled past the top: only listened for while `on`. */
function useScrolled(on: boolean): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    if (!on) {
      setScrolled(false);
      return;
    }
    const update = () => setScrolled(window.scrollY > STUCK_AFTER_PX);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [on]);
  return scrolled;
}

/**
 * The site's one header, on every page (SiteFrame). `sticky` keeps it at the
 * top while the page scrolls, with a light shadow once it has (`is-stuck`);
 * only 首页 asks for it. Everywhere else it scrolls away and a page may have
 * its own bar that sticks instead.
 */
export function SiteHeader({ user, sticky = false }: { user: ShellUser | null; sticky?: boolean }) {
  const { t } = useI18n();
  const scrolled = useScrolled(sticky);
  const nav = t.ui.nav;
  const place = currentPlace(usePathname());
  const places: [string, string, boolean][] = user
    ? [
        ['/explore', nav.rees, place === 'rees'],
        ['/bounties', nav.bounty, place === 'bounty'],
        ['/rees', nav.mine, place === 'mine'],
      ]
    : [
        ['/explore', nav.rees, place === 'rees'],
        ['/bounties', nav.bounty, place === 'bounty'],
        ['/pricing', nav.pricing, place === 'pricing'],
        ['/about', nav.about, place === 'about'],
      ];
  return (
    <header className={`${UI_ROOT} site-top${sticky ? ' is-sticky' : ''}${sticky && scrolled ? ' is-stuck' : ''}`}>
      <Brand />
      <nav className="site-places" aria-label={nav.label}>
        {places.map(([href, label, current]) => (
          <Link key={href} href={href} className="site-place" aria-current={current ? 'page' : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <SiteLanguage signedIn={Boolean(user)} />
      {user ? (
        <>
          <NoticesLink unread={user.unreadNotices} />
          <AccountMenu user={user} />
        </>
      ) : (
        <>
          <SignInLink label={nav.login} className="ui-btn is-white is-sm site-login" />
          <SignInLink label={nav.signup} className="ui-btn is-primary is-sm" />
          <VisitorMenu />
        </>
      )}
    </header>
  );
}

function NoticesLink({ unread }: { unread: number }) {
  const { t, locale } = useI18n();
  const label = unread > 0 ? fill(t.ui.nav.unread, { n: formatNumber(unread, locale) }) : t.ui.nav.notices;
  return (
    <Link href="/notifications" className="ui-icon-btn" aria-label={label} title={label}>
      <Icon name="bell" className="" />
      {unread > 0 && (
        <span className="ui-count" aria-hidden="true">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </Link>
  );
}

/** The language, the same choice everywhere (`useLanguageChoices`): its own name, or 中 / EN on a phone. */
function SiteLanguage({ signedIn }: { signedIn: boolean }) {
  const { t, locale } = useI18n();
  const { items, busy } = useLanguageChoices(signedIn);
  return (
    <Menu
      label={fill(t.common.language.current, { name: LOCALE_NAMES[locale] })}
      menuLabel={t.common.language.label}
      triggerClassName="site-language"
      busy={busy}
      trigger={
        <>
          <Icon name="globe" className="" />
          <span className="site-language-name" lang={HTML_LANG[locale]}>
            {LOCALE_NAMES[locale]}
          </span>
          <span className="site-language-short" lang={HTML_LANG[locale]}>
            {locale === 'zh' ? '中' : 'EN'}
          </span>
          <Icon name="chevronDown" className="site-language-caret" />
        </>
      }
    >
      {items.map((item) => {
        const shared = { role: 'menuitemradio', 'aria-checked': item.checked, className: 'ui-menu-item', lang: item.lang } as const;
        const content = (
          <>
            <span>{item.label}</span>
            {item.checked && <Icon name="check" className="" />}
          </>
        );
        /* A plain link the language boundary leaves to the browser (locale-boundary.tsx): the whole page changes language. */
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

function MenuLink({ href, icon, className = '', current = false, children }: { href: string; icon: IconName; className?: string; current?: boolean; children: ReactNode }) {
  return (
    <Link href={href} role="menuitem" className={`ui-menu-item ${className}`.trim()} aria-current={current ? 'page' : undefined}>
      <Icon name={icon} className="" />
      {children}
    </Link>
  );
}

/**
 * The avatar's menu: the balance, then the account's own pages. A phone's
 * header has no room for the places, so Rees and 我的 Ree are here too.
 */
function AccountMenu({ user }: { user: ShellUser }) {
  const { t, locale } = useI18n();
  const nav = t.ui.nav;
  const pending = user.activities.visible && user.activities.dot;
  const path = stripLocale(usePathname());
  return (
    <Menu
      label={pending ? nav.accountPending : nav.account}
      triggerClassName="site-me"
      trigger={
        <>
          <UserAvatar avatar={user.avatar} name={user.name} className="size-full" />
          {pending && <i className="site-dot" aria-hidden="true" />}
        </>
      }
    >
      <Balance user={user} />
      <MenuLink href="/explore" icon="compass" className="site-phone-only" current={path === '/explore'}>
        <span>{nav.rees}</span>
      </MenuLink>
      <MenuLink href="/bounties" icon="trophy" className="site-phone-only" current={path === '/bounties'}>
        <span>{nav.bounty}</span>
      </MenuLink>
      <MenuLink href="/rees" icon="ree" current={path === '/rees'}>
        <span>{nav.mine}</span>
        <span className="ui-badge">{formatNumber(user.reeCount, locale)}</span>
      </MenuLink>
      <MenuLink href="/me/posts?tab=all" icon="chat" current={path === '/me/posts'}>
        <span>{nav.posts}</span>
      </MenuLink>
      <MenuLink href="/saved" icon="bookmark" current={path === '/saved'}>
        <span>{nav.saved}</span>
      </MenuLink>
      {user.activities.visible && (
        <MenuLink href="/activities" icon="gift" current={path === '/activities'}>
          <span>{nav.activities}</span>
          {pending && <span className="ui-badge">{nav.claim}</span>}
        </MenuLink>
      )}
      <MenuLink href="/settings?tab=account" icon="user" current={path === '/settings'}>
        <span>{nav.me}</span>
      </MenuLink>
      {/* A question waiting in this tab belongs to whoever wrote it: it goes with them. */}
      <form action="/api/auth/logout" method="post" role="none" onSubmit={forgetAskDrafts}>
        <button type="submit" role="menuitem" className="ui-menu-item">
          <Icon name="logout" className="" />
          <span>{nav.signOut}</span>
        </button>
      </form>
    </Menu>
  );
}

/**
 * What the account has: the available balance (Plan + welcome + Pack, the
 * same figure as the balance page; earned credits are apart and never spent
 * on their own), what is owed, and with a Plan how much of this period's
 * credits are used, amber from 90%. Its name says all of it in words.
 */
function Balance({ user }: { user: ShellUser }) {
  const { t, locale } = useI18n();
  const a = t.common.account;
  const { plan } = user;
  const n = (value: number) => formatNumber(value, locale);
  const status = `${plan.active ? a.member : a.free} · ${plan.active ? (plan.cancelAtPeriodEnd ? a.ending : a.active) : a.upgrade}`;
  const gift = user.welcome > 0 ? fill(a.summaryGift, { n: n(user.welcome) }) : '';
  const summary =
    (plan.active
      ? fill(a.summaryPlan, { total: n(user.balance), gift, used: n(plan.used), allowance: n(plan.allowance), remaining: n(plan.remaining) })
      : fill(a.summaryFree, { total: n(user.balance), gift })) + (user.debt > 0 ? fill(a.summaryDebt, { n: n(user.debt) }) : '');
  return (
    <Link href="/settings?tab=balance" role="menuitem" className={`ui-menu-item site-balance${plan.warn ? ' is-low' : ''}`} aria-label={`${status} · ${summary}`} title={summary}>
      <span>
        <strong>{user.name}</strong>
        <span className="site-balance-total">
          <b>{n(user.balance)}</b> {t.common.units.credits}
        </span>
        <small>{status}</small>
        {plan.active && (
          <>
            <span className="site-balance-meter">
              <i style={{ width: `${plan.percent}%` } as CSSProperties} />
            </span>
            <small>{fill(a.planUsed, { used: n(plan.used), allowance: n(plan.allowance) })}</small>
          </>
        )}
        {user.welcome > 0 && <small>{fill(a.includesWelcome, { n: n(user.welcome) })}</small>}
        {user.debt > 0 && <small className="site-balance-debt">{fill(a.owes, { n: n(user.debt) })}</small>}
      </span>
    </Link>
  );
}

/** A visitor's phone: the places the header has no room for, and 登录, which the narrowest ones have no room for either. */
function VisitorMenu() {
  const { t } = useI18n();
  const nav = t.ui.nav;
  const place = currentPlace(usePathname());
  return (
    <Menu label={nav.menu} className="site-phone-only" triggerClassName="ui-icon-btn" trigger={<Icon name="menu" className="" />}>
      <SignInLink label={nav.login} role="menuitem" className="ui-menu-item site-menu-login" icon={<Icon name="user" className="" />} />
      <MenuLink href="/explore" icon="compass" current={place === 'rees'}>
        <span>{nav.rees}</span>
      </MenuLink>
      <MenuLink href="/bounties" icon="trophy" current={place === 'bounty'}>
        <span>{nav.bounty}</span>
      </MenuLink>
      <MenuLink href="/pricing" icon="wallet" current={place === 'pricing'}>
        <span>{nav.pricing}</span>
      </MenuLink>
      <MenuLink href="/about" icon="info" current={place === 'about'}>
        <span>{nav.about}</span>
      </MenuLink>
    </Menu>
  );
}

/** Every page's last line. The site's content pages still end with their own small print, which has these links and more (content-page.tsx), so this one steps aside there (site-frame.css). */
/**
 * The mock-up's small print (`.h-foot`): 隐私 · 条款 in a pill. A visitor's
 * phone header has no places, so on phones the footer also lists them
 * (Rees, 悬赏, 价格, 关于); a signed-in phone has them in the account menu.
 * 首页 has its own small print over the wall (`legal` false), so there the
 * footer is only those phone places.
 */
function SiteFooter({ visitor, legal }: { visitor: boolean; legal: boolean }) {
  const { t } = useI18n();
  const nav = t.ui.nav;
  if (!visitor && !legal) return null;
  return (
    <footer className={`${UI_ROOT} site-foot${legal ? '' : ' is-phone-only'}`}>
      <nav aria-label={t.ui.footer.label}>
        {visitor && (
          <>
            <Link href="/explore" className="site-foot-phone">{nav.rees}</Link>
            <Link href="/bounties" className="site-foot-phone">{nav.bounty}</Link>
            <Link href="/pricing" className="site-foot-phone">{nav.pricing}</Link>
            <Link href="/about" className="site-foot-phone">{nav.about}</Link>
          </>
        )}
        {legal && (
          <>
            <Link href="/legal/privacy">{t.ui.footer.privacy}</Link>
            <Link href="/legal/terms">{t.ui.footer.terms}</Link>
          </>
        )}
      </nav>
    </footer>
  );
}
