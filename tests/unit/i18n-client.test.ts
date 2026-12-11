import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messages } from '@/i18n';
import { I18nProvider, reloadForOneLanguage, useI18n } from '@/i18n/client';
import { I18nScope, pickMessages } from '@/i18n/scope';

const zh = messages('zh');

/** Renders what `read` takes from the messages, inside the given scopes, outermost first. */
function rendered(scopes: Parameters<typeof pickMessages>[1][], read: (t: ReturnType<typeof useI18n>['t']) => ReactNode): string {
  function Reader() {
    return createElement('p', null, read(useI18n().t));
  }
  let tree: ReactNode = createElement(Reader);
  for (const names of [...scopes].reverse()) tree = createElement(I18nScope, { t: zh, locale: 'zh', names, children: tree });
  return renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t: {}, children: tree }));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('message scopes on the client', () => {
  it('pick whole namespaces and single entries, and say which namespaces came in part', () => {
    const picked = pickMessages(zh, ['ui', 'common.notFound', 'common.failed', 'ui.home']);
    expect(picked.t).toEqual({ ui: zh.ui, common: { notFound: zh.common.notFound, failed: zh.common.failed } });
    expect(picked.partial).toEqual(['common']);
  });

  it('add up entry by entry when nested scopes send parts of one namespace', () => {
    expect(rendered([['common.notFound'], ['common.failed']], (t) => `${t.common.notFound.title} ${t.common.failed.title}`)).toBe(`<p>${zh.common.notFound.title} ${zh.common.failed.title}</p>`);
  });

  it('name what is missing in development and tests', () => {
    expect(() => rendered([['common.notFound']], (t) => t.common.failed.title)).toThrow(`Messages "common.failed" were not sent to this page`);
    expect(() => rendered([['common.notFound']], (t) => t.ui.home)).toThrow(`Messages "ui" were not sent to this page`);
  });

  it('show nothing for what is missing in production, and report it once', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const read = (t: ReturnType<typeof useI18n>['t']) => `[${t.common.notFound.title}|${t.posts.ask}|${String(t.legal)}|${t.share.page.failed.title.length}]`;
    expect(rendered([['common.notFound']], read)).toBe(`<p>[${zh.common.notFound.title}|||0]</p>`);
    expect(rendered([['common.notFound']], read)).toBe(`<p>[${zh.common.notFound.title}|||0]</p>`);
    expect(errors.mock.calls.map(([message]) => String(message).match(/"([^"]+)"/)?.[1])).toEqual(['posts', 'legal', 'share']);
  });

  it('reload a page whose messages came in two languages, at most once in ten seconds for an address', () => {
    const saved = new Map<string, string>();
    const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
    expect(reloadForOneLanguage(storage, '/settings', 1_000)).toBe(true);
    expect(reloadForOneLanguage(storage, '/settings', 9_000)).toBe(false);
    expect(reloadForOneLanguage(storage, '/rees', 9_000)).toBe(true);
    expect(reloadForOneLanguage(storage, '/rees', 20_000)).toBe(true);
    expect(reloadForOneLanguage(null, '/rees', 20_000)).toBe(true);
  });
});
