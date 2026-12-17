/**
 * The Redeem tab's History (兑换记录): where a redeemed Plan stands, and the
 * card as its owner sees it -- the empty state, codes by their last four
 * only, what each code gave, a Plan's months credited and next credit, and
 * pages.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import { fill, formatDate } from '@/i18n/format';
import { redeemedPlanProgress } from '@/lib/domain/redeem';
import type { RedemptionHistory, RedemptionHistoryRow } from '@/lib/services/redeem';

vi.mock('next/navigation', () => ({ usePathname: () => '/settings', useRouter: () => ({ refresh: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams('tab=redeem') }));

const { RedeemHistory } = await import('@/components/billing/redeem-history');
const { afterRedeemed } = await import('@/components/billing/redeem-card');

const start = new Date('2027-01-10T08:00:00Z');
const end = new Date('2027-07-10T08:00:00Z');
const plan = { startsAt: start, endsAt: end, months: 6 };

describe('a redeemed Plan’s progress', () => {
  it('waits for its start when queued behind another Plan', () => {
    expect(redeemedPlanProgress(plan, 0, new Date('2027-01-01T00:00:00Z'))).toEqual({ state: 'queued', credited: 0, months: 6, startsAt: start });
  });

  it('names the next month’s start while under way', () => {
    expect(redeemedPlanProgress(plan, 2, new Date('2027-02-20T00:00:00Z'))).toEqual({ state: 'running', credited: 2, months: 6, nextAt: new Date('2027-03-10T08:00:00Z'), endsAt: end });
    /* The first instant of a month: that month is under way, the next is a month on. */
    expect(redeemedPlanProgress(plan, 1, start)).toMatchObject({ state: 'running', nextAt: new Date('2027-02-10T08:00:00Z') });
  });

  it('has no next credit in its last month', () => {
    expect(redeemedPlanProgress(plan, 6, new Date('2027-06-20T00:00:00Z'))).toEqual({ state: 'running', credited: 6, months: 6, nextAt: null, endsAt: end });
  });

  it('is finished from its end on, whatever was credited', () => {
    expect(redeemedPlanProgress(plan, 6, end)).toEqual({ state: 'finished', credited: 6, months: 6, endsAt: end });
    expect(redeemedPlanProgress(plan, 5, new Date('2028-01-01T00:00:00Z'))).toMatchObject({ state: 'finished', credited: 5 });
  });

});

const now = Date.parse('2027-02-20T00:00:00Z');
const pack = (o: Partial<RedemptionHistoryRow> = {}): RedemptionHistoryRow => ({
  id: 'r-pack',
  createdAt: '2027-02-18T03:00:00.000Z',
  last4: '7KQ2',
  kind: 'pack',
  packQuantity: 3,
  credits: 300_000,
  plan: null,
  creditsAdded: 300_000,
  ...o,
});
const planRow = (o: Partial<RedemptionHistoryRow> = {}): RedemptionHistoryRow => ({
  id: 'r-plan',
  createdAt: '2027-01-10T08:00:00.000Z',
  last4: 'ZZ9P',
  kind: 'plan',
  packQuantity: null,
  credits: 50_000,
  plan: { months: 6, startsAt: start.toISOString(), endsAt: end.toISOString(), credited: 2 },
  creditsAdded: 100_000,
  ...o,
});
const history = (items: RedemptionHistoryRow[], o: Partial<RedemptionHistory> = {}): RedemptionHistory => ({ items, total: items.length, page: 1, size: 20, ...o });

function render(locale: 'zh' | 'en', value: RedemptionHistory) {
  return renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: createElement(RedeemHistory, { history: value, now }) }));
}

