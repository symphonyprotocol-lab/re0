import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import { localePreference, serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { appBaseUrl } from '@/lib/http/cookies';
import { HTML_LANG } from '@/i18n/locale';
import { ogLocale, SITE_NAME } from '@/lib/seo';
import { ToastProvider } from '@/components/ui/toast';
import { NavigationProvider } from '@/components/shell/navigation-provider';
import { LocaleBoundary } from '@/components/shell/locale-boundary';
import { PageView } from '@/components/shell/page-view';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
/* Not preloaded: it is for small figures and code, which many pages do not have. A page that uses it loads it. */
const jetbrains = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap', preload: false });

/**
 * The site-wide defaults: absolute URLs resolve against `APP_BASE_URL`, the
 * description is in the request's language like the page, and the preview
 * image is ./opengraph-image.tsx unless a page names its own. Each public
 * page sets its own canonical URL (lib/seo.ts); none is inherited here, or
 * every page would claim to be the home page.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  const description = t.site.seo.description;
  return {
    metadataBase: new URL(appBaseUrl()),
    applicationName: SITE_NAME,
    title: { default: SITE_NAME, template: `%s · ${SITE_NAME}` },
    description,
    keywords: t.site.seo.keywords.split(/,\s*/),
    robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 } },
    openGraph: { type: 'website', siteName: SITE_NAME, locale: ogLocale(locale), title: SITE_NAME, description },
    twitter: { card: 'summary_large_image', title: SITE_NAME, description },
    /* Optional: the meta-tag way to prove ownership to Google Search Console and Bing Webmaster Tools. */
    verification: {
      google: process.env.GOOGLE_SITE_VERIFICATION || undefined,
      other: process.env.BING_SITE_VERIFICATION ? { 'msvalidate.01': process.env.BING_SITE_VERIFICATION } : undefined,
    },
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#f5f3ff' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [{ locale, t }, { preferred, account }] = await Promise.all([serverMessages(), localePreference()]);
  return (
    <html lang={HTML_LANG[locale]} className={`${inter.variable} ${jetbrains.variable}`}>
      <body className="min-h-dvh font-sans">
        {/* Only what app/error.tsx reads: each layout and page sends what its own client code reads (i18n/scope.tsx). */}
        <I18nScope t={t} locale={locale} names={['common.failed']}>
          <LocaleBoundary locale={locale} preferred={preferred} account={account} />
          <PageView />
          <ToastProvider><NavigationProvider>{children}</NavigationProvider></ToastProvider>
        </I18nScope>
      </body>
    </html>
  );
}
