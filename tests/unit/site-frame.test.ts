/**
 * The site's frame (docs/design/redesign-build.md): every place the old
 * sidebar, bottom bar and sign-up bar led to is still one click or one menu
 * away, signed in or not; the language has one place, the header; and the
 * private pages an old `Topbar` or `FeedColumns` draws add no header of
 * their own.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';

let pathname = '/settings';
let search = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, back: () => undefined, refresh: () => undefined, prefetch: () => undefined }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
}));

const { SiteFrame, currentPlace } = await import('@/components/shell/site-frame');
const { VisitorShell } = await import('@/components/shell/visitor-shell');
const { Topbar } = await import('@/components/shell/topbar');
const { FeedColumns } = await import('@/components/shell/feed-columns');

const plan = { active: false, cancelAtPeriodEnd: false, warn: false, used: 0, allowance: 0, remaining: 0, percent: 0 };
const user = { id: 'user-1', name: 'Sample user', avatar: null, balance: 1_250, welcome: 0, debt: 0, plan: plan as never, reeCount: 3, unreadNotices: 0, activities: { visible: true, dot: false } };
type Frame = Parameters<typeof SiteFrame>[0];
const render = (locale: 'zh' | 'en', children: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children }));
const signedIn = (locale: 'zh' | 'en', over: Partial<NonNullable<Frame['user']>> = {}, children: Frame['children'] = null) => render(locale, createElement(SiteFrame, { user: { ...user, ...over }, children }));
const links = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]!);
const languages = (html: string) => html.match(/class="site-language"/g) ?? [];

afterEach(() => {
  pathname = '/settings';
  search = '';
});

describe('signed in', () => {
  it('leads to every place the sidebar did, 悬赏’s coming-soon page, the balance and signing out', () => {
    const html = signedIn('zh');
    expect(links(html)).toEqual(
      expect.arrayContaining(['/zh', '/zh/explore', '/zh/bounties', '/rees', '/notifications', '/me/posts?tab=all', '/saved', '/activities', '/settings?tab=account', '/settings?tab=balance', '/zh/legal/privacy', '/zh/legal/terms']),
    );
    /* As in the mock-up, the signed-in frame's small print is 隐私 · 条款 only. */
    expect(html).not.toContain('href="/zh/about"');
    expect(html).not.toContain('href="/zh/pricing"');
    expect(html).toMatch(/<form (?=[^>]*action="\/api\/auth\/logout")(?=[^>]*method="post")/);
    expect(html).not.toContain('/videos');
    /* The mock-up's header has no "+": posting starts from the box or Explore's 帖子. */
    expect(html).not.toContain('compose=public');
    /* Nothing that is not built yet. */
    expect(html).not.toContain('待你确认');
  });

  it('says the unread notices, and the balance with what is owed and left of the Plan, in words', () => {
    expect(signedIn('zh', { unreadNotices: 120 })).toMatch(/aria-label="通知，120 条未读"[\s\S]*?>99\+</);
    const html = signedIn('en', { welcome: 1_000, debt: 40, plan: { ...plan, active: true, warn: true, used: 950, allowance: 1_000, remaining: 50, percent: 95 } as never });
    expect(html).toMatch(/aria-label="[^"]*1,250 credits available, incl\. 1,000 bonus; Plan used 950 of 1,000 this cycle, 50 left[^"]*40 credits owed[^"]*"[^>]*site-balance is-low/);
    expect(html).toContain('width:95%');
  });

  it('has the post window; a visitor does not', () => {
    expect(signedIn('en')).toContain('<dialog');
    expect(render('en', createElement(VisitorShell, { children: null }))).not.toContain('<dialog');
  });
});

describe('a visitor', () => {
  it('leads to Rees, 悬赏, 价格, 关于 and signing in, which comes back to this page', () => {
    pathname = '/en/r/some-ree';
    const html = render('en', createElement(VisitorShell, { children: null }));
    expect(links(html)).toEqual(expect.arrayContaining(['/en', '/en/explore', '/en/bounties', '/en/pricing', '/en/about', '/en/legal/privacy', '/en/legal/terms', '/login?returnTo=%2Fen%2Fr%2Fsome-ree']));
    expect(html).not.toContain('/api/auth/logout');
    expect(html).not.toContain('href="/rees"');
  });
});

describe('登录 in a visitor’s phone menu', () => {
  it('comes back to this page in its language, query and all, and is a menu item search engines do not follow', () => {
    pathname = '/en/c/travel';
    search = 'sort=new&q=tide tables';
    const html = render('en', createElement(VisitorShell, { children: null }));
    const link = /<a [^>]*site-menu-login[^>]*>/.exec(html)![0];
    expect(link).toContain(`href="/login?returnTo=${encodeURIComponent('/en/c/travel?sort=new&q=tide+tables')}"`);
    expect(link).toContain('rel="nofollow"');
    expect(link).toContain('role="menuitem"');
    expect(html.slice(html.indexOf(link))).toMatch(/^<a [^>]*><svg[\s\S]*?<span>Log in<\/span>/);
    /* The same place as the header's two. */
    expect(links(html).filter((href) => href.startsWith('/login'))).toHaveLength(3);
    expect(new Set(links(html).filter((href) => href.startsWith('/login'))).size).toBe(1);
  });
});

