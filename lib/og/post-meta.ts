import type { Metadata } from 'next';
import { LOCALES, type Locale } from '@/i18n/locale';
import { localeAlternates } from '@/i18n/paths';
import { answerDescription } from '@/lib/domain/ree-examples';
import { coverVersion } from '@/lib/og/text';
import { absoluteUrl, localeUrl, ogLocale, oneLine, postContentLocale, siteImage, SITE_NAME, UNLISTED_ROBOTS } from '@/lib/seo';
import type { PostCover } from '@/lib/services/posts';

type Shown = Extract<PostCover, { state: 'shown' }>;

/** The `?v=` of a shown post's cover (lib/og/text.ts `coverVersion`). */
export function postCoverVersion(cover: Shown): string {
  return coverVersion({ question: cover.question, lang: cover.lang, answers: cover.answers, firstAnswerId: cover.first?.id ?? null, firstText: cover.first?.text ?? null });
}

/** A post's cover (app/og/p/[id]), at its current version. */
export function postCoverPath(id: string, cover: Shown): string {
  return `/og/p/${id}?v=${postCoverVersion(cover)}`;
}

/**
 * `/p/[id]`'s metadata, from `postCover`. Indexed only once a Ree's answer
 * may be read (P11), and only while one of them is not a refusal
 * (`cover.indexable`: one that says its sources do not cover the question,
 * or opens by saying so; the sitemap leaves those posts out too). Its
 * description is the opening of the first answer that is not a refusal
 * (`cover.lead`), so a search result shows an answer under the question
 * its title already asks; without one, the question's detail or the
 * question as before. A post whose language is known (`postContentLocale`)
 * is canonical at the URL in that language from both, with no hreflang, as
 * `publicPage` does for a one-language page: `/zh/p/…` of an English post
 * is the same text under another interface, not a translation. Otherwise
 * in the page's language, with the other as `og:locale:alternate`. A post
 * that asks what an earlier one already asked (`cover.primaryId`) names
 * that post's page as its canonical, with no hreflang of its own, and
 * stays readable where it is.
 * A shown post names its cover outright, for Open Graph
 * and a large Twitter card. A private one -- or none at all -- gives away
 * nothing: the site's name, no image (its own `openGraph` keeps the root
 * file's out too), not indexed. A hidden, deleted or unapproved one shows
 * the site's image in the page's language.
 */
export function postMetadata(id: string, cover: PostCover | null, locale: Locale): Metadata {
  if (!cover || cover.state === 'private') {
    return { title: { absolute: SITE_NAME }, robots: UNLISTED_ROBOTS, openGraph: { type: 'website', siteName: SITE_NAME, title: SITE_NAME }, twitter: { card: 'summary', title: SITE_NAME } };
  }
  if (cover.state === 'gone') {
    const image = siteImage(locale);
    return { title: { absolute: SITE_NAME }, robots: UNLISTED_ROBOTS, openGraph: { type: 'website', siteName: SITE_NAME, title: SITE_NAME, images: [image] }, twitter: { card: 'summary_large_image', title: SITE_NAME, images: [image] } };
  }
  const path = `/p/${id}`;
  const contentLocale = postContentLocale(cover);
  const url = localeUrl(contentLocale ?? locale, `/p/${cover.primaryId ?? id}`);
  const title = oneLine(cover.question, 70);
  const description = (cover.lead && answerDescription(cover.lead)) || oneLine(cover.detail || cover.question, 160);
  const image = { url: postCoverPath(id, cover), width: 1200, height: 630, alt: title };
  return {
    title,
    description,
    alternates: contentLocale || cover.primaryId ? { canonical: url } : { canonical: url, languages: localeAlternates(path, absoluteUrl) },
    openGraph: { type: 'article', siteName: SITE_NAME, locale: ogLocale(contentLocale ?? locale), alternateLocale: contentLocale ? [] : LOCALES.filter((other) => other !== locale).map(ogLocale), url, title, description, images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
    ...(cover.answers > 0 && cover.indexable > 0 ? {} : { robots: UNLISTED_ROBOTS }),
  };
}
