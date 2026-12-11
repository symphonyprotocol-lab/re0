import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { listFirecrawlKeys } from '@/lib/services/firecrawl-keys';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { ConsolePage } from '@/components/admin/console-topbar';
import { FirecrawlKeysBoard } from '@/components/admin/firecrawl-keys-board';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await serverMessages()).t.firecrawl.title };
}

/** `/admin/firecrawl` (the mockup's Firecrawl): the saved keys, the default parsing cost and how keys are used. */
export default async function FirecrawlPage() {
  await requireAdministrator();
  const data = await listFirecrawlKeys();
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={['servicePricing', 'firecrawl']}>
      <ConsolePage>
        <FirecrawlKeysBoard initial={JSON.parse(JSON.stringify(data))} />
      </ConsolePage>
    </I18nScope>
  );
}
