/**
 * The posts feed moved from `/?tab=…` and `/?q=…` to Explore
 * (`/explore?posts=…`). Every address it ever had still opens it, in the
 * same language with its other parameters, and none of them goes round.
 */
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { movedPostsPath, POSTS_TABS, postsHref, postsView } from '@/lib/domain/posts-view';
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

  it('take the reader’s language first when they have none', () => {
    expect(follow('/?tab=latest')).toMatchObject({ at: '/en/explore?posts=latest', steps: 2 });
    expect(follow('/explore?tab=unanswered', { 'accept-language': 'zh-CN' })).toMatchObject({ at: '/zh/explore?posts=unanswered', steps: 2 });
    expect(follow('/?q=tea', {})).toMatchObject({ at: '/en/explore?posts=latest&q=tea', steps: 2 });
  });

  it('are not stored by the browser', () => {
    const response = middleware(new NextRequest(`${HOST}/en?tab=latest`));
    expect(response.status).toBe(308);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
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
    for (const [from, to] of [['/explore?tab=unanswered', '/?tab=unanswered'], ['/explore?tab=posts&q=tea', '/?q=tea'], ['/explore?tab=posts', '/']] as const) {
      const end = follow(`/en${to === '/' ? '' : to.slice(1)}`);
      expect(end.at).not.toContain(`${from}`);
      expect(end.at).not.toContain('tab=');
    }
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
