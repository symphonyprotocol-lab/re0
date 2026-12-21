import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';
import { isLocalizedPath, isUnlocalizedRoute, LOCALE_HEADER, localeAlternates, localizeHref, PUBLIC_PAGES, splitLocale, stripLocale, UNLOCALIZED_ROOTS } from '@/i18n/paths';
import { renderedLocale } from '@/components/shell/locale-boundary';
import robots from '@/app/robots';
import { CRAWL_DISALLOWED, QUERY_VARIANTS_DISALLOWED, WORKSPACE_PATHS, withoutRetiredParams } from '@/lib/http/private-paths';
import { crawlable } from '../fixtures/robots-match';
import { safeReturnTo } from '@/lib/domain/auth';
import { ADMIN_SESSION_COOKIE, PATH_HEADER, SESSION_COOKIE } from '@/lib/http/cookies';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

function request(path: string, headers: Record<string, string> = {}) {
  return middleware(new NextRequest(`https://re0.test${path}`, { headers }));
}

/** What the page's request carries on to rendering, and where a rewrite sends it. */
const forwarded = (response: Response, name: string) => response.headers.get(`x-middleware-request-${name}`);
const rewrittenTo = (response: Response) => response.headers.get('x-middleware-rewrite');

describe('language URLs (i18n/paths.ts)', () => {
  it('covers the public, indexable pages only', () => {
    for (const path of ['/', '/pricing', '/explore', '/legal/terms', '/legal/privacy', '/legal/source', '/legal/bounties', '/r/some-ree', '/bounties', '/bounties/mosa']) expect(isLocalizedPath(path)).toBe(true);
    for (const path of ['/s/some-ree', '/r/some-ree/opengraph-image-abc', '/login', '/checkout', '/dashboard', '/rees', '/admin/users', '/api/explore', '/api/bounties/mosa', '/bounties/mosa/x', '/legal', '/sitemap.xml']) {
      expect(isLocalizedPath(path)).toBe(false);
    }
  });

  it('localizes every page the sitemap lists from the same list', () => {
    expect(PUBLIC_PAGES.map((page) => page.path)).toEqual(['/', '/explore', '/about', '/pricing', '/bounties', '/legal/terms', '/legal/privacy', '/legal/source', '/legal/bounties']);
    for (const { path } of PUBLIC_PAGES) expect(isLocalizedPath(path)).toBe(true);
  });

  it('knows which language the server renders a path in', () => {
    expect(renderedLocale('/en/explore', 'zh')).toBe('en');
    expect(renderedLocale('/zh', 'en')).toBe('zh');
    expect(renderedLocale('/rees', 'en')).toBe('en');
    expect(renderedLocale('/login', 'zh')).toBe('zh');
  });

  it('splits and strips the prefix', () => {
    expect(splitLocale('/en/pricing')).toEqual({ locale: 'en', path: '/pricing' });
    expect(splitLocale('/zh')).toEqual({ locale: 'zh', path: '/' });
    expect(splitLocale('/fr/pricing')).toBeNull();
    expect(splitLocale('/explore')).toBeNull();
    expect(stripLocale('/en/r/x')).toBe('/r/x');
    expect(stripLocale('/rees')).toBe('/rees');
  });

  it('localizes links to public pages, keeping query and hash, and leaves the rest alone', () => {
    expect(localizeHref('en', '/')).toBe('/en');
    expect(localizeHref('zh', '/explore?category=tech&q=a%2Fb')).toBe('/zh/explore?category=tech&q=a%2Fb');
    expect(localizeHref('en', '/r/x#comments')).toBe('/en/r/x#comments');
    expect(localizeHref('en', '/en/r/x')).toBe('/en/r/x');
    for (const href of ['/rees/new', '/login?returnTo=%2Fr%2Fx', '/s/x', 'https://example.com/pricing', '//evil.example/', '#top']) expect(localizeHref('en', href)).toBe(href);
  });

  it('lists each language and the English page as x-default', () => {
    expect(localeAlternates('/pricing', (path) => `https://re0.io${path}`)).toEqual({
      zh: 'https://re0.io/zh/pricing',
      en: 'https://re0.io/en/pricing',
      'x-default': 'https://re0.io/en/pricing',
    });
    expect(localeAlternates('/', (path) => `https://re0.io${path}`)['x-default']).toBe('https://re0.io/en');
  });
});

