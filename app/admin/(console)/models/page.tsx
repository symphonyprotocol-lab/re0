import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { listModelConfigs } from '@/lib/services/models';
import { latestReembedJob } from '@/lib/services/reembed';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { ModelsBoard, type ReembedJobView } from '@/components/admin/models-board';
import { ConsolePage } from '@/components/admin/console-topbar';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.admin.models.title };
}

/** `/admin/models` (the mockup's 模型): the lists, the saved entries, the re-embed job and recent switches. */
export default async function ModelsPage() {
  await requireAdministrator();
  const [data, job] = await Promise.all([listModelConfigs(), latestReembedJob()]);
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={['servicePricing', 'admin']}>
      <ConsolePage>
        <ModelsBoard initial={JSON.parse(JSON.stringify(data))} initialJob={job ? (JSON.parse(JSON.stringify(job)) as ReembedJobView) : null} />
      </ConsolePage>
    </I18nScope>
  );
}
