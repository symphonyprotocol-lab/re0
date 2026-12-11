import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { listCeilings, listRateLimitExemptions, listRateLimits } from '@/lib/services/rate-limit-settings';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { ConsolePage } from '@/components/admin/console-topbar';
import { RateLimitsBoard } from '@/components/admin/rate-limits-board';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await serverMessages()).t.rateLimits.title };
}

/** `/admin/rate-limits` (the mockup's 请求限额): each limit, the ceilings, and the exempt accounts. */
export default async function RateLimitsPage() {
  await requireAdministrator();
  const [limits, exemptions, ceilings] = await Promise.all([listRateLimits(), listRateLimitExemptions(), listCeilings()]);
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={['rateLimits']}>
      <ConsolePage>
        <RateLimitsBoard initial={{ limits, exemptions, ceilings }} />
      </ConsolePage>
    </I18nScope>
  );
}
