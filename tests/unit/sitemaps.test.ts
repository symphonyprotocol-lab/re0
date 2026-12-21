import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gunzipSync } from 'node:zlib';
import { acceptsGzip, parseSitemapId, POSTS_PER_SITEMAP, REES_PER_SITEMAP, sitemapIndexXml, sitemapPart, sitemapResponse, sitemapXml } from '@/lib/sitemaps';
import { publicPage } from '@/lib/seo';
import { LOCALES } from '@/i18n/locale';
import { POSTS_TABS, postsHref } from '@/lib/domain/posts-view';

const changed = new Date('2026-11-20T08:00:00Z');
vi.mock('@/lib/services/public-rees', () => ({
  sitemapReeTotals: async () => ({ total: 3, latest: changed }),
  /* Two of the seven categories have public Rees; the rest are empty. */
  sitemapReeCategories: async () => [{ category: 'technology', latest: changed }, { category: 'life', latest: changed }],
  sitemapRees: async () => [],
}));
const posts = vi.hoisted(() => ({ list: [] as { id: string; at: Date; lang: 'zh' | 'en'; question: string }[] }));
vi.mock('@/lib/services/posts', () => ({ indexablePosts: async () => posts.list, indexablePostCount: async () => posts.list.length }));
/* Only channels with a visible post come back from the service; an empty one is never asked for. */
vi.mock('@/lib/services/channels', () => ({ indexableChannels: async () => [{ name: 'travel', at: changed }, { name: '旅行', at: changed }] }));

beforeEach(() => vi.stubEnv('APP_BASE_URL', 'https://re0.io'));
afterEach(() => vi.unstubAllEnvs());

