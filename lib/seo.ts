import type { Metadata } from 'next';
import { appBaseUrl } from '@/lib/http/cookies';
import { questionLanguage } from '@/lib/domain/answer';
import { reeExampleDescription, type ReeExample } from '@/lib/domain/ree-examples';
import { reeCardPath } from '@/lib/og/text';
import type { PublicRee } from '@/lib/services/public-rees';
import { HTML_LANG, LOCALES, type Locale } from '@/i18n/locale';
import { localeAlternates, localePath } from '@/i18n/paths';

/**
 * What search engines and link previews read: canonical URLs, the shared
 * Open Graph fields and the JSON-LD graphs. URLs are absolute on
 * `APP_BASE_URL` (https://re0.io in production), so the vercel.app aliases
 * of a deployment point their canonicals at the real site.
 */
export const SITE_NAME = 'RE0';

/** Pages nobody should find from a search: the workspace, the console. */
export const PRIVATE_ROBOTS: Metadata['robots'] = { index: false, follow: false };
/** Public but useless as a search result (sign-in, checkout, search results): kept out, links still followed. */
export const UNLISTED_ROBOTS: Metadata['robots'] = { index: false, follow: true };

export function absoluteUrl(path: string): string {
  return `${appBaseUrl()}${path}`;
}

export function ogLocale(locale: Locale): string {
  return locale === 'zh' ? 'zh_CN' : 'en_US';
}

/** A public page's URL in a language: `/pricing` → `https://re0.io/en/pricing`. */
export function localeUrl(locale: Locale, path: string): string {
  return absoluteUrl(localePath(locale, path));
}

/**
 * The addresses a page is indexed at: the one in its content language
 * when it has one (`only`: an English Ree, a post whose language is
 * known), else the page in each language. What the sitemap lists
 * (lib/sitemaps.ts) and what is submitted when the page changes
 * (lib/infra/indexnow.ts).
 */
export function indexedUrls(path: string, only: Locale | null = null): string[] {
  return (only ? [only] : LOCALES).map((locale) => localeUrl(locale, path));
}

/**
 * The site's image in a language (app/og/site/[lang], lib/og/site-image.tsx),
 * named outright: a page that sets its own `openGraph` no longer inherits
 * app/opengraph-image.tsx. Its alt text is the card's headline.
 */
const SITE_IMAGE_ALT: Record<Locale, string> = { en: 'RE0 — Ask once. Many Rees answer.', zh: 'RE0 — 问一次，多个 Ree 来回答。' };
export type PageImage = { url: string; width: number; height: number; alt: string };
export function siteImage(locale: Locale): PageImage {
  return { url: `/og/site/${locale}`, width: 1200, height: 630, alt: SITE_IMAGE_ALT[locale] };
}

/**
 * An indexable page's own metadata. `path` is the plain path (`/pricing`):
 * the canonical is the page in this language (`/en/pricing`), with hreflang
 * alternates for each language and the English page as x-default
 * (i18n/paths.ts). A page whose content exists in one language only (an
 * English Ree, `contentLocale`) is canonical in that language from both
 * URLs and has no hreflang: the other URL is the same text under another
 * interface, not a translation. Open Graph and Twitter carry the
 * title, description and one image: the site's, or the page's own
 * (`image`, a public Ree's card).
 */
export function publicPage({ path, title, description, locale, absoluteTitle = false, image = siteImage(locale), contentLocale }: { path: string; title: string; description: string; locale: Locale; absoluteTitle?: boolean; image?: PageImage; contentLocale?: Locale | null }): Metadata {
  const canonicalLocale = contentLocale ?? locale;
  const url = localeUrl(canonicalLocale, path);
  const alternates = contentLocale ? { canonical: url } : { canonical: url, languages: localeAlternates(path, absoluteUrl) };
  const alternateLocale = contentLocale ? [] : LOCALES.filter((other) => other !== locale).map(ogLocale);
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates,
    openGraph: { type: 'website', siteName: SITE_NAME, locale: ogLocale(canonicalLocale), alternateLocale, url, title, description, images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  };
}

