import type { MetadataRoute } from 'next';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { Locale } from '@/i18n/locale';
import { localeAlternates, PUBLIC_PAGES } from '@/i18n/paths';
import { indexablePostCount, indexablePosts } from '@/lib/services/posts';
import { indexableChannels } from '@/lib/services/channels';
import { channelHref } from '@/lib/domain/hashtags';
import { POSTS_TABS, postsHref } from '@/lib/domain/posts-view';
import { sitemapReeCategories, sitemapReeTotals, sitemapRees } from '@/lib/services/public-rees';
import { explorePagePath } from '@/components/discover/explore-pages';
import { absoluteUrl, indexedUrls, postContentLocale, reeContentLocale } from '@/lib/seo';

/**
 * The sitemap, in files (A10, docs/research/gsc-seo-review-2026-11.md):
 * `/sitemap.xml` is an index (app/sitemap-index.xml/route.ts) of
 * `/sitemap/pages.xml` (the site's own pages, Explore's categories that
 * have public Rees, the tabs of its posts and the channels that have a
 * visible post), `/sitemap/rees-<n>.xml`
 * (public Rees that have an answered question to show; one without is
 * `noindex`, lib/services/posts.ts `hasAnsweredExample`) and
 * `/sitemap/posts-<n>.xml` (public posts a Ree answered),
 * served by app/sitemap/[file]/route.ts. Search Console then reports each
 * part on its own, and nothing is cut off at a fixed limit: a part that
 * fills up gets a next one. A part holds at most 1,000 URLs (two per Ree or
 * post, one per English-only Ree or post whose language is known), about 500 KB before gzip: one of 10,000
 * posts was 2.2 MB and took Googlebot up to 47 s to fetch (2026-12-15).
 */
export const REES_PER_SITEMAP = 500;
export const POSTS_PER_SITEMAP = 500;

export type SitemapPart = { kind: 'pages' } | { kind: 'rees' | 'posts'; page: number };

/** `pages`, `rees-1`, `posts-3` → the part; anything else (`rees-0`, `rees`, `x`) → null. */
export function parseSitemapId(id: string | undefined): SitemapPart | null {
  if (id === 'pages') return { kind: 'pages' };
  const match = /^(rees|posts)-([1-9][0-9]{0,5})$/.exec(id ?? '');
  return match ? { kind: match[1] as 'rees' | 'posts', page: Number(match[2]) } : null;
}

/** Every part there is now, for the index: the pages, then as many Ree and post files as they fill (none for an empty list). */
export async function sitemapIds(): Promise<string[]> {
  const [{ total: rees }, posts] = await Promise.all([sitemapReeTotals(), indexablePostCount()]);
  const files = (prefix: string, count: number, per: number) => Array.from({ length: Math.ceil(count / per) }, (_, index) => `${prefix}-${index + 1}`);
  return ['pages', ...files('rees', rees, REES_PER_SITEMAP), ...files('posts', posts, POSTS_PER_SITEMAP)];
}

type Entry = MetadataRoute.Sitemap[number];

/**
 * A localized page, once per language (`/zh/...`, `/en/...`), each listing
 * the other as its hreflang alternate (i18n/paths.ts); or, for a page whose
 * content is in one language only (`only`: an English Ree, a post whose
 * language is known), just that URL, the canonical both URLs name
 * (lib/seo.ts `publicPage`, lib/og/post-meta.ts).
 */
function localized(path: string, entry: Omit<Entry, 'url' | 'alternates'>, only: Locale | null = null): Entry[] {
  if (only) return indexedUrls(path, only).map((url) => ({ url, ...entry }));
  return indexedUrls(path).map((url) => ({ url, alternates: { languages: localeAlternates(path, absoluteUrl) }, ...entry }));
}

/**
 * One part's entries, or null when it does not exist (a Ree or post file
 * past the last). Only `publicRee()` Rees with an answered question
 * (`sitemapRees`); the share pages `/s/*` are left
 * out, they point at `/r/*` as canonical. Explore changes whenever a public
 * Ree does.
 */
