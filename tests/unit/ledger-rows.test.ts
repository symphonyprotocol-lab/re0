/** 收支明细's rows (components/billing/entries.tsx), as v47 draws them: the Ree in the title, the kinds of credit as badges. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import type { EntryRow } from '@/lib/services/billing';

vi.mock('next/navigation', () => ({ usePathname: () => '/settings', useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { Entries } = await import('@/components/billing/entries');
const t = messages('zh');

const row = (over: Partial<EntryRow>): EntryRow => ({ id: 'e1', reason: 'query_base', delta: 20, note: null, reeId: null, refId: null, sources: [], createdAt: '2026-11-28T04:00:00.000Z', reeName: null, ...over });

function render(items: EntryRow[]) {
  const children = createElement(Entries, { items, total: items.length, page: 1, size: 20, activity: 'all', filter: { period: 'all', date: '2026-11-30', q: '' }, summary: { spend: 20, income: 10, purchases: 0 } });
  return renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t, children }));
}

describe('the ledger rows', () => {
  it('names the Ree after what the row was, once, and keeps a post answer marked as one', () => {
    const html = render([
      row({ id: 'a', reeId: 'r1', reeName: '新加坡雇佣法问答', note: 'post answer · charged 20 of 40', sources: [{ source: 'plan', amount: 20 }] }),
      row({ id: 'b', reason: 'query_fee_earned', delta: 10, reeId: 'r2', reeName: '新加坡个人所得税', note: '新加坡个人所得税', sources: [{ source: 'earned', amount: 10 }] }),
      row({ id: 'c', reason: 'purchase', delta: 100000, sources: [{ source: 'pack', amount: 100000 }] }),
    ]);
    expect(html).toContain(`<b>${t.billing.reasons.query_base} · 新加坡雇佣法问答</b>`);
    expect(html).toContain(`<small>${t.billing.notes.postAnswer}</small>`);
    expect(html).toContain(`<b>${t.billing.reasons.query_fee_earned} · 新加坡个人所得税</b>`);
    expect(html.match(/新加坡个人所得税/g)).toHaveLength(1);
    expect(html).toContain(`<b>${t.billing.reasons.purchase}</b>`);
  });

  it('shows each kind of credit as a badge, and how much of each only in the tooltip', () => {
    const html = render([row({ delta: -40, reason: 'query_hold', sources: [{ source: 'plan', amount: 30 }, { source: 'welcome', amount: 10 }] })]);
    expect(html).toContain('title="Plan 30 · 赠送 10"');
    expect([...html.matchAll(/<span class="ui-badge is-mute">([^<]*)<\/span>/g)].map((match) => match[1])).toEqual(['Plan', '赠送']);
    expect(html).toContain('−40');
  });
});
