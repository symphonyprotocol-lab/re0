/**
 * The site's own pages end in one footer, the frame's, with the terms and
 * the privacy policy once each, and nothing of the page after it. The site-wide not-found page is at the app's root, outside the
 * layouts, so it brings the frame itself: signed in or not, whatever the
 * address, the console's included.
 */
import { createElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages, type Locale } from '@/i18n';

const state = vi.hoisted(() => ({ locale: 'zh' as 'zh' | 'en', user: null as { id: string } | null, pathname: '/' }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirected to ${to}`);
  },
  usePathname: () => state.pathname, useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/http/session', () => ({ currentUser: async () => state.user }));
vi.mock('@/i18n/server', async () => {
  const { messages: all } = await import('@/i18n');
  return { serverMessages: async () => ({ t: all(state.locale), locale: state.locale }) };
});
/* The pages' own data, made up. */
vi.mock('@/lib/infra/db', () => ({ db: () => ({}) }));
vi.mock('@/lib/infra/paddle', () => ({ paddleConfig: () => null }));
vi.mock('@/lib/services/signup-reward', () => ({ welcomeCredits: async () => ({ credits: 100_000 }) }));
vi.mock('@/lib/services/billing', () => ({ hasActivePlan: async () => false }));
vi.mock('@/lib/services/ree-favorites', () => ({ favoriteReeIds: async () => [] }));
vi.mock('@/lib/services/explore', () => ({ activeRees: async () => [] }));
vi.mock('@/lib/services/earned', () => ({ earnedBalance: async () => ({ deductible: 0, checkoutHeld: 0, maturing: 0 }), earnedSettings: async () => ({ deductEnabled: true, deductCreditsPerCent: 100, deductMaxPercent: 100, deductMinChargeMinor: 100 }) }));
vi.mock('@/lib/services/public-copy', () => ({ publicCopyValues: async () => ({ identityFaq: '' }) }));
vi.mock('@/lib/services/pricing', async () => {
  const { defaultPrice } = await import('@/lib/domain/pricing');
  return { currentPricing: async () => ({ plan: defaultPrice('plan'), pack: defaultPrice('pack') }), ownsPaddleTransaction: async () => false, pendingCheckoutPricing: async () => null };
});
/* The signed-in frame without its queries: the same SiteFrame, a sample account. */
vi.mock('@/components/shell/workspace-frame', async () => {
  const { SiteFrame } = await import('@/components/shell/site-frame');
  const plan = { active: false, cancelAtPeriodEnd: false, warn: false, used: 0, allowance: 0, remaining: 0, percent: 0 } as never;
  const user = { id: 'u', name: 'Sample', avatar: null, balance: 0, welcome: 0, debt: 0, plan, reeCount: 0, unreadNotices: 0, activities: { visible: false, dot: false } };
  return { WorkspaceFrame: ({ children }: { children: ReactNode }) => createElement(SiteFrame, { user, children }) };
});

const { VisitorShell } = await import('@/components/shell/visitor-shell');
const { WorkspaceFrame } = await import('@/components/shell/workspace-frame');
const { default: NotFound } = await import('@/app/not-found');
const { default: PricingPage } = await import('@/app/(product)/(site)/pricing/page');
const { default: AboutPage } = await import('@/app/(product)/(site)/about/page');
const { default: CheckoutPage } = await import('@/app/(product)/(site)/checkout/page');
const { default: TermsPage } = await import('@/app/(product)/(site)/legal/terms/page');
const { default: PrivacyPage } = await import('@/app/(product)/(site)/legal/privacy/page');

/** Every one of the site's own pages, by its address. */
const PAGES: [string, () => Promise<ReactNode>][] = [
  ['/pricing', PricingPage],
  ['/about', AboutPage],
  ...(['plan', 'pack'] as const).map((kind): [string, () => Promise<ReactNode>] => [`/checkout?kind=${kind}`, () => CheckoutPage({ searchParams: Promise.resolve({ kind }) })]),
  ['/legal/terms', TermsPage],
  ['/legal/privacy', PrivacyPage],
];

const render = (locale: Locale, children: ReactNode) => renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children }));

function expectOneFooter(html: string, locale: Locale) {
  expect(html.match(/<footer\b/g)).toHaveLength(1);
  const end = html.slice(html.indexOf('<footer'));
  for (const path of ['/legal/terms', '/legal/privacy']) expect(end.match(new RegExp(`href="(/${locale})?${path}"`, 'g')), path).toHaveLength(1);
  /* The footer closes the page. */
  expect(html.slice(html.indexOf('</footer>'))).not.toMatch(/<(?:h[1-6]|p|section)\b/);
}

for (const locale of ['zh', 'en'] as const) {
  describe(`the footer in ${locale}`, () => {
    for (const [address, page] of PAGES) {
      it(`is whole and there once on ${address}, signed in or not`, async () => {
        state.locale = locale;
        for (const [user, Frame] of [[null, VisitorShell], [{ id: 'u', name: 'Sample', email: 'sample@example.test', avatarBlob: null }, WorkspaceFrame]] as const) {
          Object.assign(state, { user, pathname: address.split('?')[0] });
          const html = render(locale, createElement(Frame as (props: { children: ReactNode }) => ReactNode, null, await page()));
          expectOneFooter(html, locale);
          expect(html.match(/<h1\b/g)).toHaveLength(1);
        }
      });
    }

    it('is whole and there once on the not-found page, at any address, signed in or not', async () => {
      state.locale = locale;
      for (const user of [null, { id: 'u' }]) {
        for (const pathname of ['/no-such-page', '/no/such/page', `/${locale}/no-such-page`, '/admin/no-such-page']) {
          Object.assign(state, { user, pathname });
          const html = render(locale, (await NotFound()) as ReactElement);
          expectOneFooter(html, locale);
          expect(html.match(/<h1\b/g)).toHaveLength(1);
          expect(html).toContain(messages(locale).common.notFound.title);
        }
      }
    });
  });
}

it('keeps checkout’s note that Paddle is the merchant of record', () => {
  expect(messages('zh').site.checkout.paddleNote).toBe('结账由 Paddle 托管，Paddle 作为经销商处理付款、税费与发票。re0 不接触你的银行卡信息。');
  expect(messages('en').site.checkout.paddleNote).toBe('Checkout is hosted by Paddle, our merchant of record, which handles payment, tax, and invoices. re0 never sees your card details.');
});

it('names the legal tabs shortly in English and reads 关于’s heading as one sentence in either language', async () => {
  state.locale = 'en';
  Object.assign(state, { user: null, pathname: '/legal/terms' });
  const terms = render('en', await TermsPage());
  expect(terms).toMatch(/class="[^"]*ui-tab" href="\/en\/legal\/terms">Terms</);
  expect(terms).toMatch(/class="[^"]*ui-tab" href="\/en\/legal\/privacy">Privacy</);
  expect(terms).toContain('<h1');
  Object.assign(state, { pathname: '/about' });
  const about = render('en', await AboutPage());
  const heading = about.slice(about.indexOf('<h1'), about.indexOf('</h1>'));
  expect(heading.replace(/<[^>]+>/g, '')).toBe(messages('en').publicPages.about.headline.join(' '));
  state.locale = 'zh';
  const zh = render('zh', await AboutPage());
  expect(zh.slice(zh.indexOf('<h1'), zh.indexOf('</h1>')).replace(/<[^>]+>/g, '')).toBe(messages('zh').publicPages.about.headline.join(''));
});
