'use client';

import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Menu } from '@/components/ui/kit/menu';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useLanguageChoices } from '@/components/ui/language-menu';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { HTML_LANG, LOCALE_NAMES } from '@/i18n/locale';
import '@/components/shell/site-frame.css';
import './bare-top.css';

/**
 * The header of a page outside the site's frame (sign-in, a share page):
 * the logo, the way back (`back`), the language and then the page's own
 * button (`children`), with the frame header's look. Its own
 * component because the frame's brings the post window and the account
 * menu with it.
 */
export function BareTop({ signedIn = false, back = true, children }: { signedIn?: boolean; back?: boolean; children?: ReactNode }) {
  const { t, locale } = useI18n();
  const { items, busy } = useLanguageChoices(signedIn);
  return (
    <header className={`${UI_ROOT} site-top bare-top`}>
      <Link href="/" className="site-brand" aria-label={t.ui.home}>
        <span className="site-brand-bubble">0</span>
        {t.ui.brand}
      </Link>
      {back && (
        <Link href="/" className="site-place bare-back">
          <Icon name="arrowLeft" className="" />
          {t.login.back}
        </Link>
      )}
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
      {children}
    </header>
  );
}