/**
 * The language a public Ree's own words (name, introduction, sample
 * questions) are written in, when they are in one language only; null for
 * a Ree indexed in both. A Ree has no content-language field yet; official
 * Rees are all written in English, so they are `en`, and everyone else's
 * stay in both languages as before. Questions in Chinese still work
 * on an English Ree; only which URL search engines index changes.
 */
export function reeContentLocale(ree: Pick<PublicRee, 'role'>): Locale | null {
  return ree.role === 'official' ? 'en' : null;
}

/** A public Ree's canonical page: in its content language if it has one, else in `locale` (Explore's ItemList, the share page). */
export function reeUrl(ree: Pick<PublicRee, 'slug' | 'role'>, locale: Locale): string {
  return localeUrl(reeContentLocale(ree) ?? locale, `/r/${ree.slug}`);
}

/** What a Ree page's title says after the Ree's name (i18n `site.seo.reeTitle`): in full, and for a longer name in short. */
export type ReeTitleWords = { full: string; short: string };

/**
 * How wide a page title may be before a search result cuts it: about 60
 * Latin letters. A CJK or full-width character takes the room of two.
 */
export const TITLE_WIDTH = 60;
const WIDE = /[\u1100-\u11FF\u2E80-\u9FFF\uAC00-\uD7FF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/;

export function titleWidth(text: string): number {
  let width = 0;
  for (const char of text) width += WIDE.test(char) ? 2 : 1;
  return width;
}

/** `text` cut to `width` (as `titleWidth` counts), with an ellipsis. */
function fitTitle(text: string, width: number): string {
  if (titleWidth(text) <= width) return text;
  let kept = '';
  for (const char of text) {
    if (titleWidth(kept + char) > width - 1) break;
    kept += char;
  }
  return `${kept.trimEnd()}…`;
}

/**
 * A public Ree's page title, before the site's name is added
 * (app/layout.tsx, " · RE0"): its name and what a visitor gets there --
 * answers from this source, with citations -- e.g. "Tokio Docs — Cited
 * answers from this source". The whole title stays within `TITLE_WIDTH`:
 * a longer name takes the short wording, a longer one still stands alone,
 * and only a name too long by itself is cut. `words` are in the Ree's own
 * language (`reeTitleLocale`), so both URLs of an English Ree read the same.
 */
export function reeTitle(name: string, words: ReeTitleWords): string {
  const room = TITLE_WIDTH - titleWidth(` · ${SITE_NAME}`);
  const plain = name.replace(/\s+/g, ' ').trim();
  for (const phrase of [words.full, words.short]) {
    const title = `${plain} — ${phrase}`;
    if (titleWidth(title) <= room) return title;
  }
  return fitTitle(plain, room);
}

/** The language a Ree's title words are in: its content language, else the page's. */
export function reeTitleLocale(ree: Pick<PublicRee, 'role'>, locale: Locale): Locale {
  return reeContentLocale(ree) ?? locale;
}

type ReeCardFields = Pick<PublicRee, 'slug' | 'name' | 'description' | 'color' | 'avatarBlob' | 'queryFee' | 'sources'>;

/** A public Ree's card as a page's image (lib/og/ree-image.tsx): one address, whichever page or language names it. */
export function reeImage(ree: ReeCardFields): PageImage {
  return { url: reeCardPath(ree), width: 1200, height: 630, alt: ree.name };
}

/** `/r/<slug>`'s metadata: `publicPage` in the Ree's content language, with the Ree's own preview image. */
export function reePage(ree: ReeCardFields & Pick<PublicRee, 'role'>, locale: Locale, description: string, words: ReeTitleWords): Metadata {
  return publicPage({ path: `/r/${ree.slug}`, title: reeTitle(ree.name, words), description, locale, image: reeImage(ree), contentLocale: reeContentLocale(ree) });
}

/**
 * The language a public post is written in, when that is known; null when
 * it is not, and the post stays indexed at both URLs. A post records the
 * language its asker used the site in (`post.lang`), which is the
 * question's own almost always but not by rule: someone reading the site
 * in English may ask in Chinese. So it counts only when the question's
 * script agrees -- `zh` with a question mostly in Chinese characters, `en`
 * with one in Latin letters and no other script to speak of
 * (lib/domain/answer.ts `questionLanguage`).
 */
export function postContentLocale(post: { lang: Locale; question: string }): Locale | null {
  const script = questionLanguage(post.question);
  if (post.lang === 'zh') return script === 'Chinese' ? 'zh' : null;
  return script === null && /[A-Za-z]/.test(post.question) ? 'en' : null;
}

/** A public post's canonical page: in its content language if that is known, else in `locale`. */
export function postUrl(post: { id: string; lang: Locale; question: string }, locale: Locale): string {
  return localeUrl(postContentLocale(post) ?? locale, `/p/${post.id}`);
}

/** A Ree's own description as one line, or the site's sentence about a Ree (`fallback`) when it has none. */
export function reeDescription(ree: Pick<PublicRee, 'description'>, fallback: string): string {
  return oneLine(ree.description, 200) || fallback;
}

/**
 * A Ree page's meta description: with an answered question
 * (`reeAnsweredExamples`), that question and the opening of its answer,
 * then what the Ree covers, about 155 characters
 * (lib/domain/ree-examples.ts) -- so a search result shows an answer, not
 * "Answers questions on …" (GSC review 2026-11, 6.8 #2). Without one, the
 * Ree's own description as before. The JSON-LD keeps the Ree's own
 * description: it describes the Ree, not the page's snippet.
 */
export function reeMetaDescription(ree: Pick<PublicRee, 'description'>, examples: readonly Pick<ReeExample, 'question' | 'summary'>[], fallback: string): string {
  const [first] = examples;
  return first ? reeExampleDescription(first, oneLine(ree.description, 200)) : reeDescription(ree, fallback);
}

/**
 * Text as one line of at most `max` characters, cut with an ellipsis.
 * Counted in code points, so an emoji is never split into a lone surrogate.
 */
export function oneLine(text: string, max: number): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : chars.join('');
}

