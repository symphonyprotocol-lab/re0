/**
 * The site's own pages end in one complete footer: the small print, word
 * for word, then the frame's, with the terms and the privacy policy once
 * each. The site-wide not-found page is at the app's root, outside the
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

/** Every page with the small print, by its address. */
const PAGES: [string, () => Promise<ReactNode>][] = [
  ['/pricing', PricingPage],
  ['/about', AboutPage],
  ...(['plan', 'pack'] as const).map((kind): [string, () => Promise<ReactNode>] => [`/checkout?kind=${kind}`, () => CheckoutPage({ searchParams: Promise.resolve({ kind }) })]),
  ['/legal/terms', TermsPage],
  ['/legal/privacy', PrivacyPage],
];

/* Written out, not read from the texts: what the old footer said. */
const SMALL_PRINT = {
  zh: ['© 2026 RE0. 知识，值得被认真对待。', '付款由 Paddle 作为经销商（merchant of record）处理', '管理后台'],
  en: ['© 2026 RE0. Knowledge deserves care.', 'Payments are processed by Paddle, our merchant of record', 'Administration'],
} as const;

const render = (locale: Locale, children: ReactNode) => renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children }));

function expectOneFooter(html: string, locale: Locale) {
  expect(html.match(/<footer\b/g)).toHaveLength(1);
  expect(html.match(/class="pub-print"/g)).toHaveLength(1);
  /* The small print and then the footer: nothing of the page after them. */
  const end = html.slice(html.indexOf('class="pub-print"'));
  const spoken = [...end.slice(0, end.indexOf('</div>')).matchAll(/<(?:span|a)\b[^>]*>([^<]+)/g)].map((match) => match[1]!.trim());
  expect(spoken).toEqual(SMALL_PRINT[locale]);
  for (const path of ['/legal/terms', '/legal/privacy']) expect(end.match(new RegExp(`href="(/${locale})?${path}"`, 'g')), path).toHaveLength(1);
  expect(end.match(/href="(?:\/(?:zh|en))?\/admin\/login"/g)).toHaveLength(1);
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
        for (const pathname of ['/', '/no-such-page', `/${locale}/no-such-page`, '/admin/no-such-page']) {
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
  expect(messages('zh').site.checkout.paddleNote).toBe('结账由 Paddle 托管，Paddle 作为经销商处理付款、税费与发票。RE0 不接触你的银行卡信息。');
  expect(messages('en').site.checkout.paddleNote).toBe('Checkout is hosted by Paddle, our merchant of record, which handles payment, tax, and invoices. RE0 never sees your card details.');
});
