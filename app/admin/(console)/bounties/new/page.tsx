import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { newBountyFields, readBountySettings } from '@/lib/services/admin-bounties';
import { reviewCounts } from '@/lib/services/bounty-review';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { ConsolePage } from '@/components/admin/console-topbar';
import { BountyTabs } from '@/components/admin/bounty-kit';
import { BountyEditor } from '@/components/admin/bounty-editor';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleBounties.editor.newTitle };
}

/** `/admin/bounties/new` (the mockup's admin-edit, empty): the editor with the settings' defaults; the first save creates the draft. */
export default async function NewBountyPage() {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const [fields, settings, counts] = await Promise.all([newBountyFields(administrator, locale), readBountySettings(administrator), reviewCounts()]);
  return (
    <I18nScope t={t} locale={locale} names={['consoleBounties']}>
      <ConsolePage>
        <BountyTabs t={t} counts={counts} />
        <BountyEditor
          initial={{ id: null, status: 'draft', revision: 0, fields, questions: [], locked: false, slotsTaken: 0, publishedAt: null, cancelReason: null }}
          termsBlocked={settings.termsRequired && !settings.termsConfirmedAt}
        />
      </ConsolePage>
    </I18nScope>
  );
}