describe('middleware: language URLs', () => {
  it('moves a public page asked for with a retired parameter to the page itself, for good, keeping the rest of the query', () => {
    const moved = (path: string, headers?: Record<string, string>) => {
      const response = request(path, headers);
      return [response.status, response.headers.get('location')];
    };
    expect(moved('/zh/r/some-ree?from=/explore?q=Wealth')).toEqual([308, 'https://re0.test/zh/r/some-ree']);
    expect(moved('/en/r/some-ree?from=/explore?q=Full-stack&rp=2')).toEqual([308, 'https://re0.test/en/r/some-ree']);
    expect(moved('/en/r/some-ree?tab=intro&rp=2')).toEqual([308, 'https://re0.test/en/r/some-ree?tab=intro']);
    expect(moved('/en/p/6f1c3c1e-8a3b-4d2e-9b1f-0c2d3e4f5a6b?from=%2Fexplore')).toEqual([308, 'https://re0.test/en/p/6f1c3c1e-8a3b-4d2e-9b1f-0c2d3e4f5a6b']);
    expect(moved('/zh/explore?q=tea&from=%2F')).toEqual([308, 'https://re0.test/zh/explore?q=tea']);
    /* A plain path goes to its language without the parameter, in one step. */
    expect(moved('/r/some-ree?from=%2Fexplore', { 'accept-language': 'zh-CN' })).toEqual([307, 'https://re0.test/zh/r/some-ree']);
    /* Pages with no language URLs keep their own `from` (the console's way back). */
    expect(request('/admin/users/1?from=%2Fadmin%2Fusers', { cookie: `${ADMIN_SESSION_COOKIE}=x` }).headers.get('location')).toBeNull();
    expect(withoutRetiredParams('?q=a%2Fb&page=2')).toBeNull();
    expect(withoutRetiredParams('?rp=2')).toBe('');
  });

  it('serves /en/... from the plain page with the language fixed by the URL, whatever the visitor prefers', () => {
    const response = request('/en/r/some-ree?tab=intro', { cookie: 're0_lang=zh', 'accept-language': 'zh-CN,zh;q=0.9' });
    expect(response.headers.get('location')).toBeNull();
    expect(rewrittenTo(response)).toBe('https://re0.test/r/some-ree?tab=intro');
    expect(forwarded(response, LOCALE_HEADER)).toBe('en');
    expect(response.headers.get('content-security-policy')).toContain("'strict-dynamic'");
    expect(rewrittenTo(request('/zh'))).toBe('https://re0.test/');
    expect(forwarded(request('/zh'), LOCALE_HEADER)).toBe('zh');
  });

  it('never takes the language header from the client', () => {
    expect(forwarded(request('/en/pricing', { [LOCALE_HEADER]: 'zh' }), LOCALE_HEADER)).toBe('en');
    expect(forwarded(request('/rees', { [LOCALE_HEADER]: 'en', cookie: `${SESSION_COOKIE}=x` }), LOCALE_HEADER)).toBeNull();
  });

  it('sends a plain public URL on to the visitor\'s language, query kept: cookie, then Accept-Language, then zh', () => {
    const byCookie = request('/r/some-ree?join=1', { cookie: 're0_lang=en', 'accept-language': 'zh-CN' });
    expect(byCookie.status).toBe(307);
    expect(byCookie.headers.get('location')).toBe('https://re0.test/en/r/some-ree?join=1');
    expect(byCookie.headers.get('vary')).toBe('Cookie, Accept-Language');
    expect(request('/', { 'accept-language': 'en-GB,en;q=0.8' }).headers.get('location')).toBe('https://re0.test/en');
    const chinese = request('/pricing', { 'accept-language': 'pt-BR' });
    expect(chinese.status).toBe(307);
    expect(chinese.headers.get('location')).toBe('https://re0.test/zh/pricing');
    expect(request('/pricing', { cookie: 're0_lang=zh' }).headers.get('location')).toBe('https://re0.test/zh/pricing');
  });

  it('moves a request that names no language (a crawler) permanently to the English page, the x-default', () => {
    /* Googlebot sends no Accept-Language and no cookie; the 307s were chosen as canonicals (GSC 2026-11, 问题 4). */
    for (const headers of [{}, { 'accept-language': '' }, { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' }] as Record<string, string>[]) {
      const response = request('/r/some-ree?join=1', headers);
      expect(response.status).toBe(308);
      expect(response.headers.get('location')).toBe('https://re0.test/en/r/some-ree?join=1');
      expect(response.headers.get('vary')).toBe('Cookie, Accept-Language');
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    }
    expect(request('/').headers.get('location')).toBe('https://re0.test/en');
    expect(request('/pricing', { cookie: 'other=1' }).status).toBe(308);
  });

  it('serves /sitemap.xml from the sitemap index route, the parts under /sitemap/ as they are', () => {
    expect(rewrittenTo(request('/sitemap.xml'))).toBe('https://re0.test/sitemap-index.xml');
    expect(request('/sitemap.xml').headers.get('location')).toBeNull();
    expect(rewrittenTo(request('/sitemap/rees-1.xml'))).toBeNull();
  });

  it('drops a prefix in front of a page that has one URL for both languages', () => {
    expect(request('/en/dashboard?x=1').headers.get('location')).toBe('https://re0.test/dashboard?x=1');
    expect(request('/zh/s/some-ree').headers.get('location')).toBe('https://re0.test/s/some-ree');
  });

  it('answers a prefix in front of no page at all where it is, in that language, instead of sending it on', () => {
    for (const [path, locale, plain] of [['/en/nonexistent', 'en', '/nonexistent'], ['/zh/a/b/c?x=1', 'zh', '/a/b/c?x=1'], ['/en/legal/nope', 'en', '/legal/nope'], ['/zh/explore/x', 'zh', '/explore/x'], ['/en/r', 'en', '/r'], ['/zh/r/some-ree/junk', 'zh', '/r/some-ree/junk']] as const) {
      const response = request(path);
      expect(response.headers.get('location'), path).toBeNull();
      /* Served by the plain path, which has no page: Next's 404 (app/not-found.tsx, noindex), in the URL's language. */
      expect(rewrittenTo(response), path).toBe(`https://re0.test${plain}`);
      expect(forwarded(response, LOCALE_HEADER), path).toBe(locale);
    }
    /* A bounty's own URL is a language URL; one that does not exist is the page's notFound(), not this. */
    expect(rewrittenTo(request('/en/bounties/nope'))).toBe('https://re0.test/bounties/nope');
  });

  it('still drops the prefix in front of every route with one URL for both languages, unknown paths below them included', () => {
    for (const [path, plain] of [['/en/dashboard', '/dashboard'], ['/zh/admin/users', '/admin/users'], ['/en/api/explore', '/api/explore'], ['/en/r/some-ree/opengraph-image-abc', '/r/some-ree/opengraph-image-abc'], ['/en/opengraph-image-abc', '/opengraph-image-abc'], ['/zh/robots.txt', '/robots.txt'], ['/en/sitemap.xml', '/sitemap.xml'], ['/en/sitemap/pages.xml', '/sitemap/pages.xml'], ['/zh/rees/new/x', '/rees/new/x'], ['/en/r/some-ree/opengraph-image', '/r/some-ree/opengraph-image'], ['/en/_next/static/chunks/x.js', '/_next/static/chunks/x.js']] as const) {
      expect(request(path).headers.get('location'), path).toBe(`https://re0.test${plain}`);
    }
  });

  it('never sends a request to another host, whatever its path holds', () => {
    for (const path of ['/en//elsewhere.test/x', '/zh///elsewhere.test', '//elsewhere.test/en', '/en/%2F%2Felsewhere.test']) {
      const response = request(path);
      for (const target of [response.headers.get('location'), rewrittenTo(response)]) if (target) expect(new URL(target, 'https://re0.test').origin, path).toBe('https://re0.test');
    }
  });

  it('knows the first segment of every route in app/ that has one URL for both languages, and no other', () => {
    /* Every route file, at the URL Next serves it from: groups `(x)` add nothing, `[x]` is any one segment, `[...x]` any several. */
    const METADATA = /^(opengraph-image|twitter-image|icon|apple-icon)\.(tsx|ts|png|jpg|svg)$|^(favicon\.ico|robots\.ts|sitemap\.ts|manifest\.ts)$/;
    const urls: string[] = [];
    const walk = (dir: string, url: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (entry.name.startsWith('_') || entry.name.startsWith('@')) continue;
          const segment = /^\(.*\)$/.test(entry.name) ? '' : `/${entry.name.replace(/^\[\.\.\.(.+)\]$/, '$1/more').replace(/^\[(.+)\]$/, '$1')}`;
          walk(join(dir, entry.name), url + segment);
        } else if (/^(page|route)\.(tsx|ts)$/.test(entry.name)) {
          urls.push(url || '/');
        } else if (METADATA.test(entry.name)) {
          urls.push(`${url}/${entry.name === 'robots.ts' ? 'robots.txt' : entry.name.replace(/\.tsx?$/, '')}`);
        }
      }
    };
    walk(join(process.cwd(), 'app'), '');
    expect(urls.length).toBeGreaterThan(50);
    const unlocalized = urls.filter((url) => !isLocalizedPath(url));
    for (const url of unlocalized) expect(isUnlocalizedRoute(url), url).toBe(true);
    /* No name on the list that no route has (`sitemap.xml` is the middleware's rewrite to `sitemap-index.xml`). */
    const roots = new Set(unlocalized.map((url) => url.split('/')[1]));
    expect([...UNLOCALIZED_ROOTS].filter((root) => !roots.has(root) && root !== 'sitemap.xml' && root !== '_next')).toEqual([]);
    /* And none that a language URL starts with but has no route of its own of that kind (`/en/legal/nope` is a 404 in English). */
    for (const root of ['explore', 'legal', 'about', 'pricing', 'bounties', 'p', 'c', 'r']) expect(UNLOCALIZED_ROOTS.has(root), root).toBe(false);
  });

  it('leaves the share page, sign-in and the workspace where they are', () => {
    for (const path of ['/s/some-ree', '/login', '/checkout']) expect(request(path).headers.get('location')).toBeNull();
    const signedIn = request('/rees', { cookie: `${SESSION_COOKIE}=x` });
    expect(signedIn.headers.get('location')).toBeNull();
    expect(forwarded(signedIn, PATH_HEADER.toLowerCase())).toBe('/rees');
  });
});

