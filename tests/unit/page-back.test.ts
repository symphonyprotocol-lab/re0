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
import { backSteps, followBack, isPlainClick, type HistoryLike } from '@/lib/client/history-back';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { PageBack } = await import('@/components/ui/kit/back-link');
const { postBackHref } = await import('@/components/post-page/rules');
const { replacesSendingPage } = await import('@/components/ask/rules');

const ORIGIN = 'https://re0.io';
const tab = (urls: (string | null)[], index = urls.length - 1): HistoryLike => ({ currentEntry: { index }, entries: () => urls.map((url) => ({ url })) });

const steps = (urls: (string | null)[], index = urls.length - 1) => backSteps(tab(urls, index), urls[index]!, ORIGIN);
const at = (path: string) => `${ORIGIN}${path}`;

describe('how far ← goes back in the tab', () => {
  it('goes back to the page before when it is a page of the site', () => {
    expect(steps([at('/explore?posts=latest'), at('/en/p/1')])).toBe(1);
    expect(steps([at('/'), at('/zh/r/tokyo'), at('/zh/p/1')])).toBe(1);
    /* Back from a later entry: the one before the current one counts, not the last one. */
    expect(backSteps(tab([at('/c/travel'), at('/p/1'), at('/r/tokyo')], 1), at('/p/1'), ORIGIN)).toBe(1);
  });

  it('passes over this page’s own entries: the post window opened and closed on it, the other language, an anchor', () => {
    /* 引用 on a post opens the window (pushed), closing it replaces that entry with the post again. */
    expect(steps([at('/c/travel'), at('/en/p/2'), at('/en/p/2')])).toBe(2);
    /* The language switch loads the same page anew. */
    expect(steps([at('/en/r/tokyo'), at('/en/p/1'), at('/zh/p/1')])).toBe(2);
    expect(steps([at('/en/p/1'), at('/zh/p/1')])).toBe(0);
    expect(steps([at('/explore'), at('/p/1'), at('/p/1#answers'), at('/en/p/1#a-3')])).toBe(3);
    /* Another query is another page. */
    expect(steps([at('/explore?q=a'), at('/explore?q=b')])).toBe(1);
  });

  it('after asking in the window, passes over the window’s address to the page it was opened on', () => {
    /* A send that finished after the window was closed by hand pushes: [X, X?compose, X, post]. */
    expect(steps([at('/r/tokyo'), at('/r/tokyo?compose=public'), at('/r/tokyo'), at('/en/p/9')])).toBe(1);
    expect(steps([at('/r/tokyo'), at('/r/tokyo?compose=private&rees=1'), at('/en/p/9')])).toBe(2);
  });

  it('follows its link for a reader who has no page of the site before this one', () => {
    /* A search result, a shared link, a new tab: the API lists no entry before. */
    expect(steps([at('/p/1')])).toBe(0);
    expect(backSteps(tab([at('/p/1'), at('/r/a')], 0), at('/p/1'), ORIGIN)).toBe(0);
    /* Another site, or an entry whose address the browser keeps to itself. */
    expect(steps(['https://www.google.com/search?q=re0', at('/p/1')])).toBe(0);
    expect(steps(['http://re0.io/p/2', at('/p/1')])).toBe(0);
    expect(steps([null, at('/p/1')])).toBe(0);
    expect(steps(['not a url', at('/p/1')])).toBe(0);
    /* No Navigation API, or none yet. */
    expect(backSteps(null, at('/p/1'), ORIGIN)).toBe(0);
    expect(backSteps(undefined, at('/p/1'), ORIGIN)).toBe(0);
    expect(backSteps({ currentEntry: null, entries: () => [] }, at('/p/1'), ORIGIN)).toBe(0);
  });

  it('never goes back to sign-in or the API, and stops there', () => {
    for (const path of ['/login', '/login?returnTo=%2Fp%2F1', '/zh/login', '/en/login', '/api/posts']) {
      expect(steps([at('/explore'), at(path), at('/p/1')]), path).toBe(0);
    }
    for (const path of ['/', '/zh', '/explore?q=login', '/loginless', '/r/api-guide', '/c/login', '/me/posts?tab=private', '/bounties/x', '/fr/login']) {
      expect(steps([at(path), at('/p/1')]), path).toBe(1);
    }
  });
});

describe('a click on ←', () => {
  const click = (more = {}) => ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, preventDefault: vi.fn(), ...more });
  const run = (event: ReturnType<typeof click>, urls: (string | null)[] | null) => {
    const back = vi.fn();
    const go = vi.fn();
    const href = urls ? urls[urls.length - 1]! : at('/p/1');
    const went = followBack(event, urls ? tab(urls) : null, { href, origin: ORIGIN }, back, go);
    return { went, back, go };
  };

  it('goes back one entry with the router, more with history.go, in place of the link', () => {
    const one = click();
    expect(run(one, [at('/c/travel'), at('/p/1')])).toMatchObject({ went: true });
    expect(one.preventDefault).toHaveBeenCalledTimes(1);
    const { back, go } = run(click(), [at('/c/travel'), at('/p/1')]);
    expect(back).toHaveBeenCalledTimes(1);
    expect(go).not.toHaveBeenCalled();
    const two = run(click(), [at('/c/travel'), at('/en/p/1'), at('/zh/p/1')]);
    expect(two.back).not.toHaveBeenCalled();
    expect(two.go).toHaveBeenCalledWith(-2);
  });

  it('leaves the link alone with nothing to go back to, no Navigation API, or a click that is not plain', () => {
    for (const [event, urls] of [
      [click(), [at('/p/1')]],
      [click(), null],
      [click({ metaKey: true }), [at('/c/travel'), at('/p/1')]],
      [click({ button: 1 }), [at('/c/travel'), at('/p/1')]],
      [click({ defaultPrevented: true }), [at('/c/travel'), at('/p/1')]],
    ] as const) {
      const { went, back, go } = run(event, urls as (string | null)[] | null);
      expect(went).toBe(false);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(back).not.toHaveBeenCalled();
      expect(go).not.toHaveBeenCalled();
    }
  });

  it('knows a plain click', () => {
    expect(isPlainClick(click())).toBe(true);
    for (const more of [{ button: 1 }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { defaultPrevented: true }]) {
      expect(isPlainClick(click(more)), JSON.stringify(more)).toBe(false);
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
  const post = (more: Partial<PostView> = {}) => ({ visibility: 'public', author: { kind: 'user', name: 'A', avatar: null, mine: false }, channels: [], deleted: false, archived: false, ...more }) as PostView;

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
    /* 私密 shows an archived post only under its archived filter. */
    expect(postBackHref(post({ author: mine, visibility: 'private', archived: true }))).toBe('/me/posts?tab=private&archived=1');
    expect(postBackHref(post({ author: mine, visibility: 'private', archived: true, deleted: true }))).toBe('/me/posts?tab=trash');
  });
});

describe('after asking in the post window', () => {
  it('the new post takes the window’s place in history, so Back is the page it was opened on', () => {
    expect(replacesSendingPage('?compose=public')).toBe(true);
    expect(replacesSendingPage('?q=tokyo&compose=private&ask=hi')).toBe(true);
    /* A `compose` that opens no window is the page's own. */
    expect(replacesSendingPage('?compose=1')).toBe(false);
    expect(replacesSendingPage('?compose=')).toBe(false);
    /* Asked in a page's own box, or sent after the window was closed: that page stays. */
    expect(replacesSendingPage('')).toBe(false);
    expect(replacesSendingPage('?q=tokyo')).toBe(false);
  });
});
