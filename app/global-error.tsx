'use client';

import { useEffect, useState } from 'react';
import { HTML_LANG, isLocale, localeFromAcceptLanguage, type Locale } from '@/i18n/locale';
import { Page } from '@/components/ui/kit/page';
import { Button, buttonClass, StateCard } from '@/components/ui/kit/parts';
import './globals.css';

/*
 * Its own few words: this page stands in for the root layout, so no
 * messages reach it, and importing the dictionary would put all of it in
 * the browser bundle.
 */
const WORDS: Record<Locale, { title: string; body: string; retry: string; home: string }> = {
  zh: { title: '页面出错了', body: '这个页面没能显示出来。可以再试一次，或者先回到首页。', retry: '重试', home: '回到首页' },
  en: { title: 'Something went wrong', body: 'This page could not be shown. Try again, or go back to Home.', retry: 'Try again', home: 'Back to Home' },
};

/** The visitor's language as the browser knows it: the address's (`/en/…`), the language cookie, the browser's. */
function browserLocale(): Locale {
  const fromPath = location.pathname.split('/')[1];
  if (isLocale(fromPath)) return fromPath;
  const cookie = document.cookie.match(/(?:^|;\s*)re0_lang=([^;]*)/)?.[1];
  return isLocale(cookie) ? cookie : localeFromAcceptLanguage(navigator.language);
}

/**
 * The root layout itself failed: the whole document, with what happened,
 * 重试 and the way home. It starts in Chinese, the site's default, and
 * switches once the browser says otherwise.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [locale, setLocale] = useState<Locale>('zh');
  useEffect(() => setLocale(browserLocale()), []);
  useEffect(() => console.error(error), [error]);
  const w = WORDS[locale];
  return (
    <html lang={HTML_LANG[locale]}>
      <body className="min-h-dvh font-sans">
        <Page width="narrow">
          <StateCard
            error
            icon="alert"
            title={w.title}
            body={w.body}
            actions={
              <>
                <Button look="primary" small icon="refresh" onClick={reset}>
                  {w.retry}
                </Button>
                <a href="/" className={buttonClass('secondary', { small: true })}>
                  {w.home}
                </a>
              </>
            }
          />
        </Page>
      </body>
    </html>
  );
}
