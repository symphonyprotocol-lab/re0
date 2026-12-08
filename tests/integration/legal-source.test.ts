/**
 * 来源策略 (/legal/source, U19) reads the policy table as it is: the rows
 * the migrations seed, a row added since, in 禁止 → 需要署名 → 可以用 order,
 * and the empty state once the table holds nothing. Integration files run
 * one at a time (vitest.config.ts), so emptying the table for one test and
 * putting every row back afterwards touches no other file.
 */
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { inArray } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const state = vi.hoisted(() => ({ locale: 'zh' as 'zh' | 'en' }));
vi.mock('next/navigation', () => ({ usePathname: () => `/${state.locale}/legal/source`, useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/i18n/server', async () => {
  const { messages: all } = await import('@/i18n');
  return { serverMessages: async () => ({ t: all(state.locale), locale: state.locale }) };
});

const { db, schema } = await import('@/lib/infra/db');
const { publicSourcePolicy } = await import('@/lib/services/source-policy');
const page = await import('@/app/(product)/(site)/legal/source/page');
const { messages } = await import('@/i18n');
const { I18nProvider } = await import('@/i18n/client');
const { fill } = await import('@/i18n/format');

const html = (tree: ReactNode) => renderToStaticMarkup(createElement(I18nProvider, { locale: state.locale, t: messages(state.locale), children: tree }));
const render = async () => html(await page.default());
const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" };
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity]!).replace(/\s+/g, ' ').trim();
/** The table section's rows, as read on the page. */
const tableRows = (markup: string) => {
  const table = markup.slice(markup.indexOf('id="table"'), markup.indexOf('id="fetching"'));
  return [...table.matchAll(/<tr class="ui-srow" role="row">([\s\S]*?)<\/tr>/g)].map((match) => text(match[1]!.replace(/<\/td>/g, ' </td>')));
};

const added: string[] = [];

afterAll(async () => {
  if (added.length) await db().delete(schema.sourcePolicy).where(inArray(schema.sourcePolicy.domain, added));
});

describeWithDb('/legal/source reads the source policy table', () => {
  it('lists the seeded rows and one added since, 禁止 first, with each reason', async () => {
    const name = uniqueName('src').toLowerCase();
    const denied = `${name}-a.example`;
    const allowed = `${name}-b.example`;
    added.push(denied, allowed);
    await db().insert(schema.sourcePolicy).values([
      { domain: denied, rule: 'deny', reason: 'Its terms forbid copying.' },
      { domain: allowed, rule: 'allow' },
    ]);

    const rows = await publicSourcePolicy();
    const all = await db().select({ domain: schema.sourcePolicy.domain }).from(schema.sourcePolicy);
    expect(rows.map((row) => row.domain).sort()).toEqual(all.map((row) => row.domain).sort());
    const rank = { deny: 0, attribution: 1, allow: 2 } as const;
    expect(rows.map((row) => rank[row.rule])).toEqual([...rows.map((row) => rank[row.rule])].sort());
    expect(rows.find((row) => row.domain === allowed)).toEqual({ domain: allowed, rule: 'allow', creditNames: [], reason: '' });

    const t = messages('zh').legalSource.table;
    const shown = tableRows(await render());
    expect(shown).toHaveLength(rows.length);
    expect(shown).toContain(`${denied} ${t.rule.deny} ${t.englishReason}Its terms forbid copying.`);
    expect(shown).toContain(`${allowed} ${t.rule.allow}`);
    /* The two the migrations seed are rows like any other, in Chinese from i18n, and the credit names come from the row. */
    expect(shown).toContain(`mas.gov.sg ${t.rule.deny} ${t.reasons['mas.gov.sg']}`);
    expect(shown).toContain(`sso.agc.gov.sg ${t.rule.attribution} ${t.reasons['sso.agc.gov.sg']} ${fill(t.credit, { names: ['Singapore Statutes Online', 'sso.agc.gov.sg'].join(t.nameJoin) })}`);
    /* Every Chinese reason i18n keeps is for a row the migrations seed. */
    for (const domain of Object.keys(t.reasons)) expect(rows.map((row) => row.domain)).toContain(domain);
    expect(shown.findIndex((row) => row.startsWith(denied))).toBeLessThan(shown.findIndex((row) => row.startsWith('sso.agc.gov.sg ')));

    state.locale = 'en';
    const english = tableRows(await render());
    state.locale = 'zh';
    expect(english).toContain(`${denied} Not allowed Its terms forbid copying.`);
    expect(english).toContain('mas.gov.sg Not allowed mas.gov.sg’s terms forbid republishing its content.');
  });

  it('shows the empty state when the table holds nothing, and every row again once they are back', async () => {
    const saved = await db().select().from(schema.sourcePolicy);
    expect(saved.length).toBeGreaterThan(0);
    const t = messages('zh').legalSource.table;
    try {
      await db().delete(schema.sourcePolicy);
      expect(await publicSourcePolicy()).toEqual([]);
      const markup = await render();
      expect(tableRows(markup)).toEqual([]);
      expect(markup).toContain(t.emptyTitle);
      expect(markup).toContain(t.emptyNote);
      expect(markup).not.toContain('mas.gov.sg');
    } finally {
      await db().insert(schema.sourcePolicy).values(saved).onConflictDoNothing();
    }
    const markup = await render();
    expect(tableRows(markup)).toHaveLength(saved.length);
    expect(markup).not.toContain(t.emptyTitle);
  });
});