describe('the language', () => {
  it('is once, in the header, around either kind of old page', () => {
    for (const page of [createElement(Topbar, { crumbs: [{ label: 'x' }] }), createElement(FeedColumns, { title: 'x', children: null })]) {
      expect(languages(signedIn('zh', {}, page))).toHaveLength(1);
      expect(languages(render('en', createElement(VisitorShell, { children: page })))).toHaveLength(1);
      expect(render('zh', page)).not.toContain('site-');
    }
    expect(signedIn('en')).toContain('aria-label="Interface language: English"');
  });

  it('leaves the main landmark to the page: an old feed page\'s centre column is its one <main>, the rail beside it', () => {
    const page = createElement(FeedColumns, { title: 'x', rail: createElement('p', null, 'rail'), children: createElement('p', null, 'feed') });
    for (const html of [signedIn('zh', {}, page), render('en', createElement(VisitorShell, { children: page }))]) {
      expect(html.match(/<main\b/g)).toHaveLength(1);
      expect(html).toMatch(/<main class="xcol">[\s\S]*<p>feed<\/p><\/main><aside class="xrail"><p>rail<\/p><\/aside>/);
    }
    expect(signedIn('zh')).not.toMatch(/<main\b/);
  });

  it('on a language URL is a link to the same page in the other one, in the HTML while the menu is closed', () => {
    pathname = '/en/r/some-ree';
    const html = render('en', createElement(VisitorShell, { children: null }));
    expect(html).toMatch(/role="menu"[^>]*hidden/);
    expect(html).toMatch(/<a role="menuitemradio"[^>]*href="\/zh\/r\/some-ree" hrefLang="zh" data-locale-switch=""/);
    expect(html).not.toContain('href="/en/r/some-ree"');
  });
});

describe('the current place', () => {
  it('is marked whatever language the address is in', () => {
    expect(['/en/explore', '/zh/r/x', '/rees/1/settings', '/workspace/answers', '/en/pricing', '/about', '/en', '/settings'].map((path) => currentPlace(path))).toEqual(['rees', null, 'mine', 'mine', 'pricing', 'about', null, null]);
    pathname = '/zh/explore';
    expect(signedIn('zh')).toMatch(/aria-current="page" class="workspace-link site-place" href="\/zh\/explore"/);
  });

  it('is 帖子 on Explore’s 帖子 tab, a post and a channel, and Rees only on Explore’s Rees', () => {
    expect(currentPlace('/en/explore', '?posts=for_you')).toBe('posts');
    expect(currentPlace('/zh/explore', new URLSearchParams('posts=latest&q=tax'))).toBe('posts');
    expect(currentPlace('/explore', '?category=life')).toBe('rees');
    expect(['/en/p/1', '/zh/c/cooking', '/me/posts'].map((path) => currentPlace(path))).toEqual(['posts', 'posts', null]);
    pathname = '/en/explore';
    search = 'posts=unanswered';
    for (const html of [signedIn('en'), render('en', createElement(VisitorShell, { children: null }))]) {
      const start = html.indexOf('site-places');
      const nav = html.slice(start, html.indexOf('</nav>', start));
      expect([...nav.matchAll(/<a[^>]*>([^<]*)</g)].map((m) => m[1]).slice(0, 3)).toEqual(['Rees', 'Posts', 'Bounties']);
      expect(nav).toMatch(/aria-current="page" class="workspace-link site-place" href="\/en\/explore\?posts=for_you">Posts</);
      expect(nav.match(/aria-current/g)).toHaveLength(1);
    }
    search = '';
    pathname = '/zh/explore';
    expect(signedIn('zh')).toMatch(/href="\/zh\/explore\?posts=for_you">帖子</);
  });
});

describe('the footer', () => {
  const footer = (html: string) => html.slice(html.indexOf('<footer'), html.indexOf('</footer>') + 9);

  it('is the mock-up’s small print, 隐私 · 条款 · 来源策略 · 悬赏条款; a visitor’s also has the places their phone header leaves out', () => {
    pathname = '/zh/explore';
    expect(links(footer(signedIn('zh')))).toEqual(['/zh/legal/privacy', '/zh/legal/terms', '/zh/legal/source', '/zh/legal/bounties']);
    const visitor = footer(render('zh', createElement(VisitorShell, { children: null })));
    expect(links(visitor)).toEqual(['/zh/explore', '/zh/explore?posts=for_you', '/zh/bounties', '/zh/pricing', '/zh/about', '/zh/legal/privacy', '/zh/legal/terms', '/zh/legal/source', '/zh/legal/bounties']);
    expect(visitor.match(/class="[^"]*site-foot-phone/g)).toHaveLength(5);
  });

  it('on 首页 leaves the small print to the page, and keeps only a visitor’s phone places', () => {
    pathname = '/zh';
    expect(signedIn('zh')).not.toContain('<footer');
    const visitor = footer(render('zh', createElement(VisitorShell, { children: null })));
    expect(visitor).toContain('site-foot is-phone-only');
    expect(links(visitor)).toEqual(['/zh/explore', '/zh/explore?posts=for_you', '/zh/bounties', '/zh/pricing', '/zh/about']);
  });
});
