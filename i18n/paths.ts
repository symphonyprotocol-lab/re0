import type { MetadataRoute } from 'next';
import { isLocale, LOCALES, type Locale } from './locale';

/**
 * Per-language URLs for the public, indexable pages: `/zh/...` and
 * `/en/...`. The pages themselves live at their plain paths in `app/`; the
 * middleware rewrites `/en/pricing` to `/pricing` and passes the language
 * on in a request header (LOCALE_HEADER), which `requestLocale()` reads
 * first. The plain path sends a visitor on to their language (cookie, then
 * Accept-Language, then zh; middleware.ts), so links made before this keep
 * working. The x-default is the English page (SEARCH_DEFAULT_LOCALE): a
 * redirecting URL makes a poor canonical, and most Rees are written in
 * English. Everything else -- the workspace,
 * the console, sign-in, checkout, share pages -- has one URL in both
 * languages, as before.
 */
export const LOCALE_HEADER = 'x-re0-locale';

/**
 * The language a search engine is sent to when nothing says which: the
 * hreflang x-default, and where a plain path takes a request that carries
 * no language cookie and no Accept-Language (crawlers; middleware.ts).
 */
export const SEARCH_DEFAULT_LOCALE: Locale = 'en';

/** hreflang values, per locale. */
export const HREFLANG: Record<Locale, string> = { zh: 'zh', en: 'en' };

/**
 * The site's public pages, with what the sitemap says about each (app/sitemap.ts).
 * Public Rees (`/r/<slug>`), public posts (`/p/<id>`, v5), channels (`/c/<name>`) and bounties (`/bounties/<slug>`) are the other localized pages.
 */
export const PUBLIC_PAGES: readonly { path: string; changeFrequency: NonNullable<MetadataRoute.Sitemap[number]['changeFrequency']>; priority: number }[] = [
  { path: '/', changeFrequency: 'weekly', priority: 1 },
  { path: '/explore', changeFrequency: 'daily', priority: 0.9 },
  { path: '/about', changeFrequency: 'monthly', priority: 0.7 },
  { path: '/pricing', changeFrequency: 'monthly', priority: 0.7 },
  { path: '/bounties', changeFrequency: 'daily', priority: 0.6 },
  { path: '/legal/terms', changeFrequency: 'yearly', priority: 0.2 },
  { path: '/legal/privacy', changeFrequency: 'yearly', priority: 0.2 },
  { path: '/legal/source', changeFrequency: 'monthly', priority: 0.2 },
  { path: '/legal/bounties', changeFrequency: 'yearly', priority: 0.2 },
];
const PUBLIC_PATHS = new Set(PUBLIC_PAGES.map((page) => page.path));
/** A public Ree's page; not its `opengraph-image` route below it. */
const PUBLIC_REE = /^\/r\/[^/]+$/;
/** A public post's page (v5). */
const PUBLIC_POST = /^\/p\/[^/]+$/;
/** A channel's page (`#name`). */
const PUBLIC_CHANNEL = /^\/c\/[^/]+$/;
/** A bounty's page (docs/design/bounties.md §7.1). */
const PUBLIC_BOUNTY = /^\/bounties\/[^/]+$/;

/** Whether a plain path (no language prefix, no query) has per-language URLs. */
export function isLocalizedPath(path: string): boolean {
  return PUBLIC_PATHS.has(path) || PUBLIC_REE.test(path) || PUBLIC_POST.test(path) || PUBLIC_CHANNEL.test(path) || PUBLIC_BOUNTY.test(path);
}

/**
 * The first segment of every route with one URL for both languages
 * (`/dashboard`, `/s/<slug>`, `/api/…`; and REE_PREVIEW_IMAGE). A
 * language prefix in front of one of these is dropped (middleware.ts). Any
 * other path that is not a language URL is no page at all: `/en/nonexistent`
 * is answered there, as a 404 in English, not sent on to `/nonexistent`
 * first. tests/unit/locale-urls.test.ts checks this list against app/.
 */
export const UNLOCALIZED_ROOTS: ReadonlySet<string> = new Set([
  'activities', 'admin', 'api', 'apple-icon.png', 'billing', 'chats', 'checkout', 'dashboard', 'favicon.ico', 'icon.svg',
  'login', 'me', 'media', 'notifications', 'og', 'opengraph-image', 'redeem', 'rees', 'robots.txt', 's', 'saved',
  'settings', 'sitemap', 'sitemap-index.xml', 'sitemap.xml', 'talk', 'videos', 'workspace',
  /* Next's own files (`/_next/static/…`): no route in app/, and no page. */
  '_next',
]);

/** A public Ree's preview image (`/r/<slug>/opengraph-image`): under `/r/`, which is otherwise all language URLs. */
const REE_PREVIEW_IMAGE = /^\/r\/[^/]+\/opengraph-image(-\w+)?$/;

/** Whether a plain path is, or is below, a route with one URL for both languages (UNLOCALIZED_ROOTS). */
export function isUnlocalizedRoute(path: string): boolean {
  /* `opengraph-image-<hash>`: how Next names the site's preview image. */
  const root = (path.split('/')[1] ?? '').replace(/^(opengraph-image)-\w+$/, '$1');
  return UNLOCALIZED_ROOTS.has(root) || REE_PREVIEW_IMAGE.test(path);
}

/** `/en/pricing` → `{ locale: 'en', path: '/pricing' }`; `/en` → path `/`; anything else → null. */
export function splitLocale(pathname: string): { locale: Locale; path: string } | null {
  const match = /^\/([a-z]{2})(\/.*)?$/.exec(pathname);
  if (!match || !isLocale(match[1])) return null;
  return { locale: match[1], path: match[2] || '/' };
}

/** The path without its language prefix, for matching the current page (nav highlights). */
export function stripLocale(pathname: string): string {
  return splitLocale(pathname)?.path ?? pathname;
}

/** A plain path in a language: `/pricing` → `/en/pricing`, `/` → `/en`. */
export function localePath(locale: Locale, path: string): string {
  return `/${locale}${path === '/' ? '' : path}`;
}

/**
 * An href as it should be linked from a page in `locale`: a localized page
 * gets its prefix (query and hash kept), anything else -- an already
 * prefixed path, the workspace, an absolute URL -- is left alone.
 */
export function localizeHref(locale: Locale, href: string): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href;
  const cut = href.search(/[?#]/);
  const path = cut === -1 ? href : href.slice(0, cut);
  return isLocalizedPath(path) ? localePath(locale, path) + (cut === -1 ? '' : href.slice(cut)) : href;
}

/** The same page in each language, for hreflang, with the English page as x-default. */
export function localeAlternates(path: string, absolute: (path: string) => string): Record<string, string> {
  return {
    ...Object.fromEntries(LOCALES.map((locale) => [HREFLANG[locale], absolute(localePath(locale, path))])),
    'x-default': absolute(localePath(SEARCH_DEFAULT_LOCALE, path)),
  };
}
