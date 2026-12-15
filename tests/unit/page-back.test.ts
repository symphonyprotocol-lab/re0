/**
 * A detail page's "← 返回" (components/ui/kit/back-link.tsx): back where the
 * reader came from on this site, else to the page's own place, and after
 * asking, the page the post window was opened on (2026-12-15: a new post's
 * page had no way out).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import type { Locale } from '@/i18n/locale';
import type { PostView } from '@/lib/domain/post';
import { canGoBackInSite, isPlaceToReturnTo, isPlainClick, type HistoryLike } from '@/lib/client/history-back';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { PageBack } = await import('@/components/ui/kit/back-link');
const { postBackHref } = await import('@/components/post-page/rules');
const { replacesSendingPage } = await import('@/components/ask/rules');

const ORIGIN = 'https://re0.io';
const tab = (urls: (string | null)[], index = urls.length - 1): HistoryLike => ({ currentEntry: { index }, entries: () => urls.map((url) => ({ url })) });

describe('whether ← goes back in the tab', () => {
  it('goes back to the page before when it is a page of the site', () => {
    expect(canGoBackInSite(tab([`${ORIGIN}/explore?posts=latest`, `${ORIGIN}/en/p/1`]), ORIGIN)).toBe(true);
    expect(canGoBackInSite(tab([`${ORIGIN}/`, `${ORIGIN}/zh/r/tokyo`, `${ORIGIN}/zh/p/1`], 2), ORIGIN)).toBe(true);
    /* Back from a later entry: the one before the current one counts, not the last one. */
    expect(canGoBackInSite(tab([`${ORIGIN}/c/travel`, `${ORIGIN}/p/1`, `${ORIGIN}/r/tokyo`], 1), ORIGIN)).toBe(true);
  });

  it('follows its link for a reader who has no page of the site before this one', () => {
    /* A search result, a shared link, a new tab: the API lists no entry before. */
    expect(canGoBackInSite(tab([`${ORIGIN}/p/1`]), ORIGIN)).toBe(false);
    expect(canGoBackInSite(tab([`${ORIGIN}/p/1`, `${ORIGIN}/r/a`], 0), ORIGIN)).toBe(false);
    /* Another site, or an entry whose address the browser keeps to itself. */
    expect(canGoBackInSite(tab(['https://www.google.com/search?q=re0', `${ORIGIN}/p/1`]), ORIGIN)).toBe(false);
    expect(canGoBackInSite(tab([null, `${ORIGIN}/p/1`]), ORIGIN)).toBe(false);
    /* No Navigation API, or none yet. */
    expect(canGoBackInSite(null, ORIGIN)).toBe(false);
    expect(canGoBackInSite(undefined, ORIGIN)).toBe(false);
    expect(canGoBackInSite({ currentEntry: null, entries: () => [] }, ORIGIN)).toBe(false);
  });

  it('never goes back to sign-in, the API or the post window', () => {
    for (const path of ['/login', '/login?returnTo=%2Fp%2F1', '/zh/login', '/en/login', '/api/posts', '/?compose=public', '/en/explore?compose=private&ask=hi', '/p/2?compose=public&quote=2']) {
      expect(isPlaceToReturnTo(`${ORIGIN}${path}`, ORIGIN), path).toBe(false);
    }
    for (const path of ['/', '/zh', '/explore?q=login', '/loginless', '/r/api-guide', '/c/login', '/me/posts?tab=private', '/bounties/x']) {
      expect(isPlaceToReturnTo(`${ORIGIN}${path}`, ORIGIN), path).toBe(true);
    }
    expect(isPlaceToReturnTo('not a url', ORIGIN)).toBe(false);
    expect(isPlaceToReturnTo('http://re0.io/p/1', ORIGIN)).toBe(false);
  });

  it('leaves a click with a modifier, another button or a handler of its own to the link', () => {
    const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
    expect(isPlainClick(plain)).toBe(true);
    for (const more of [{ button: 1 }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { defaultPrevented: true }]) {
      expect(isPlainClick({ ...plain, ...more }), JSON.stringify(more)).toBe(false);
    }
  });
});

describe('the link itself', () => {
  const render = (locale: Locale, props: { href: string; label: string; history?: boolean }) =>
    renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: createElement(PageBack, props) }));

  it('is a real link, in the page’s language, whose name is the words it shows', () => {
    for (const locale of ['en', 'zh'] as const) {
      const label = messages(locale).common.actions.back;
      const html = render(locale, { href: '/c/travel', label });
      expect(html).toMatch(new RegExp(`^<a [^>]*href="/${locale}/c/travel"`));
      expect(html).toContain('class="workspace-link ui-link ui-page-back"');
      expect(html).not.toContain('aria-label');
      /* The arrow says nothing: the link's name is its label alone. */
      expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
      expect(html.replace(/<[^>]+>/g, '')).toBe(label);
    }
    expect(messages('en').common.actions.back).toBe('Back');
    expect(messages('zh').common.actions.back).toBe('返回');
  });
});

describe('where a post’s ← goes with nothing to go back to', () => {
  const post = (more: Partial<PostView> = {}) => ({ visibility: 'public', author: { kind: 'user', name: 'A', avatar: null, mine: false }, channels: [], deleted: false, ...more }) as PostView;

  it('takes anyone else to the post’s channel, else to Explore’s posts', () => {
    expect(postBackHref(post({ channels: ['travel', 'japan'] }))).toBe('/c/travel');
    expect(postBackHref(post({ channels: ['日本旅行'] }))).toBe(`/c/${encodeURIComponent('日本旅行')}`);
    expect(postBackHref(post())).toBe('/explore?posts=for_you');
    expect(postBackHref(post({ author: { kind: 'visitor' } }))).toBe('/explore?posts=for_you');
    expect(postBackHref(post({ author: { kind: 'hidden', mine: false }, channels: ['travel'] }))).toBe('/c/travel');
  });

  it('takes its author to 我的帖子, on the tab that lists it', () => {
    const mine = { kind: 'user', name: 'A', avatar: null, mine: true } as const;
    expect(postBackHref(post({ author: mine, channels: ['travel'] }))).toBe('/me/posts?tab=public');
    expect(postBackHref(post({ author: { kind: 'hidden', mine: true } }))).toBe('/me/posts?tab=public');
    expect(postBackHref(post({ author: mine, visibility: 'private' }))).toBe('/me/posts?tab=private');
    expect(postBackHref(post({ author: mine, deleted: true }))).toBe('/me/posts?tab=trash');
    expect(postBackHref(post({ author: mine, visibility: 'private', deleted: true }))).toBe('/me/posts?tab=trash');
  });
});

describe('after asking in the post window', () => {
  it('the new post takes the window’s place in history, so Back is the page it was opened on', () => {
    expect(replacesSendingPage('?compose=public')).toBe(true);
    expect(replacesSendingPage('?q=tokyo&compose=private&ask=hi')).toBe(true);
    /* Asked in a page's own box, or sent after the window was closed: that page stays. */
    expect(replacesSendingPage('')).toBe(false);
    expect(replacesSendingPage('?q=tokyo')).toBe(false);
  });
});