describe('private paths: one list for the sign-in gate and robots.txt', () => {
  it('gates every workspace path and keeps crawlers out of it', () => {
    const disallowed = robots().rules;
    expect(Array.isArray(disallowed) ? null : disallowed.disallow).toEqual([...CRAWL_DISALLOWED, ...QUERY_VARIANTS_DISALLOWED]);
    for (const path of WORKSPACE_PATHS) {
      /* robots.txt matches by prefix, so `/me` is listed as `/me/` and `/media` stays open. */
      expect(CRAWL_DISALLOWED).toContain(path === '/me' ? '/me/' : path);
      expect(request(`${path}/x`).headers.get('location')).toBe(`https://re0.test/login?returnTo=${encodeURIComponent(`${path}/x`)}`);
    }
  });

  it('keeps crawlers off the sign-in page\'s returnTo copies but not off /login itself', () => {
    /* GSC 2026-11: 2,964 of 5.34k unindexed URLs were /login?returnTo=... */
    expect(CRAWL_DISALLOWED).toContain('/login?');
    expect(CRAWL_DISALLOWED).not.toContain('/login');
  });

  it('keeps crawlers off the query copies of Ree and post pages (ClaudeBot, 2026-11: 3.0M ?ap= fetches)', () => {
    for (const url of [
      '/en/r/ree-abc?ap=2',
      '/zh/r/ree-abc?ap=730&tab=intro',
      '/en/r/ree-abc?tab=intro&ap=3',
      '/r/ree-abc?ap=2',
      '/en/r/ree-abc?tab=comments',
      '/en/r/ree-abc?compose=public&ree=9c74fe9f&name=RE0',
      '/en/r/ree-abc?ap=2&compose=public',
      '/en/p/ba7d7d4d?compose=public&quote=ba7d7d4d',
      '/en/r/ree-abc?video=1',
      '/login?returnTo=%2Fr%2Free-abc%3Fap%3D2',
    ]) expect(crawlable(url), url).toBe(false);
  });

  it('leaves the pages themselves, Explore\'s lists and the preview images open', () => {
    for (const url of [
      '/', '/en', '/en?tab=latest', '/login',
      '/en/r/ree-abc', '/zh/r/ree-abc', '/r/ree-abc', '/en/p/ba7d7d4d', '/s/ree-abc',
      '/en/explore', '/en/explore?category=business', '/en/explore?category=business&page=2', '/en/explore?q=MCP', '/en/explore?q=ap', '/en/explore?q=x&apx=1',
      /* Link previews: Next's metadata image URL carries a hash query, and preview bots read robots.txt too. */
      '/r/ree-abc/opengraph-image-s043vs?b430b4340a13929f', '/en/r/ree-abc/opengraph-image-s043vs?b430b4340a13929f', '/og/p/ba7d7d4d?v=nJvZc8JDnqEE',
      '/media/avatars/x.webp',
    ]) expect(crawlable(url), url).toBe(true);
  });
});

describe('sign-in return paths', () => {
  it('accepts a language URL wherever its plain page is accepted', () => {
    expect(safeReturnTo('/en/r/some-ree#comments')).toBe('/en/r/some-ree#comments');
    expect(safeReturnTo('/zh')).toBe('/zh');
    expect(safeReturnTo('/en/admin/models')).toBe('/rees');
    expect(safeReturnTo('//en/r/x')).toBe('/rees');
  });
});