describe('the History card', () => {
  it('says there is nothing yet, with no table, when nothing was redeemed', () => {
    for (const locale of ['zh', 'en'] as const) {
      const h = messages(locale).billing.redeem.history;
      const html = render(locale, history([]));
      expect(html).toContain(h.title);
      expect(html).toContain(h.empty);
      expect(html).toContain(h.emptyBody);
      expect(html).not.toContain('role="table"');
    }
  });

  it('shows each code by its last four only, what it gave and what it added, in the order given', () => {
    const h = messages('en').billing.redeem.history;
    const html = render('en', history([pack(), planRow()]));
    expect(html).toContain('stack-phone');
    expect(html).toContain('····7KQ2');
    expect(html).toContain('····ZZ9P');
    expect(html.indexOf('····7KQ2')).toBeLessThan(html.indexOf('····ZZ9P'));
    expect(html).toContain('3 Packs');
    expect(html).toContain('Plan · 6 months');
    expect(html).toContain('50,000 credits a month');
    expect(html).toContain('+300,000');
    expect(html).toContain('+100,000');
    expect(html).toContain(h.state.credited);
    /* Phones read each cell under its column's name. */
    expect(html).toContain(`data-l="${h.credits}"`);
    expect(html).toContain('2027-02-18');
  });

  it('counts one Pack and one month in the singular', () => {
    const html = render('en', history([pack({ packQuantity: 1 }), planRow({ plan: { months: 1, startsAt: start.toISOString(), endsAt: '2027-02-10T08:00:00.000Z', credited: 1 } })]));
    expect(html).toContain('>1 Pack<');
    expect(html).toContain('>Plan · 1 month<');
  });

  it('gives a Plan’s months credited and its next credit, or its start when queued', () => {
    for (const locale of ['zh', 'en'] as const) {
      const h = messages(locale).billing.redeem.history;
      const running = render(locale, history([planRow()]));
      expect(running).toContain(h.state.running);
      expect(running).toContain(fill(h.progress, { credited: '2', months: '6' }));
      expect(running).toContain(fill(h.next, { date: formatDate('2027-03-10T08:00:00Z', locale) }));

      const queued = render(locale, history([planRow({ plan: { months: 3, startsAt: '2027-03-01T00:00:00.000Z', endsAt: '2027-06-01T00:00:00.000Z', credited: 0 }, creditsAdded: 0 })]));
      expect(queued).toContain(h.state.queued);
      expect(queued).toContain(fill(h.starts, { date: formatDate('2027-03-01T00:00:00Z', locale) }));

      const done = render(locale, history([planRow({ plan: { months: 1, startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2027-01-01T00:00:00.000Z', credited: 1 } })]));
      expect(done).toContain(h.state.finished);
      expect(done).toContain(fill(h.progressOne, { credited: '1' }));
    }
  });

  it('pages by link when there is more than a page', () => {
    const html = render('en', history([pack()], { total: 45, page: 2, size: 20 }));
    expect(html).toContain('href="/settings?tab=redeem&amp;page=3#redeem-history"');
    expect(html).toContain('href="/settings?tab=redeem#redeem-history"');
  });
});

describe('after a redemption', () => {
  const run = (href: string) => {
    const calls: string[] = [];
    afterRedeemed(href, (url) => calls.push(`replace ${url.pathname}${url.search}${url.hash}`), () => calls.push('refresh'));
    return calls;
  };

  it('takes the spent code and History’s page out of the address, then refreshes', () => {
    expect(run('http://localhost/settings?tab=redeem&code=ABCD-EFGH-JKMN&page=3#redeem-history')).toEqual(['replace /settings?tab=redeem#redeem-history', 'refresh']);
    expect(run('http://localhost/settings?tab=redeem&page=2')).toEqual(['replace /settings?tab=redeem', 'refresh']);
    expect(run('http://localhost/settings?code=ABCD&tab=redeem')).toEqual(['replace /settings?tab=redeem', 'refresh']);
  });

  it('only refreshes when the address holds neither', () => {
    expect(run('http://localhost/settings?tab=redeem')).toEqual(['refresh']);
  });
});
