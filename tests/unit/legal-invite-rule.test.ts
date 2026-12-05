/**
 * The invitation rule in section 7 of the terms, as the page really fills it
 * in (lib/services/public-copy.ts): the wording saved in
 * tests/fixtures/legal-text.json with the console's numbers, or the saved
 * wording for when none can be withdrawn. Only the settings are made up.
 */
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import { fill } from '@/i18n/format';
import saved from '../fixtures/legal-text.json';

const state = vi.hoisted(() => ({ locale: 'zh' as 'zh' | 'en', rewards: { withdrawableInvites: 0, withdrawableInvitesPerInviter: 0, inviteCredits: 0 } }));
vi.mock('next/navigation', () => ({ usePathname: () => '/legal/terms', useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/i18n/server', async () => {
  const { messages: all } = await import('@/i18n');
  return { serverMessages: async () => ({ t: all(state.locale), locale: state.locale }) };
});
vi.mock('@/lib/services/signup-reward', () => ({ welcomeCredits: async () => ({ credits: 12_345 }) }));
vi.mock('@/lib/services/payout-minimum', () => ({ sitePayoutMinimum: async () => ({ credits: 678_900 }) }));
vi.mock('@/lib/services/kyc-availability', () => ({ kycSubmissionsOpen: async () => true }));
vi.mock('@/lib/services/rate-limit-settings', () => ({ effectiveCeiling: async () => 41 }));
vi.mock('@/lib/services/invites', () => ({ rewardSettings: async () => state.rewards }));

const { default: TermsPage } = await import('@/app/(product)/(site)/legal/terms/page');

for (const locale of ['zh', 'en'] as const) {
  for (const [rule, withdrawableInvites, withdrawableInvitesPerInviter, inviteCredits] of [['withdrawable', 4_321, 17, 5], ['none', 0, 17, 5], ['none', 4_321, 0, 5], ['none', 4_321, 17, 0]] as const) {
    it(`says the saved rule, "${rule}", in ${locale} for ${withdrawableInvites}, ${withdrawableInvitesPerInviter} and ${inviteCredits} credits`, async () => {
      Object.assign(state, { locale, rewards: { withdrawableInvites, withdrawableInvitesPerInviter, inviteCredits } });
      const html = renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: (await TermsPage()) as ReactElement }))
        .replaceAll('&#x27;', "'").replaceAll('&quot;', '"').replaceAll('&amp;', '&');
      const numbers = { withdrawableInvites: '4,321', withdrawableInvitesPerInviter: '17' };
      const words = { withdrawable: fill(saved[locale].inviteRule.withdrawable, numbers), none: saved[locale].inviteRule.none };
      for (const key of ['withdrawable', 'none'] as const) expect(html.split(words[key]).length - 1, key).toBe(key === rule ? 1 : 0);
      for (const number of ['12,345', '678,900']) expect(html).toContain(number);
      expect(html).not.toMatch(/\{\w+\}/);
    });
  }
}
