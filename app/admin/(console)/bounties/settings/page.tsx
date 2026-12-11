import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { readBountySettings } from '@/lib/services/admin-bounties';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { ConsolePage } from '@/components/admin/console-topbar';
import { BackLink, PageHead } from '@/components/ui/kit/records';
import { BountySettingsForm } from '@/components/admin/bounty-settings';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleBounties.settings.title };
}

/** `/admin/bounties/settings` (docs/design/bounties.md §9, O1, O9): the site-wide budget cap, the new-bounty defaults and the terms. */
export default async function BountySettingsPage() {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const s = t.consoleBounties.settings;
  const settings = await readBountySettings(administrator);
  return (
    <I18nScope t={t} locale={locale} names={['consoleBounties']}>
      <ConsolePage>
        <BackLink href="/admin/bounties">{t.consoleBounties.title}</BackLink>
        <PageHead title={s.title} lede={s.lede} />
        <BountySettingsForm initial={{ ...settings, termsConfirmedAt: settings.termsConfirmedAt?.toISOString() ?? null }} />
      </ConsolePage>
    </I18nScope>
  );
}
