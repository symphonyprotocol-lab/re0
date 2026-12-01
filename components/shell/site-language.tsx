'use client';

import { Icon } from '@/components/ui/icons';
import { Menu } from '@/components/ui/kit/menu';
import { useLanguageChoices } from '@/components/ui/language-menu';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { HTML_LANG, LOCALE_NAMES } from '@/i18n/locale';

/** The language, the same choice everywhere (`useLanguageChoices`): its own name, or 中 / EN on a phone. Its look is site-frame.css. */
export function SiteLanguage({ signedIn }: { signedIn: boolean }) {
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