describe('sitemap parts (lib/sitemaps.ts)', () => {
  it('reads a part from its id, and nothing else', () => {
    expect(parseSitemapId('pages')).toEqual({ kind: 'pages' });
    expect(parseSitemapId('rees-1')).toEqual({ kind: 'rees', page: 1 });
    expect(parseSitemapId('posts-12')).toEqual({ kind: 'posts', page: 12 });
    for (const id of [undefined, '', 'rees', 'rees-0', 'rees-01', 'rees-1.xml', 'pages-1', 'users-1', 'rees-1234567']) expect(parseSitemapId(id)).toBeNull();
  });

  it('keeps a part at 1,000 URLs or fewer: two per Ree or post', () => {
    expect(REES_PER_SITEMAP * 2).toBeLessThanOrEqual(1000);
    expect(POSTS_PER_SITEMAP * 2).toBeLessThanOrEqual(1000);
  });

  it('writes a part as Next wrote app/sitemap.ts: loc, hreflang alternates, lastmod, changefreq, priority', () => {
    const languages = { zh: 'https://re0.io/zh/p/1', en: 'https://re0.io/en/p/1', 'x-default': 'https://re0.io/en/p/1' };
    const xml = sitemapXml([
      { url: 'https://re0.io/zh/p/1', alternates: { languages }, lastModified: changed, changeFrequency: 'weekly', priority: 0.6 },
      { url: 'https://re0.io/en/explore?category=a&b', changeFrequency: 'daily' },
    ]);
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' +
        '<url>\n<loc>https://re0.io/zh/p/1</loc>\n' +
        '<xhtml:link rel="alternate" hreflang="zh" href="https://re0.io/zh/p/1" />\n' +
        '<xhtml:link rel="alternate" hreflang="en" href="https://re0.io/en/p/1" />\n' +
        '<xhtml:link rel="alternate" hreflang="x-default" href="https://re0.io/en/p/1" />\n' +
        '<lastmod>2026-11-20T08:00:00.000Z</lastmod>\n<changefreq>weekly</changefreq>\n<priority>0.6</priority>\n</url>\n' +
        '<url>\n<loc>https://re0.io/en/explore?category=a&amp;b</loc>\n<changefreq>daily</changefreq>\n</url>\n' +
        '</urlset>\n',
    );
    expect(sitemapXml([{ url: 'https://re0.io/en/r/x' }])).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n');
  });

  it('gzips a sitemap only for a client that takes gzip', async () => {
    for (const header of ['gzip', 'gzip, deflate, br', 'br;q=1.0, gzip;q=0.8', 'x-gzip', '*']) expect(acceptsGzip(header), header).toBe(true);
    for (const header of [null, '', 'br', 'identity', 'gzip;q=0', 'gzip; q=0.0, br', 'deflate']) expect(acceptsGzip(header), String(header)).toBe(false);
    const xml = sitemapXml([{ url: 'https://re0.io/en' }]).repeat(50);
    const zipped = await sitemapResponse(xml, new Request('https://re0.io/sitemap/pages.xml', { headers: { 'accept-encoding': 'gzip, br' } }));
    expect(zipped.headers.get('content-encoding')).toBe('gzip');
    expect(zipped.headers.get('vary')).toBe('Accept-Encoding');
    expect(gunzipSync(Buffer.from(await zipped.arrayBuffer())).toString()).toBe(xml);
    const plain = await sitemapResponse(xml, new Request('https://re0.io/sitemap/pages.xml'));
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(await plain.text()).toBe(xml);
  });

  it('indexes the parts at their absolute URLs', () => {
    const xml = sitemapIndexXml(['pages', 'rees-1', 'rees-2']);
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<sitemapindex xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
    expect([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])).toEqual([
      'https://re0.io/sitemap/pages.xml',
      'https://re0.io/sitemap/rees-1.xml',
      'https://re0.io/sitemap/rees-2.xml',
    ]);
  });

  it('lists a post once, at the URL in its language, and in both languages only when that is not known', async () => {
    posts.list = [
      { id: 'p-en', at: changed, lang: 'en', question: 'What was the Fleet Prison?' },
      { id: 'p-zh', at: changed, lang: 'zh', question: '押金怎么算？' },
      { id: 'p-mixed', at: changed, lang: 'en', question: '押金怎么算？' },
    ];
    const entries = (await sitemapPart({ kind: 'posts', page: 1 }))!;
    posts.list = [];
    expect(entries.map((entry) => entry.url)).toEqual(['https://re0.io/en/p/p-en', 'https://re0.io/zh/p/p-zh', 'https://re0.io/zh/p/p-mixed', 'https://re0.io/en/p/p-mixed']);
    expect(entries[0]).toEqual({ url: 'https://re0.io/en/p/p-en', lastModified: changed, changeFrequency: 'weekly', priority: 0.6 });
    expect(entries[1]!.alternates).toBeUndefined();
    expect(entries[2]!.alternates?.languages).toEqual({ zh: 'https://re0.io/zh/p/p-mixed', en: 'https://re0.io/en/p/p-mixed', 'x-default': 'https://re0.io/en/p/p-mixed' });
  });

  it('lists the channels that have a visible post, in both languages', async () => {
    const entries = (await sitemapPart({ kind: 'pages' }))!;
    expect(entries.filter((entry) => entry.url.includes('/c/')).map((entry) => entry.url)).toEqual([
      'https://re0.io/zh/c/travel',
      'https://re0.io/en/c/travel',
      'https://re0.io/zh/c/%E6%97%85%E8%A1%8C',
      'https://re0.io/en/c/%E6%97%85%E8%A1%8C',
    ]);
  });

  it("lists each tab of Explore's posts, in both languages, at exactly the URL its page names as canonical", async () => {
    const entries = (await sitemapPart({ kind: 'pages' }))!;
    const tabs = entries.filter((entry) => entry.url.includes('/explore?posts='));
    expect(tabs.map((entry) => entry.url)).toEqual(POSTS_TABS.flatMap((tab) => LOCALES.map((locale) => `https://re0.io/${locale}/explore?posts=${tab}`)));
    for (const tab of POSTS_TABS) {
      for (const locale of LOCALES) {
        /* What app/(product)/(discover)/explore/page.tsx's generateMetadata gives the tab. */
        const { alternates } = publicPage({ path: postsHref(tab), title: '', description: '', locale });
        expect(tabs.find((item) => item.url === alternates?.canonical)).toMatchObject({ alternates: { languages: alternates?.languages } });
      }
    }
    expect(entries.some((entry) => /[?&]q=/.test(entry.url))).toBe(false);
  });

  it('lists each Explore category that has public Rees, in both languages, at exactly the URL its page names as canonical', async () => {
    const entries = (await sitemapPart({ kind: 'pages' }))!;
    const categories = entries.filter((entry) => entry.url.includes('/explore?category='));
    expect(categories.map((entry) => entry.url)).toEqual([
      'https://re0.io/zh/explore?category=technology',
      'https://re0.io/en/explore?category=technology',
      'https://re0.io/zh/explore?category=life',
      'https://re0.io/en/explore?category=life',
    ]);
    for (const category of ['technology', 'life']) {
      for (const locale of LOCALES) {
        /* What app/(product)/(discover)/explore/page.tsx's generateMetadata gives the category's first page. */
        const { alternates } = publicPage({ path: `/explore?category=${category}`, title: '', description: '', locale });
        const entry = categories.find((item) => item.url === alternates?.canonical);
        expect(entry).toMatchObject({ lastModified: changed, changeFrequency: 'daily', alternates: { languages: alternates?.languages } });
      }
    }
    expect(entries.some((entry) => /[?&](page|sort)=/.test(entry.url))).toBe(false);
  });
});