type JsonLd = Record<string, unknown>;

const organizationId = () => absoluteUrl('/#organization');
const websiteId = () => absoluteUrl('/#website');

/** The home page's graph: who runs the site, and the site itself. */
export function siteJsonLd(description: string): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': organizationId(), name: SITE_NAME, url: absoluteUrl('/'), logo: absoluteUrl('/apple-icon.png') },
      { '@type': 'WebSite', '@id': websiteId(), name: SITE_NAME, url: absoluteUrl('/'), description, inLanguage: LOCALES.map((locale) => HTML_LANG[locale]), publisher: { '@id': organizationId() } },
    ],
  };
}

/**
 * A public Ree's page: the page, its breadcrumb (home → explore → the Ree)
 * and the Ree as a creative work by its owner. Nothing claimed that the
 * page does not show: no ratings, no prices in currency. No image either:
 * og:image already carries the Ree's preview.
 */
export function reeJsonLd(ree: PublicRee, locale: Locale, labels: { home: string; explore: string; category: string; description: string }): JsonLd {
  /* The canonical page (reePage): an English Ree's /zh URL describes its /en page. */
  const contentLocale = reeContentLocale(ree) ?? locale;
  const url = reeUrl(ree, locale);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': url,
        url,
        name: ree.name,
        description: labels.description,
        inLanguage: HTML_LANG[contentLocale],
        isPartOf: { '@id': websiteId() },
        breadcrumb: { '@id': `${url}#breadcrumb` },
        mainEntity: { '@id': `${url}#ree` },
        dateModified: ree.updatedAt.toISOString(),
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${url}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: labels.home, item: localeUrl(locale, '/') },
          { '@type': 'ListItem', position: 2, name: labels.explore, item: localeUrl(locale, '/explore') },
          { '@type': 'ListItem', position: 3, name: ree.name, item: url },
        ],
      },
      {
        '@type': 'CreativeWork',
        '@id': `${url}#ree`,
        name: ree.name,
        description: labels.description,
        url,
        genre: labels.category,
        keywords: ree.tags.length ? ree.tags.join(', ') : undefined,
        author: { '@type': ree.role === 'official' ? 'Organization' : 'Person', name: ree.ownerName, url: ree.ownerWebsite || undefined },
        dateModified: ree.updatedAt.toISOString(),
        publisher: { '@id': organizationId() },
      },
    ],
  };
}
