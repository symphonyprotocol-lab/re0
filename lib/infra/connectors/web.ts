/**
 * Web pages and websites (rebuild-proposal.md 2.1).
 *
 * A page is one fetch, its main content turned into Markdown. A website is
 * every page of the same host under the entry's path, found from the
 * sitemap (`robots.txt` → `Sitemap:` lines, else `/sitemap.xml`, sitemap
 * indexes followed) and then from links inside the pages fetched, up to 500
 * pages. Pages are fetched a few at a time, and the crawl stops at a time
 * budget so processing finishes inside the function's limit; what was
 * fetched by then is kept.
 *
 * Both ask robots.txt (robots.ts) before every request, through http.ts
 * `beforeRequest`: each redirect hop and each sitemap is asked about under
 * its own origin's robots.txt, and one it disallows for `re0-knowledge` is
 * never requested. A bot check in place of a page fails in http.ts
 * (`bot_challenge`), so it is never kept; in a crawl, a bot check or a
 * throttle stops the crawl there, keeping the pages fetched so far.
 */
import { PAGE_MAX_BYTES, SITE_MAX_PAGES } from '@/lib/constants';
import { decodeEntities, htmlLinks, htmlTitle, htmlToMarkdown, isNoIndex } from './html';
import { fetchDocument, type FetchedResource, type FetchOptions } from './http';
import { ProcessingFailure } from './failure';
import { MAX_URL_LENGTH, robotsAllow, robotsCache, robotsCheck, type Robots } from './robots';

export interface WebPage {
  url: string;
  title: string;
  markdown: string;
}

const MAX_SITEMAPS = 10;
const CONCURRENCY = 6;
/** Wall-clock budget for a crawl; embedding and storing still need time after it. */
const CRAWL_BUDGET_MS = 150_000;

function isReadable(resource: FetchedResource): boolean {
  const type = resource.contentType;
  return type === '' || type.includes('html') || type.startsWith('text/');
}

function toPage(resource: FetchedResource): WebPage {
  const html = resource.contentType === '' || resource.contentType.includes('html');
  if (html) {
    const markdown = htmlToMarkdown(resource.body).trim();
    const heading = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim();
    return { url: resource.url, title: htmlTitle(resource.body) ?? heading ?? new URL(resource.url).pathname, markdown };
  }
  const markdown = resource.body.replace(/\r\n?/g, '\n').trim();
  const heading = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim();
  return { url: resource.url, title: heading ?? new URL(resource.url).pathname, markdown };
}

/** One page, as Markdown. Throws `ProcessingFailure` when it cannot be read. */
export async function fetchPage(target: string): Promise<WebPage> {
  const resource = await fetchDocument(target, { maxBytes: PAGE_MAX_BYTES, beforeRequest: robotsCheck(robotsCache()) });
  if (!isReadable(resource)) throw new ProcessingFailure('unsupported_format', `${target} is ${resource.contentType}`);
  const page = toPage(resource);
  if (!page.markdown) throw new ProcessingFailure('empty_text', `${target} has no readable text`);
  return page;
}

/* --------------------------------------------------------------- the crawl */

/** Where in-site links must stay: the entry's directory and below. */
export function basePath(entry: URL): string {
  const path = entry.pathname.replace(/\/+$/, '');
  if (path === '') return '/';
  const cut = path.lastIndexOf('/');
  const last = path.slice(cut + 1);
  return /\.[a-z0-9]+$/i.test(last) ? path.slice(0, cut + 1) : `${path}/`;
}

export function inScope(link: URL, entry: URL): boolean {
  if (link.hostname !== entry.hostname) return false;
  if (/\.(png|jpe?g|gif|webp|svg|ico|pdf|zip|gz|tar|mp[34]|m4a|wav|mov|avi|css|js|json|xml|woff2?|ttf|eot)$/i.test(link.pathname)) return false;
  return `${link.pathname.replace(/\/+$/, '')}/`.startsWith(basePath(entry));
}

/** One key per page: no fragment, no trailing slash, no tracking parameters. */
export function pageKey(url: URL): string {
  const copy = new URL(url);
  copy.hash = '';
  for (const name of [...copy.searchParams.keys()]) if (/^(utm_|ref$|fbclid$|gclid$)/i.test(name)) copy.searchParams.delete(name);
  return `${copy.host}${copy.pathname.replace(/\/+$/, '') || '/'}${copy.search}`;
}

const LOC = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;

export function parseSitemap(body: string, base: URL): { sitemaps: URL[]; pages: URL[] } {
  const isIndex = /<sitemapindex\b/i.test(body);
  const found: URL[] = [];
  for (const match of body.matchAll(LOC)) {
    try {
      found.push(new URL(decodeEntities(match[1] ?? ''), base));
    } catch {
      /* not a URL */
    }
  }
  const readable = found.filter((url) => !url.pathname.endsWith('.gz'));
  return isIndex ? { sitemaps: readable, pages: [] } : { sitemaps: [], pages: found };
}

/** The site asked for a bot check or to slow down: the crawl stops there. */
function stopsCrawl(error: unknown): boolean {
  return error instanceof ProcessingFailure && (error.code === 'bot_challenge' || error.code === 'rate_limited');
}

/**
 * The sitemap's pages under `entry`; each sitemap is fetched with `options`
 * (robots.txt asked first). `stopped` when a sitemap answered with a bot
 * check or a throttle.
 */
