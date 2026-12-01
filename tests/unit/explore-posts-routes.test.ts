/**
 * The posts feed moved from `/?tab=…` and `/?q=…` to Explore
 * (`/explore?posts=…`). Every address it ever had still opens it, in the
 * same language with its other parameters, and none of them goes round.
 */
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { movedPostsPath, POSTS_TABS, postsHref, postsView } from '@/lib/domain/posts-view';
import { LOCALE_COOKIE } from '@/lib/http/cookies';
import { middleware } from '@/middleware';

const HOST = 'https://re0.test';

/** Follows the redirects from `path` as a browser does, and says where it ends and through what. */
function follow(path: string, headers: Record<string, string> = { 'accept-language': 'en' }) {
  const seen: string[] = [];
  let at = path;
  for (;;) {
    if (seen.includes(at)) throw new Error(`goes round: ${[...seen, at].join(' -> ')}`);
    seen.push(at);
    const response = middleware(new NextRequest(HOST + at, { headers }));
    const to = response.headers.get('location');
    if (!to) return { at, steps: seen.length - 1, served: response.headers.get('x-middleware-rewrite') };
    at = to.replace(HOST, '');
  }
}

describe('the feed’s old addresses', () => {
  it.each([
    ['/zh?tab=for_you', '/zh/explore?posts=for_you'],
    ['/zh?tab=latest', '/zh/explore?posts=latest'],
    ['/en?tab=unanswered', '/en/explore?posts=unanswered'],
    ['/en?tab=channels', '/en/explore?posts=channels'],
    ['/en?tab=channels&q=travel', '/en/explore?posts=channels&q=travel'],
    ['/en?q=tax+refund', '/en/explore?posts=latest&q=tax+refund'],
    ['/zh?q=%E5%B9%B4%E5%81%87', '/zh/explore?posts=latest&q=%E5%B9%B4%E5%81%87'],
    ['/en?tab=unanswered&q=tea', '/en/explore?posts=latest&q=tea'],
    ['/en/explore?tab=posts', '/en/explore?posts=for_you'],
    ['/zh/explore?tab=posts&q=', '/zh/explore?posts=for_you'],
    ['/en/explore?tab=posts&q=tea', '/en/explore?posts=latest&q=tea'],
    ['/en/explore?tab=unanswered', '/en/explore?posts=unanswered'],
  ])('%s opens %s', (from, to) => {
    expect(follow(from)).toEqual({ at: to, steps: 1, served: `${HOST}${to.slice(3)}` });
  });

  it('keep every other parameter, however often it is given', () => {
    expect(follow('/en?tab=latest&compose=public&quote=p1&utm_source=x&utm_source=y').at).toBe('/en/explore?posts=latest&compose=public&quote=p1&utm_source=x&utm_source=y');
    expect(follow('/en?q=tea&compose=private&rees=a%2Cb').at).toBe('/en/explore?posts=latest&q=tea&compose=private&rees=a%2Cb');
  });

  it('search with one, trimmed and cut as the page cuts it; given twice or blank, it is 为你推荐', () => {
    for (const locale of ['zh', 'en']) {
      for (const at of [`/${locale}/explore?tab=posts`, `/${locale}/explore?tab=posts&tab=x`]) {
        for (const blank of ['', '&q=', '&q=+%20', '&q=&q=tea']) expect(follow(at + blank), at + blank).toMatchObject({ at: `/${locale}/explore?posts=for_you`, steps: 1 });
      }
      expect(follow(`/${locale}/explore?tab=posts&q=a&q=b`).at).toBe(`/${locale}/explore?posts=for_you`);
      expect(follow(`/${locale}/explore?utm_source=x&tab=posts&q=+tea+&compose=public&rees=a,b&ref=y`).at).toBe(`/${locale}/explore?posts=latest&q=tea&utm_source=x&compose=public&rees=a%2Cb&ref=y`);
      expect(follow(`/${locale}/explore?tab=posts&q=${'x'.repeat(300)}`).at).toBe(`/${locale}/explore?posts=latest&q=${'x'.repeat(200)}`);
      expect(follow(`/${locale}/explore?tab=posts&q=${'x'.repeat(199)}${encodeURIComponent('😀')}`).at).toBe(`/${locale}/explore?posts=latest&q=${'x'.repeat(199)}`);
    }
    /* Two different tabs and a search: a Ree search, as it was. */
    expect(follow('/en/explore?tab=posts&tab=x&q=tea')).toMatchObject({ at: '/en/explore?tab=posts&tab=x&q=tea', steps: 0 });
  });

  it('take the reader’s language in the same step when they have none', () => {
    expect(follow('/?tab=latest')).toMatchObject({ at: '/en/explore?posts=latest', steps: 1 });
    expect(follow('/explore?tab=unanswered', { 'accept-language': 'zh-CN' })).toMatchObject({ at: '/zh/explore?posts=unanswered', steps: 1 });
    expect(follow('/explore?tab=posts&q=tea', { 'accept-language': 'en', cookie: `${LOCALE_COOKIE}=zh` })).toMatchObject({ at: '/zh/explore?posts=latest&q=tea', steps: 1 });
    expect(follow('/?q=tea', {})).toMatchObject({ at: '/en/explore?posts=latest&q=tea', steps: 1 });
  });

  it('are moved for now only, and not stored by the browser', () => {
    /* Without a language too, and for a crawler, which gets 308 from the plain address of any other page. */
    for (const path of ['/en?tab=latest', '/zh/explore?tab=posts&q=tea', '/?q=tea', '/explore?tab=unanswered']) {
      for (const method of ['GET', 'HEAD']) {
        for (const headers of [{}, { 'accept-language': 'zh' }, { 'accept-language': 'zh', rsc: '1', 'next-router-prefetch': '1' }] as Record<string, string>[]) {
          const response = middleware(new NextRequest(HOST + path, { method, headers }));
          expect(response.status, `${method} ${path}`).toBe(307);
          expect(response.headers.get('cache-control')).toBe('private, no-store');
        }
      }
    }
    expect(middleware(new NextRequest(`${HOST}/explore?q=tea`)).status).toBe(308);
  });

  it('are only the ones that opened the feed: the rest of 首页 and Explore stay where they are', () => {
    for (const path of ['/en', '/en?compose=private', '/en?tab=elsewhere', '/en?q=+', '/en?tab=latest&tab=x', '/en/explore', '/en/explore?q=tea', '/en/explore?category=design&sort=free&page=2', '/en/explore?tab=elsewhere', '/en/r/x?tab=comments', '/en/pricing?q=x']) {
      expect(follow(path), path).toMatchObject({ at: path, steps: 0 });
    }
  });
});