export async function sitemapPart(part: SitemapPart): Promise<MetadataRoute.Sitemap | null> {
  if (part.kind === 'pages') {
    const [{ latest }, categories, channels] = await Promise.all([sitemapReeTotals(), sitemapReeCategories(), indexableChannels()]);
    const pages = PUBLIC_PAGES.flatMap(({ path, changeFrequency, priority }) => localized(path, { lastModified: path === '/explore' ? (latest ?? undefined) : undefined, changeFrequency, priority }));
    /* Each category's first page, at the path its own canonical names (app/(product)/(discover)/explore/page.tsx); not `?page=N` nor `?sort=`. */
    const explore = PUBLIC_PAGES.find((page) => page.path === '/explore')!;
    const byCategory = categories.flatMap(({ category, latest: changed }) => localized(explorePagePath({ category }, 1), { lastModified: changed, changeFrequency: explore.changeFrequency, priority: 0.8 }));
    /* Each tab of Explore's posts, at its own canonical (`?posts=for_you` is in every page's header); not its searches. */
    const byPostsTab = POSTS_TABS.flatMap((tab) => localized(postsHref(tab), { changeFrequency: 'daily', priority: tab === 'for_you' ? 0.8 : 0.6 }));
    /* Channels with a visible post (an empty one is not indexed, app/(product)/(discover)/c/[name]/page.tsx). */
    const byChannel = channels.flatMap(({ name, at }) => localized(channelHref(name), { lastModified: at, changeFrequency: 'daily', priority: 0.5 }));
    return [...pages, ...byCategory, ...byPostsTab, ...byChannel];
  }
  if (part.kind === 'rees') {
    const rees = await sitemapRees({ offset: (part.page - 1) * REES_PER_SITEMAP, limit: REES_PER_SITEMAP });
    if (!rees.length && part.page > 1) return null;
    return rees.flatMap((ree) => localized(`/r/${ree.slug}`, { lastModified: ree.updatedAt, changeFrequency: 'weekly', priority: 0.8 }, reeContentLocale(ree)));
  }
  const posts = await indexablePosts({ offset: (part.page - 1) * POSTS_PER_SITEMAP, limit: POSTS_PER_SITEMAP });
  if (!posts.length && part.page > 1) return null;
  return posts.flatMap((post) => localized(`/p/${post.id}`, { lastModified: post.at, changeFrequency: 'weekly', priority: 0.6 }, postContentLocale(post)));
}

/** `&`, `<`, `>`, `"` and `'` as XML entities: URLs are encoded already, this is only so a stray one can never break the file. */
function xmlText(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&${({ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' } as const)[char as '&']};`);
}

/**
 * A part as a `<urlset>`, the way Next writes `app/sitemap.ts` (which served
 * the parts until 2026-12-15): `<loc>`, each hreflang alternate as an
 * `xhtml:link`, then `<lastmod>`, `<changefreq>` and `<priority>`.
 */
export function sitemapXml(entries: MetadataRoute.Sitemap): string {
  const alternates = entries.some((entry) => Object.keys(entry.alternates?.languages ?? {}).length > 0);
  const urls = entries.map((entry) => {
    const lines = [`<loc>${xmlText(entry.url)}</loc>`];
    for (const [language, href] of Object.entries(entry.alternates?.languages ?? {})) {
      if (href) lines.push(`<xhtml:link rel="alternate" hreflang="${xmlText(language)}" href="${xmlText(String(href))}" />`);
    }
    if (entry.lastModified) lines.push(`<lastmod>${entry.lastModified instanceof Date ? entry.lastModified.toISOString() : xmlText(entry.lastModified)}</lastmod>`);
    if (entry.changeFrequency) lines.push(`<changefreq>${entry.changeFrequency}</changefreq>`);
    if (typeof entry.priority === 'number') lines.push(`<priority>${entry.priority}</priority>`);
    return `<url>\n${lines.join('\n')}\n</url>\n`;
  });
  const namespaces = `xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${alternates ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : ''}`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${namespaces}>\n${urls.join('')}</urlset>\n`;
}

/** Whether a request's Accept-Encoding takes gzip (`gzip`, `x-gzip` or `*`, not at `q=0`). */
export function acceptsGzip(acceptEncoding: string | null): boolean {
  return (acceptEncoding ?? '').split(',').some((part) => {
    const [coding = '', ...params] = part.trim().toLowerCase().split(';');
    const q = params.map((param) => param.trim()).find((param) => param.startsWith('q='));
    return ['gzip', 'x-gzip', '*'].includes(coding.trim()) && !(q && Number(q.slice(2)) === 0);
  });
}

const gzipped = promisify(gzip);

/**
 * A sitemap file (a part or the index) as a response, gzipped when the
 * request takes it. Neither Caddy (deploy/caddy/common.caddy compresses
 * nothing, so streams pass through) nor Next gzips it: Next compresses
 * pages but not what a route handler returns, so the parts went out as
 * plain XML. Compressed here, it is about a tenth of the size.
 */
export async function sitemapResponse(xml: string, request: Pick<Request, 'headers'>): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/xml', 'Cache-Control': 'public, max-age=0, must-revalidate', Vary: 'Accept-Encoding' };
  if (!acceptsGzip(request.headers.get('accept-encoding'))) return new Response(xml, { headers });
  const body = await gzipped(Buffer.from(xml));
  return new Response(new Uint8Array(body), { headers: { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': String(body.length) } });
}

/** `/sitemap.xml`: the index of the parts, at their absolute URLs. */
export function sitemapIndexXml(ids: readonly string[]): string {
  const entries = ids.map((id) => `<sitemap>\n<loc>${absoluteUrl(`/sitemap/${id}.xml`)}</loc>\n</sitemap>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</sitemapindex>\n`;
}
