/**
 * robots.txt for re0's page fetches (lib/infra/connectors/robots.ts, RFC
 * 9309), and how `fetchPage` and `crawlSite` (web.ts) obey it: the
 * `re0-knowledge` group over `*`, longest match with Allow winning a tie,
 * `*` and `$`; a missing robots.txt allows everything, an unreachable one
 * nothing for now. A disallowed page is never fetched, and one reached by a
 * redirect is not kept.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchedResource } from '@/lib/infra/connectors/http';
import { ProcessingFailure } from '@/lib/infra/connectors/failure';

/* A small site: each test sets its robots.txt (a body, or a failure) and redirects. */
const site: { robots: string | ProcessingFailure | Error; robotsType: string; redirects: Record<string, string> } = { robots: '', robotsType: 'text/plain', redirects: {} };
const fetched: string[] = [];

vi.mock('@/lib/infra/connectors/http', () => ({
  fetchDocument: async (target: string): Promise<FetchedResource> => {
    fetched.push(target);
    const url = new URL(target);
    if (url.pathname === '/robots.txt') {
      if (typeof site.robots !== 'string') throw site.robots;
      return { url: target, status: 200, headers: new Headers(), contentType: site.robotsType, body: site.robots };
    }
    if (url.pathname.endsWith('.xml')) throw new ProcessingFailure('source_missing', 'no sitemap');
    const landed = site.redirects[url.pathname] ? new URL(site.redirects[url.pathname]!, url).toString() : target;
    const path = new URL(landed).pathname;
    const links = path === '/docs/' ? ['/docs/a', '/docs/private/b', '/docs/c?print=1', '/docs/moved'].map((href) => `<a href="${href}">${href}</a>`).join('') : '';
    return { url: landed, status: 200, headers: new Headers(), contentType: 'text/html', body: `<html><head><title>${path}</title></head><body><p>Text on ${path}.</p>${links}</body></html>` };
  },
}));

const { parseRobots, robotsAllow, fetchRobots, OPEN } = await import('@/lib/infra/connectors/robots');
const { crawlSite, fetchPage } = await import('@/lib/infra/connectors/web');

const allows = (body: string, path: string) => robotsAllow({ ...parseRobots(body), unreachable: false }, new URL(path, 'https://docs.example.com'));

beforeEach(() => {
  site.robots = '';
  site.robotsType = 'text/plain';
  site.redirects = {};
  fetched.length = 0;
});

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

  it('compare paths percent-encoded', () => {
    expect(allows('User-agent: *\nDisallow: /a b/', '/a%20b/c')).toBe(false);
  });

  it('keep the Sitemap lines, whatever group they sit in', () => {
    expect(parseRobots('User-agent: *\nDisallow: /x\nSitemap: https://docs.example.com/s.xml').sitemaps).toEqual(['https://docs.example.com/s.xml']);
  });

  it('always allow robots.txt itself', () => {
    expect(allows('User-agent: *\nDisallow: /', '/robots.txt')).toBe(true);
  });
});

describe('fetching robots.txt', () => {
  it('allows everything when there is none, it is refused, or a bot check stands in its place', async () => {
    for (const code of ['source_missing', 'source_forbidden', 'rate_limited', 'source_too_large', 'bot_challenge'] as const) {
      site.robots = new ProcessingFailure(code, 'no');
      expect(await fetchRobots('https://docs.example.com'), code).toEqual(OPEN);
    }
  });

  it('reads a plain-text one, and allows everything when the site answers with its HTML app', async () => {
    site.robots = 'User-agent: *\nDisallow: /';
    expect(await fetchRobots('https://docs.example.com')).toMatchObject({ unreachable: false, rules: [{ allow: false, pattern: '/' }] });
    site.robots = '<html><body>User-agent: *<br>Disallow: /</body></html>';
    site.robotsType = 'text/html';
    expect(await fetchRobots('https://docs.example.com')).toEqual(OPEN);
  });

  it('allows nothing for now when the server errs or does not answer', async () => {
    site.robots = new ProcessingFailure('source_unreachable', 'docs.example.com answered 503');
    expect((await fetchRobots('https://docs.example.com')).unreachable).toBe(true);
    site.robots = new Error('socket hang up');
    expect((await fetchRobots('https://docs.example.com')).unreachable).toBe(true);
  });
});

describe('a single page fetch', () => {
  it('is refused without fetching the page when robots.txt disallows it', async () => {
    site.robots = 'User-agent: re0-knowledge\nDisallow: /docs/private/';
    await expect(fetchPage('https://docs.example.com/docs/private/b')).rejects.toMatchObject({ code: 'robots_disallowed' });
    expect(fetched).toEqual(['https://docs.example.com/robots.txt']);
    await expect(fetchPage('https://docs.example.com/docs/a')).resolves.toMatchObject({ title: '/docs/a' });
  });

  it('is not kept when a redirect lands on a disallowed page', async () => {
    site.robots = 'User-agent: *\nDisallow: /docs/private/';
    site.redirects = { '/docs/moved': '/docs/private/here' };
    await expect(fetchPage('https://docs.example.com/docs/moved')).rejects.toMatchObject({ code: 'robots_disallowed' });
  });

  it('waits while robots.txt is unreachable', async () => {
    site.robots = new ProcessingFailure('source_unreachable', '503');
    await expect(fetchPage('https://docs.example.com/docs/a')).rejects.toMatchObject({ code: 'source_unreachable' });
    expect(fetched).toEqual(['https://docs.example.com/robots.txt']);
  });

  it('goes ahead when there is no robots.txt', async () => {
    site.robots = new ProcessingFailure('source_missing', '404');
    await expect(fetchPage('https://docs.example.com/docs/a')).resolves.toMatchObject({ title: '/docs/a' });
  });
});

describe('a site crawl', () => {
  it('never fetches the pages robots.txt disallows, nor keeps one a redirect lands on', async () => {
    site.robots = 'User-agent: *\nDisallow: /docs/private/\nDisallow: /*?print=\nSitemap: https://docs.example.com/sitemap.xml';
    site.redirects = { '/docs/moved': '/docs/private/here' };
    const { pages } = await crawlSite(new URL('https://docs.example.com/docs/'));
    expect(pages.map((page) => new URL(page.url).pathname).sort()).toEqual(['/docs/', '/docs/a']);
    expect(fetched.some((url) => url.includes('/docs/private/b') || url.includes('print='))).toBe(false);
    /* robots.txt is read once, and its Sitemap line is the one walked. */
    expect(fetched.filter((url) => url.endsWith('/robots.txt'))).toHaveLength(1);
    expect(fetched).toContain('https://docs.example.com/sitemap.xml');
  });

  it('fails when robots.txt disallows the entry', async () => {
    site.robots = 'User-agent: re0-knowledge\nDisallow: /docs/';
    await expect(crawlSite(new URL('https://docs.example.com/docs/'))).rejects.toMatchObject({ code: 'robots_disallowed' });
    expect(fetched).toEqual(['https://docs.example.com/robots.txt']);
  });
});