describe('the new address', () => {
  it('is never redirected, even with what the old ones used', () => {
    for (const tab of POSTS_TABS) {
      for (const extra of ['', '&q=tea', '&tab=posts', '&tab=unanswered', '&tab=unanswered&q=tea', '&tab=latest', '&compose=public']) {
        const path = `/zh${postsHref(tab)}${extra}`;
        expect(follow(path), path).toMatchObject({ at: path, steps: 0 });
      }
    }
    expect(movedPostsPath('/explore', new URLSearchParams('posts=&tab=posts'))).toBeNull();
  });

  it('ends any trip that starts with a redirect live used to make for good', () => {
    /* What a browser or search engine may remember from before: old address, then where it went. */
    for (const [to, end] of [['/?tab=unanswered', '/explore?posts=unanswered'], ['/?q=tea', '/explore?posts=latest&q=tea']] as const) {
      for (const locale of ['zh', 'en'] as const) {
        /* It went to the address without a language, which asks for one again. */
        expect(follow(to, { 'accept-language': locale })).toMatchObject({ at: `/${locale}${end}`, steps: 1 });
        expect(follow(`/${locale}${to.slice(1)}`)).toMatchObject({ at: `/${locale}${end}`, steps: 1 });
      }
    }
    /* `/explore?tab=posts` alone went to `/`, which is 首页 and never moves. */
    expect(follow('/', { 'accept-language': 'zh' })).toMatchObject({ at: '/zh', steps: 1 });
  });

  it('says what it asks for', () => {
    expect(postsView({})).toBeNull();
    expect(postsView({ q: 'tea', tab: 'latest' })).toBeNull();
    expect(postsView({ posts: 'unanswered' })).toEqual({ tab: 'unanswered', q: null });
    expect(postsView({ posts: 'elsewhere' })).toEqual({ tab: 'for_you', q: null });
    expect(postsView({ posts: ['latest', 'x'] })).toEqual({ tab: 'for_you', q: null });
    expect(postsView({ posts: 'unanswered', q: ' tea ' })).toEqual({ tab: 'latest', q: 'tea' });
    expect(postsView({ posts: 'channels', q: 'travel' })).toEqual({ tab: 'channels', q: 'travel' });
    expect(postsView({ posts: 'latest', q: 'x'.repeat(300) })!.q).toHaveLength(200);
  });

  it('is the one its own links use', () => {
    expect(postsHref('latest')).toBe('/explore?posts=latest');
    expect(postsHref('channels', 'a&b')).toBe('/explore?posts=channels&q=a%26b');
    for (const tab of POSTS_TABS) expect(postsView(Object.fromEntries(new URL(HOST + postsHref(tab)).searchParams))).toEqual({ tab, q: null });
  });
});
