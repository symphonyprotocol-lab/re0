/**
 * robots.txt for re0's page fetches (lib/infra/connectors/robots.ts, RFC
 * 9309), and how `fetchPage` and `crawlSite` (web.ts) obey it through
 * http.ts `beforeRequest`. The fetches run for real against a stubbed
 * `fetch`, so every request a hop, a sitemap or a page makes is seen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matches, normalize, OPEN, parseRobots, robotsAllow, fetchRobots } from '@/lib/infra/connectors/robots';
import { fetchDocument } from '@/lib/infra/connectors/http';
import { crawlSite, fetchPage } from '@/lib/infra/connectors/web';

/* ------------------------------------------------------------- a fake web */

interface Answer {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  /** Never answers; aborted by the request's signal. */
  hang?: boolean;
  /** The connection fails. */
  fail?: boolean;
}

const routes = new Map<string, Answer>();
const requested: string[] = [];
const HTML = { 'content-type': 'text/html' };

const route = (href: string, answer: Answer) => void routes.set(href, answer);
const robots = (body: string, origin = 'https://docs.example.com') => route(`${origin}/robots.txt`, { headers: { 'content-type': 'text/plain' }, body });
const redirect = (from: string, to: string) => route(from, { status: 301, headers: { location: to } });
const page = (href: string, links: string[] = []) =>
  route(href, { headers: HTML, body: `<html><head><title>${new URL(href).pathname}</title></head><body><p>Text on ${href}.</p>${links.map((link) => `<a href="${link}">${link}</a>`).join('')}</body></html>` });
const sitemap = (href: string, locs: string[], index = false) =>
  route(href, { headers: { 'content-type': 'application/xml' }, body: index ? `<sitemapindex>${locs.map((loc) => `<sitemap><loc>${loc}</loc></sitemap>`).join('')}</sitemapindex>` : `<urlset>${locs.map((loc) => `<url><loc>${loc}</loc></url>`).join('')}</urlset>` });
const asked = (path: string) => requested.some((href) => new URL(href).pathname === path);