async function sitemapPages(entry: URL, robots: Robots, options: FetchOptions): Promise<{ pages: URL[]; stopped: boolean }> {
  const queue: URL[] = [];
  for (const line of robots.sitemaps) {
    try {
      const url = new URL(line, entry);
      if (url.hostname === entry.hostname) queue.push(url);
    } catch {
      /* not a URL */
    }
  }
  if (queue.length === 0) queue.push(new URL('/sitemap.xml', entry.origin));
  const pages: URL[] = [];
  const visited = new Set<string>();
  while (queue.length > 0 && visited.size < MAX_SITEMAPS && pages.length < SITE_MAX_PAGES) {
    const sitemap = queue.shift()!;
    if (visited.has(sitemap.href)) continue;
    visited.add(sitemap.href);
    try {
      const resource = await fetchDocument(sitemap.toString(), { ...options, accept: 'application/xml, text/xml;q=0.9, */*;q=0.5' });
      const parsed = parseSitemap(resource.body, new URL(resource.url));
      for (const child of parsed.sitemaps) if (child.hostname === entry.hostname) queue.push(child);
      for (const page of parsed.pages) if (inScope(page, entry)) pages.push(page);
    } catch (error) {
      if (stopsCrawl(error)) return { pages, stopped: true };
      /* a missing, broken or disallowed sitemap leaves the link walk */
    }
  }
  return { pages, stopped: false };
}

/**
 * Every page of the site under `entry`, the entry first. The entry failing
 * (robots.txt disallowing it included) is fatal. A page found from it
 * failing is skipped, and one robots.txt disallows is never fetched; a bot
 * check or a throttle, on a sitemap or a page, ends the crawl there,
 * `truncated`, keeping what was fetched.
 * `onProgress` hears how far it has got -- pages tried (`done`) of the
 * pages found so far, at most `maxPages` (`found`) -- once the sitemap is
 * read and after every batch; it is awaited, and its failure never stops
 * the crawl.
 */
export async function crawlSite(
  entry: URL,
  options: { maxPages?: number; budgetMs?: number; now?: () => number; onProgress?: (progress: { done: number; found: number }) => Promise<void> | void } = {},
): Promise<{ pages: WebPage[]; truncated: boolean }> {
  const maxPages = Math.min(options.maxPages ?? SITE_MAX_PAGES, SITE_MAX_PAGES);
  const now = options.now ?? Date.now;
  const deadline = now() + (options.budgetMs ?? CRAWL_BUDGET_MS);

  const robots = robotsCache({ deadline });
  const fetchOptions: FetchOptions = { maxBytes: PAGE_MAX_BYTES, beforeRequest: robotsCheck(robots) };

  const first = await fetchDocument(entry.toString(), fetchOptions);
  if (!isReadable(first)) throw new ProcessingFailure('unsupported_format', `${entry} is ${first.contentType}`);
  const landed = new URL(first.url);
  /* A redirect at the root (`/` → `/docs/`) moves the scope with it, but never off the host. */
  const root = landed.hostname === entry.hostname ? landed : entry;
  /* Already fetched for the entry. Links on the root's origin are sorted out as they are found; another (http beside https) is asked when fetched. */
  const rules = await robots(root);

  const seen = new Set<string>([pageKey(entry), pageKey(root)]);
  const queue: URL[] = [];
  const enqueue = (url: URL): void => {
    const key = pageKey(url);
    if (url.href.length > MAX_URL_LENGTH || seen.has(key) || !inScope(url, root)) return;
    if (url.origin === root.origin && !robotsAllow(rules, url)) return;
    seen.add(key);
    queue.push(url);
  };

  const pages: WebPage[] = [];
  const keep = (resource: FetchedResource): void => {
    const html = resource.contentType === '' || resource.contentType.includes('html');
    if (html) for (const link of htmlLinks(resource.body, new URL(resource.url))) enqueue(link);
    if (html && isNoIndex(resource.body)) return;
    const page = toPage(resource);
    if (page.markdown) pages.push(page);
  };
  keep(first);
  const sitemaps = await sitemapPages(root, rules, fetchOptions);
  if (sitemaps.stopped) {
    /* Stopped at the sitemap: the entry is all there is. */
    if (pages.length === 0) throw new ProcessingFailure('empty_text', `${entry} has no readable pages`);
    return { pages, truncated: true };
  }
  for (const url of sitemaps.pages) enqueue(url);

  let tried = 1;
  const report = async (): Promise<void> => {
    if (!options.onProgress) return;
    const found = Math.min(tried + queue.length, maxPages);
    try {
      await options.onProgress({ done: Math.min(tried, found), found });
    } catch {
      /* progress is for show: the crawl goes on without it */
    }
  };
  await report();

  let truncated = false;
  while (queue.length > 0 && pages.length < maxPages) {
    if (now() > deadline) {
      truncated = true;
      break;
    }
    const batch = queue.splice(0, Math.min(CONCURRENCY, maxPages - pages.length));
    const results = await Promise.allSettled(batch.map((url) => fetchDocument(url.toString(), fetchOptions)));
    let stop = false;
    for (const result of results) {
      if (result.status === 'rejected') {
        /* Keeping what was fetched. */
        if (stopsCrawl(result.reason)) stop = true;
        continue;
      }
      if (!isReadable(result.value)) continue;
      /* A redirect off the site is not a page of it. */
      if (!inScope(new URL(result.value.url), root) && result.value.url !== root.href) continue;
      if (pages.length < maxPages) keep(result.value);
    }
    tried += batch.length;
    await report();
    if (stop) {
      truncated = true;
      break;
    }
  }
  if (queue.length > 0 && pages.length >= maxPages) truncated = true;
  if (pages.length === 0) throw new ProcessingFailure('empty_text', `${entry} has no readable pages`);
  return { pages, truncated };
}
