/**
 * 来源策略 (/legal/source, docs/design/agent-first.md §7.1, U19): the legal
 * pages' third tab, the policy table as the service reads it, its empty
 * state, and the text in both languages. The service is stubbed; what it
 * reads is tests/integration/legal-source.test.ts.
 */
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import * as legalSource from '@/i18n/pages/legal-source';
import type { PublicSourcePolicyRow } from '@/lib/services/source-policy';

const state = vi.hoisted(() => ({ locale: 'zh' as 'zh' | 'en', rows: [] as PublicSourcePolicyRow[] }));

vi.mock('next/navigation', () => ({ usePathname: () => `/${state.locale}/legal/source`, useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/i18n/server', async () => {
  const { messages: all } = await import('@/i18n');
  return { serverMessages: async () => ({ t: all(state.locale), locale: state.locale }) };
});
vi.mock('@/lib/services/source-policy', () => ({ publicSourcePolicy: async () => state.rows }));

const page = await import('@/app/(product)/(site)/legal/source/page');

const html = (tree: ReactNode) => renderToStaticMarkup(createElement(I18nProvider, { locale: state.locale, t: messages(state.locale), children: tree }));
const render = async () => html(await page.default());
const links = (markup: string) => [...markup.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" };
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity]!);

/** Every leaf of a text tree as a path and its type: arrays by index. */
function leaves(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return [`${path}[${value.length}]`, ...value.flatMap((item, index) => leaves(item, `${path}[${index}]`))];
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => leaves(item, path ? `${path}.${key}` : key));
  return [`${path}:${typeof value}`];
}
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

const ROWS: PublicSourcePolicyRow[] = [
  { domain: 'closed.example', rule: 'deny', reason: 'Its terms forbid republishing.' },
  { domain: 'credit.example', rule: 'attribution', reason: 'Allowed with a credit in the intro.' },
  { domain: 'open.example', rule: 'allow', reason: '' },
];

beforeEach(() => {
  state.locale = 'zh';
  state.rows = ROWS;
});

describe('/legal/source', () => {
  it('is the legal pages’ third tab, with the footer’s order of the four', async () => {
    const markup = await render();
    expect(links(markup)).toEqual(expect.arrayContaining(['/zh/legal/terms', '/zh/legal/privacy', '/zh/legal/source', '/zh/legal/bounties']));
    const tabs = markup.match(/<nav class="ui-tabs"[\s\S]*?<\/nav>/)![0];
    expect(links(tabs)).toEqual(['/zh/legal/terms', '/zh/legal/privacy', '/zh/legal/source', '/zh/legal/bounties']);
    expect(tabs.match(/<a\b[^>]*aria-current="page"[^>]*>[^<]*/g)).toEqual([expect.stringMatching(/href="\/zh\/legal\/source">来源策略$/)]);
    expect(markup.match(/<h1\b/g)).toHaveLength(1);
  });

  it('is the real page: the date, no placeholder badge or warning, and the closing line', async () => {
    const t = messages('zh').legalSource;
    const markup = await render();
    expect(markup).toContain('re0 / 来源策略');
    expect(markup).toContain('最近更新：2026 年 12 月 8 日');
    expect(markup).toContain(t.footnote);
    expect(markup).not.toContain('待法务确认');
    expect(markup).not.toContain('ui-note');
    expect(markup).not.toContain('ui-badge');
  });

  it('lists the table as read, in its order: the domain, its rule and its reason', async () => {
    const t = messages('zh').legalSource.table;
    const markup = await render();
    const table = markup.slice(markup.indexOf('id="table"'), markup.indexOf('id="fetching"'));
    const rows = [...table.matchAll(/<div class="ui-srow">([\s\S]*?)<\/div>/g)].map((match) => text(match[1]!).replace(/\s+/g, ' ').trim());
    expect(rows).toEqual([`closed.example ${t.rule.deny} Its terms forbid republishing.`, `credit.example ${t.rule.attribution} Allowed with a credit in the intro.`, `open.example ${t.rule.allow}`]);
    expect(table).toContain('ui-pol is-deny');
    expect(table).toContain('ui-pol is-attr');
    expect(table).toContain('ui-pol is-ok');
    expect(table).not.toContain(t.emptyTitle);
  });

  it('says so when the table is empty, and names no site it does not hold', async () => {
    state.rows = [];
    const t = messages('zh').legalSource.table;
    const markup = await render();
    expect(markup).toContain(t.emptyTitle);
    expect(markup).toContain(t.emptyNote);
    expect(markup).not.toContain('ui-srow');
    expect(markup).not.toContain('mas.gov.sg');
    expect(markup).not.toContain('sso.agc.gov.sg');
  });

  it('says every section in English too', async () => {
    state.locale = 'en';
    const t = messages('en').legalSource;
    const markup = text(await render());
    for (const piece of [t.title, t.updated, t.rules.title, t.rules.deny.body, t.table.title, t.table.rule.deny, t.fetch.title, ...t.fetch.items, t.uploads.body, t.owners.title, t.changes.body, t.footnote]) expect(markup).toContain(piece);
    expect(markup).toContain('re0 / SOURCE POLICY');
    expect(markup).toContain('Last updated: December 8, 2026');
  });

  it('sends site owners to the address the privacy notice already gives', () => {
    for (const locale of ['zh', 'en'] as const) {
      const all = messages(locale);
      const addresses = (words: string) => words.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [];
      expect(addresses(all.legalSource.owners.body)).toEqual(['legal@re0.io']);
      expect(addresses(all.legal.privacy.s8.body)).toContain('legal@re0.io');
      expect(strings(all.legalSource).flatMap(addresses)).toEqual(['legal@re0.io']);
    }
  });
});

describe('the source policy’s text', () => {
  it('has every key in both languages, with the same lists, and nothing empty', () => {
    expect(leaves(legalSource.en)).toEqual(leaves(legalSource.zh));
    for (const words of [...strings(legalSource.zh), ...strings(legalSource.en)]) expect(words.trim()).not.toBe('');
    for (const locale of ['zh', 'en'] as const) {
      const all = messages(locale);
      expect(all.legalSource).toEqual(locale === 'zh' ? legalSource.zh : legalSource.en);
      expect(Object.keys(all.publicPages.legalTabs)).toEqual(['terms', 'privacy', 'source', 'bounty']);
      expect(Object.keys(all.publicPages.legalEyebrow)).toEqual(['terms', 'privacy', 'source', 'bounty']);
      expect(all.ui.footer.source).toBeTruthy();
      expect(Object.keys(all.legalSource.table.rule).sort()).toEqual(['allow', 'attribution', 'deny']);
    }
  });
});
