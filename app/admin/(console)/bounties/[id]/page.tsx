import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAdministrator } from '@/lib/http/admin';
import { openBountyEditor, readBountySettings } from '@/lib/services/admin-bounties';
import { listTrialRuns } from '@/lib/services/admin-bounty-runs';
import { reviewCounts } from '@/lib/services/bounty-review';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { ConsolePage } from '@/components/admin/console-topbar';
import { BountyTabs } from '@/components/admin/bounty-kit';
import { BountyEditor } from '@/components/admin/bounty-editor';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleBounties.title };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `/admin/bounties/[id]` (the mockup's admin-edit): one bounty in the
 * editor. Opening it reads the hidden questions, which is audited.
 */
export default async function BountyEditorPage({ params }: Props) {
  const administrator = await requireAdministrator();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const { t, locale } = await serverMessages();
  const [view, settings, trials, counts] = await Promise.all([openBountyEditor(administrator, id), readBountySettings(administrator), listTrialRuns(administrator, id), reviewCounts()]);
  if (!view) notFound();
  return (
    <I18nScope t={t} locale={locale} names={['consoleBounties']}>
      <ConsolePage>
        <BountyTabs t={t} counts={counts} />
        <BountyEditor
          initial={{
            id: view.id,
            status: view.status,
            revision: view.revision,
            fields: view.fields,
            questions: view.questions,
            locked: view.locked,
            slotsTaken: view.slotsTaken,
            publishedAt: view.publishedAt?.toISOString() ?? null,
            cancelReason: view.cancelReason,
          }}
          termsBlocked={settings.termsRequired && !settings.termsConfirmedAt}
          trials={trials.map(({ createdAt: _, ...trial }) => trial)}
        />
      </ConsolePage>
    </I18nScope>
  );
}
