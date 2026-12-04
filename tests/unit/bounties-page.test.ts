/**
 * `/bounties` before bounties are built: the header's 悬赏 and 首页's bounty
 * card lead here. It says they are coming and how they will work, and lists
 * nothing, counts nothing and offers nothing to enter.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';

const state = vi.hoisted(() => ({ user: null as { id: string } | null, locale: 'zh' as 'zh' | 'en' }));

vi.mock('next/navigation', () => ({ usePathname: () => `/${state.locale}/bounties`, useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/http/session', () => ({ currentUser: async () => state.user }));
vi.mock('@/i18n/server', async () => {
  const { messages: all } = await import('@/i18n');
  return { serverMessages: async () => ({ t: all(state.locale), locale: state.locale }) };
});

const page = await import('@/app/(product)/(site)/bounties/page');

async function render(): Promise<string> {
  const tree = await page.default();
  return renderToStaticMarkup(createElement(I18nProvider, { locale: state.locale, t: messages(state.locale), children: tree }));
}

beforeEach(() => {
  state.user = null;
  state.locale = 'zh';
});

describe('悬赏 (coming soon)', () => {
  it('says bounties are coming, with one h1, how they will work and the rules as designed', async () => {
    const t = messages('zh').bounties;
    const html = await render();
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain(t.soon);
    expect(html).toContain(t.notice.title);
    for (const step of t.how.steps) for (const words of step) expect(html).toContain(words);
    for (const rule of t.rules.items) expect(html).toContain(rule);
    expect(html).toContain(t.rules.note);
  });

  it('lists no bounty and offers nothing to enter: only building a Ree and Explore', async () => {
    const html = await render();
    expect(html).not.toMatch(/<form\b|<input\b|<button\b/);
    expect([...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1])).toEqual(['/login?returnTo=%2Frees%2Fnew', '/zh/explore']);
    state.user = { id: 'u1' };
    expect(await render()).toContain('href="/rees/new"');
  });

  it('has its own canonical URL and hreflang in both languages', async () => {
    const meta = await page.generateMetadata();
    expect(meta.alternates?.canonical).toMatch(/\/zh\/bounties$/);
    expect(Object.keys(meta.alternates?.languages ?? {})).toEqual(['zh', 'en', 'x-default']);
    state.locale = 'en';
    expect(await render()).toContain(messages('en').bounties.notice.title);
  });
});
