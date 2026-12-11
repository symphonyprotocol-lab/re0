import type { Metadata } from 'next';
import { welcomeCredits } from '@/lib/services/signup-reward';
import { requireAdministrator } from '@/lib/http/admin';
import { currentPricing, paymentsConfigured } from '@/lib/services/pricing';
import { infraCostRates } from '@/lib/services/infra-pricing';
import { earnedSettings } from '@/lib/services/earned';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { ConsolePage } from '@/components/admin/console-topbar';
import { PricingBoard } from '@/components/admin/pricing-board';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.pricingAdmin.title, description: t.pricingAdmin.description };
}

/** `/admin/pricing` (the mockup's 价格与促销): Plan, Pack, welcome credits, Earned and the infrastructure rates. */
export default async function PricingPage() {
  await requireAdministrator();
  const [prices, welcome, infraCosts, earned] = await Promise.all([currentPricing(), welcomeCredits(), infraCostRates(), earnedSettings()]);
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={['pricingAdmin']}>
      <ConsolePage>
        <PricingBoard welcome={welcome} infraCosts={infraCosts} earned={earned} initial={prices} configured={paymentsConfigured()} />
      </ConsolePage>
    </I18nScope>
  );
}