beforeEach(() => {
  routes.clear();
  requested.length = 0;
  vi.stubGlobal('fetch', async (input: URL | string, init?: RequestInit) => {
    const href = String(input);
    requested.push(href);
    const answer = routes.get(href) ?? { status: 404, body: 'not here' };
    if (answer.fail) throw new TypeError('fetch failed');
    if (answer.hang) {
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    }
    return new Response(answer.body ?? '', { status: answer.status ?? 200, headers: answer.headers ?? {} });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const allows = (body: string, path: string) => robotsAllow({ ...parseRobots(body), unreachable: false }, new URL(path, 'https://docs.example.com'));

/* ----------------------------------------------------------------- rules */

describe('robots.txt rules', () => {
  it('follow the * group when none names re0-knowledge', () => {
    const body = 'User-agent: *\nDisallow: /private/\n\nUser-agent: OtherBot\nDisallow: /';
    expect(allows(body, '/docs/a')).toBe(true);
    expect(allows(body, '/private/x')).toBe(false);
  });

  it('follow the re0-knowledge group over *, matched without case or version', () => {
    const body = 'User-agent: *\nDisallow: /\n\nUser-agent: RE0-Knowledge/1.0\nDisallow: /drafts/';
    expect(allows(body, '/docs/a')).toBe(true);
    expect(allows(body, '/drafts/x')).toBe(false);
    expect(allows('User-agent: re0-knowledge\nDisallow: /', '/docs/a')).toBe(false);
  });

  it('let a trailing re0-knowledge line with no rules allow everything: its own group, empty', () => {
    const body = 'User-agent: *\nDisallow: /private/\n\nUser-agent: re0-knowledge';
    expect(parseRobots(body).rules).toEqual([]);
    expect(allows(body, '/private/x')).toBe(true);
  });

  it('merge groups that share agent lines, and every group naming re0-knowledge', () => {
    const body = 'User-agent: a-bot\nUser-agent: re0-knowledge\nDisallow: /x/\n\nUser-agent: re0-knowledge\nDisallow: /y/';
    expect(allows(body, '/x/1')).toBe(false);
    expect(allows(body, '/y/1')).toBe(false);
    expect(allows(body, '/z/1')).toBe(true);
  });

  it('take the longest match, and Allow on a tie', () => {
    const body = 'User-agent: *\nDisallow: /docs/\nAllow: /docs/public/\nDisallow: /same\nAllow: /same';
    expect(allows(body, '/docs/a')).toBe(false);
    expect(allows(body, '/docs/public/a')).toBe(true);
    expect(allows(body, '/same')).toBe(true);
  });

  it('read * and a final $, the query included', () => {
    const body = 'User-agent: *\nDisallow: /*.pdf$\nDisallow: /*?print=';
    expect(allows(body, '/a/b.pdf')).toBe(false);
    expect(allows(body, '/a/b.pdf.html')).toBe(true);
    expect(allows(body, '/a?print=1')).toBe(false);
    expect(allows(body, '/a?page=1')).toBe(true);
  });

  it('treat an empty Disallow, comments and stray lines as allowing', () => {
    expect(allows('# all welcome\nUser-agent: *\nDisallow:\nCrawl-delay: 10\nnonsense', '/anything')).toBe(true);
    expect(allows('', '/anything')).toBe(true);
  });

  it('compare paths and rules percent-encoded alike: unreserved decoded, upper-case hex, non-ASCII as UTF-8', () => {
    expect(normalize('/a%2fb/%e2%82%ac')).toBe('/a%2Fb/%E2%82%AC');
    expect(normalize('/a%7Eb/%41%2d%5f%2E')).toBe('/a~b/A-_.');
    expect(allows('User-agent: *\nDisallow: /a~b', '/a%7Eb/c')).toBe(false);
    expect(allows('User-agent: *\nDisallow: /a%7eb', '/a~b/c')).toBe(false);
    expect(allows('User-agent: *\nDisallow: /a%2fb', '/a%2Fb/c')).toBe(false);
    expect(allows('User-agent: *\nDisallow: /a%2Fb', '/a%2fb/c')).toBe(false);
    expect(allows('User-agent: *\nDisallow: /café/', '/caf%C3%A9/menu')).toBe(false);
    expect(allows('User-agent: *\nDisallow: /a b/', '/a%20b/c')).toBe(false);
  });

  it('keep the Sitemap lines, whatever group they sit in', () => {
    expect(parseRobots('User-agent: *\nDisallow: /x\nSitemap: https://docs.example.com/s.xml').sitemaps).toEqual(['https://docs.example.com/s.xml']);
  });

  it('always allow robots.txt itself', () => {
    expect(allows('User-agent: *\nDisallow: /', '/robots.txt')).toBe(true);
  });
});

describe('the wildcard matcher', () => {
  const rule = (written: string) => parseRobots(`User-agent: *\nDisallow: ${written}`).rules[0]!;

  it('matches prefixes, wildcards and the end', () => {
    expect(matches(rule('/a*c'), '/abbbc/x')).toBe(true);
    expect(matches(rule('/a*c$'), '/abbbc/x')).toBe(false);
    expect(matches(rule('/a*c$'), '/abbbc')).toBe(true);
    expect(matches(rule('*'), '/')).toBe(true);
    expect(matches(rule('/x'), '/')).toBe(false);
  });

  it('stays fast on many long rules and a very long path', () => {
    const written = `/${`${'a'.repeat(31)}*`.repeat(63)}b`;
    expect(written.length).toBeGreaterThan(2000);
    const body = `User-agent: *\n${Array.from({ length: 240 }, () => `Disallow: ${written}`).join('\n')}`;
    const robots = { ...parseRobots(body), unreachable: false };
    /* The group keeps at most 128 KiB of whole patterns; the rest are Disallow prefixes. */
    const whole = robots.rules.filter((rule) => rule.segments.length > 1);
    expect(whole.reduce((sum, rule) => sum + rule.pattern.length, 0)).toBeLessThanOrEqual(128 * 1024);
    expect(whole.length).toBeGreaterThan(0);
    expect(robots.rules).toHaveLength(240);
    /* The whole rules all fail at their final `b` after a full scan; a prefix rule then matches. */
    const url = new URL(`https://docs.example.com/${'a'.repeat(32 * 1024)}`);
    const started = performance.now();
    for (let round = 0; round < 10; round += 1) expect(robotsAllow(robots, url)).toBe(false);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('past the group budget, drops an Allow and keeps a Disallow by its literal prefix', () => {
    const filler = Array.from({ length: 70 }, (_, index) => `Disallow: /filler${index}/${'f'.repeat(2000)}`).join('\n');
    const body = `User-agent: *\n${filler}\nAllow: /late/open/\nDisallow: /late/*.pdf$\nDisallow: /late/plain`;
    const robots = { ...parseRobots(body), unreachable: false };
    const tail = robots.rules.slice(-2);
    expect(tail).toMatchObject([{ allow: false, pattern: '/late/', anchored: false }, { allow: false, pattern: '/late/plain' }]);
    expect(robots.rules.some((rule) => rule.allow)).toBe(false);
    /* Still blocked, and wider: the cut rule now covers all of /late/. */
    const url = (path: string) => new URL(path, 'https://docs.example.com');
    expect(robotsAllow(robots, url('/late/plain/x'))).toBe(false);
    expect(robotsAllow(robots, url('/late/a.pdf'))).toBe(false);
    expect(robotsAllow(robots, url('/late/open/a.html'))).toBe(false);
    expect(robotsAllow(robots, url('/elsewhere'))).toBe(true);
  });

  it('stays fast on a rule built to make a backtracking matcher slow', () => {
    const body = `User-agent: *\nDisallow: /${'*a'.repeat(60)}b\nDisallow: /${'a*'.repeat(30)}$`;
    const robots = { ...parseRobots(body), unreachable: false };
    const url = new URL(`https://docs.example.com/${'a'.repeat(2000)}`);
    const started = performance.now();
    for (let round = 0; round < 20; round += 1) expect(robotsAllow(robots, url)).toBe(false);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('caps a rule: a long Disallow is cut, which only widens it; a long Allow is dropped', () => {
    const stars = `/x${'*y'.repeat(100)}`;
    const [disallow] = parseRobots(`User-agent: *\nDisallow: ${stars}$`).rules;
    expect(disallow!.pattern.split('*')).toHaveLength(65);
    expect(disallow!.anchored).toBe(false);
    expect(parseRobots(`User-agent: *\nAllow: ${stars}`).rules).toEqual([]);
    expect(parseRobots(`User-agent: *\nDisallow: /${'z'.repeat(5000)}`).rules[0]!.pattern).toHaveLength(2048);
  });
});

/* -------------------------------------------------------- fetching robots */

describe('fetching robots.txt', () => {
  const origin = 'https://docs.example.com';

  it('allows everything when there is none, it is refused, or a bot check stands in its place', async () => {
    expect(await fetchRobots(origin)).toEqual(OPEN);
    route(`${origin}/robots.txt`, { status: 403, body: 'no' });
    expect(await fetchRobots(origin)).toEqual(OPEN);
    route(`${origin}/robots.txt`, { status: 403, headers: { 'cf-mitigated': 'challenge' } });
    expect(await fetchRobots(origin)).toEqual(OPEN);
  });

  it('allows nothing for now on a server error, a throttle, or no answer', async () => {
    for (const answer of [{ status: 503 }, { status: 429 }, { status: 403, headers: { 'retry-after': '60' } }, { fail: true }] as Answer[]) {
      route(`${origin}/robots.txt`, answer);
      expect((await fetchRobots(origin)).unreachable, JSON.stringify(answer)).toBe(true);
    }
  });

  it('gives up by its deadline, the crawl’s if that is sooner', async () => {
    route(`${origin}/robots.txt`, { hang: true });
    const started = Date.now();
    expect((await fetchRobots(origin, { deadline: Date.now() + 100 })).unreachable).toBe(true);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('reads a robots.txt sent as HTML unless it really is a page', async () => {
    route(`${origin}/robots.txt`, { headers: HTML, body: 'User-agent: *\nDisallow: /private/' });
    expect((await fetchRobots(origin)).rules).toHaveLength(1);
    route(`${origin}/robots.txt`, { headers: HTML, body: '<!DOCTYPE html><html><body>User-agent: *<br>Disallow: /</body></html>' });
    expect(await fetchRobots(origin)).toEqual(OPEN);
  });

  it('reads an oversized one up to 500 KiB, cut at the last line break', async () => {
    const head = 'User-agent: *\nDisallow: /private/\n';
    const padding = '#'.repeat(500 * 1024 - head.length - 6) + '\n';
    route(`${origin}/robots.txt`, { headers: { 'content-type': 'text/plain' }, body: `${head}${padding}Disallow: /abcdefgh\n` });
    const fetched = await fetchRobots(origin);
    expect(fetched.unreachable).toBe(false);
    expect(fetched.rules.map((rule) => rule.pattern)).toEqual(['/private/']);
  });

  it('follows five redirects, and past them counts as unavailable', async () => {
    const hops = (count: number) => {
      routes.clear();
      for (let hop = 0; hop < count; hop += 1) redirect(hop === 0 ? `${origin}/robots.txt` : `${origin}/r${hop}`, `${origin}/r${hop + 1}`);
      route(`${origin}/r${count}`, { headers: { 'content-type': 'text/plain' }, body: 'User-agent: *\nDisallow: /' });
    };
    hops(5);
    expect((await fetchRobots(origin)).rules).toHaveLength(1);
    hops(6);
    expect(await fetchRobots(origin)).toEqual(OPEN);
  });
});

describe('fetchBytes with truncate', () => {
  it('keeps the first maxBytes and says so, where it otherwise fails', async () => {
    route('https://docs.example.com/big.txt', { headers: { 'content-type': 'text/plain' }, body: '0123456789abcdef' });
    await expect(fetchDocument('https://docs.example.com/big.txt', { maxBytes: 10, truncate: true })).resolves.toMatchObject({ body: '0123456789', truncated: true });
    await expect(fetchDocument('https://docs.example.com/big.txt', { maxBytes: 100, truncate: true })).resolves.toMatchObject({ truncated: false });
    await expect(fetchDocument('https://docs.example.com/big.txt', { maxBytes: 10 })).rejects.toMatchObject({ code: 'source_too_large' });
  });
});

/* ------------------------------------------------------------ one page */

describe('a single page fetch', () => {
  it('is refused without requesting the page when robots.txt disallows it', async () => {
    robots('User-agent: re0-knowledge\nDisallow: /docs/private/');
    page('https://docs.example.com/docs/a');
    await expect(fetchPage('https://docs.example.com/docs/private/b')).rejects.toMatchObject({ code: 'robots_disallowed' });
    expect(requested).toEqual(['https://docs.example.com/robots.txt']);
    await expect(fetchPage('https://docs.example.com/docs/a')).resolves.toMatchObject({ title: '/docs/a' });
  });

  it('never requests a disallowed redirect hop', async () => {
    robots('User-agent: *\nDisallow: /docs/private/');
    redirect('https://docs.example.com/docs/moved', '/docs/private/here');
    page('https://docs.example.com/docs/private/here');
    await expect(fetchPage('https://docs.example.com/docs/moved')).rejects.toMatchObject({ code: 'robots_disallowed' });
    expect(asked('/docs/private/here')).toBe(false);
  });

  it('asks each origin’s own robots.txt: http beside https on the same host', async () => {
    robots('User-agent: *\nDisallow:', 'https://docs.example.com');
    robots('User-agent: *\nDisallow: /docs/', 'http://docs.example.com');
    redirect('https://docs.example.com/docs/a', 'http://docs.example.com/docs/a');
    await expect(fetchPage('https://docs.example.com/docs/a')).rejects.toMatchObject({ code: 'robots_disallowed' });
    expect(requested).not.toContain('http://docs.example.com/docs/a');
  });

  it('waits while robots.txt is unreachable, as robots_unreachable', async () => {
    route('https://docs.example.com/robots.txt', { status: 503 });
    await expect(fetchPage('https://docs.example.com/docs/a')).rejects.toMatchObject({ code: 'robots_unreachable' });
    expect(requested).toEqual(['https://docs.example.com/robots.txt']);
  });

  it('goes ahead when there is no robots.txt', async () => {
    page('https://docs.example.com/docs/a');
    await expect(fetchPage('https://docs.example.com/docs/a')).resolves.toMatchObject({ title: '/docs/a' });
  });
});

/* ------------------------------------------------------------- a crawl */

describe('a site crawl', () => {
  const entry = 'https://docs.example.com/docs/';

  it('never requests the pages or hops robots.txt disallows, and reads robots.txt once', async () => {
    robots('User-agent: *\nDisallow: /docs/private/\nDisallow: /*?print=');
    page(entry, ['/docs/a', '/docs/private/b', '/docs/c?print=1', '/docs/moved']);
    page('https://docs.example.com/docs/a');
    redirect('https://docs.example.com/docs/moved', '/docs/private/here');
    const { pages } = await crawlSite(new URL(entry));
    expect(pages.map((item) => new URL(item.url).pathname).sort()).toEqual(['/docs/', '/docs/a']);
    expect(asked('/docs/private/b') || asked('/docs/private/here') || requested.some((href) => href.includes('print='))).toBe(false);
    expect(requested.filter((href) => href.endsWith('/robots.txt'))).toEqual(['https://docs.example.com/robots.txt']);
  });

  it('walks only the sitemaps and sitemap pages robots.txt allows', async () => {
    robots('User-agent: *\nDisallow: /sitemaps/private/\nDisallow: /docs/private/\nSitemap: https://docs.example.com/sitemap_index.xml');
    sitemap('https://docs.example.com/sitemap_index.xml', ['https://docs.example.com/sitemaps/public.xml', 'https://docs.example.com/sitemaps/private/more.xml'], true);
    sitemap('https://docs.example.com/sitemaps/public.xml', ['https://docs.example.com/docs/a', 'https://docs.example.com/docs/private/b']);
    sitemap('https://docs.example.com/sitemaps/private/more.xml', ['https://docs.example.com/docs/c']);
    page(entry);
    page('https://docs.example.com/docs/a');
    page('https://docs.example.com/docs/c');
    const { pages } = await crawlSite(new URL(entry));
    expect(pages.map((item) => new URL(item.url).pathname).sort()).toEqual(['/docs/', '/docs/a']);
    expect(asked('/sitemaps/public.xml')).toBe(true);
    expect(asked('/sitemaps/private/more.xml') || asked('/docs/private/b') || asked('/docs/c')).toBe(false);
  });

  it('asks an http link on an https site under http’s own robots.txt', async () => {
    robots('User-agent: *\nDisallow:');
    robots('User-agent: *\nDisallow: /docs/h', 'http://docs.example.com');
    page(entry, ['http://docs.example.com/docs/h', '/docs/a']);
    page('https://docs.example.com/docs/a');
    page('http://docs.example.com/docs/h');
    const { pages } = await crawlSite(new URL(entry));
    expect(pages.map((item) => item.url).sort()).toEqual(['https://docs.example.com/docs/', 'https://docs.example.com/docs/a']);
    expect(requested).not.toContain('http://docs.example.com/docs/h');
  });

  it('stops at a bot check or a throttle on a sitemap, keeping the entry', async () => {
    for (const blocked of [{ status: 403, headers: { 'cf-mitigated': 'challenge' } }, { status: 429 }] as Answer[]) {
      routes.clear();
      requested.length = 0;
      robots('User-agent: *\nDisallow:\nSitemap: https://docs.example.com/sitemap.xml');
      route('https://docs.example.com/sitemap.xml', blocked);
      page(entry, ['/docs/a']);
      page('https://docs.example.com/docs/a');
      const { pages, truncated } = await crawlSite(new URL(entry));
      expect(truncated, JSON.stringify(blocked)).toBe(true);
      expect(pages.map((item) => new URL(item.url).pathname)).toEqual(['/docs/']);
      expect(asked('/docs/a')).toBe(false);
    }
  });

  it('skips links over 4 KiB, and a single fetch refuses one before any request', async () => {
    const long = `/docs/${'x'.repeat(5000)}`;
    page(entry, [long, '/docs/a']);
    page('https://docs.example.com/docs/a');
    const { pages } = await crawlSite(new URL(entry));
    expect(pages.map((item) => new URL(item.url).pathname).sort()).toEqual(['/docs/', '/docs/a']);
    expect(asked(long)).toBe(false);
    requested.length = 0;
    await expect(fetchPage(`https://docs.example.com${long}`)).rejects.toMatchObject({ code: 'url_too_long' });
    expect(requested).toEqual([]);
  });

  it('fails when robots.txt disallows the entry', async () => {
    robots('User-agent: re0-knowledge\nDisallow: /docs/');
    await expect(crawlSite(new URL(entry))).rejects.toMatchObject({ code: 'robots_disallowed' });
    expect(requested).toEqual(['https://docs.example.com/robots.txt']);
  });

  it('stops at a bot check or a throttle, keeping the pages fetched so far', async () => {
    for (const blocked of [{ status: 403, headers: { 'cf-mitigated': 'challenge' } }, { status: 429 }] as Answer[]) {
      routes.clear();
      requested.length = 0;
      const links = Array.from({ length: 8 }, (_, index) => `/docs/p${index + 1}`);
      page(entry, links);
      for (const link of links) page(`https://docs.example.com${link}`);
      route('https://docs.example.com/docs/p2', blocked);
      const { pages, truncated } = await crawlSite(new URL(entry));
      expect(truncated, JSON.stringify(blocked)).toBe(true);
      /* The batch of six it was in still counts; the two after it are never asked for. */
      expect(pages.map((item) => new URL(item.url).pathname).sort()).toEqual(['/docs/', '/docs/p1', '/docs/p3', '/docs/p4', '/docs/p5', '/docs/p6']);
      expect(asked('/docs/p7') || asked('/docs/p8')).toBe(false);
    }
  });
});
