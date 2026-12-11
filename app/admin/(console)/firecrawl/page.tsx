import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { listFirecrawlKeys } from '@/lib/services/firecrawl-keys';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { ConsolePage } from '@/components/admin/console-topbar';
import { FirecrawlKeysBoard } from '@/components/admin/firecrawl-keys-board';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'firecrawl', 'servicePricing.advanced', 'servicePricing.audioPrice',
  'servicePricing.defaultEnabled', 'servicePricing.firecrawlDefault', 'servicePricing.increment',
  'servicePricing.invalid', 'servicePricing.keyFirst', 'servicePricing.minimum',
  'servicePricing.outputPrice', 'servicePricing.override', 'servicePricing.price',
  'servicePricing.quantityNote', 'servicePricing.saveDefault', 'servicePricing.saved',
  'servicePricing.source', 'servicePricing.title', 'servicePricing.unit', 'servicePricing.units',
  'servicePricing.unknown',
];

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await serverMessages()).t.firecrawl.title };
}

/** `/admin/firecrawl` (the mockup's Firecrawl): the saved keys, the default parsing cost and how keys are used. */
export default async function FirecrawlPage() {
  await requireAdministrator();
  const data = await listFirecrawlKeys();
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <ConsolePage>
        <FirecrawlKeysBoard initial={JSON.parse(JSON.stringify(data))} />
      </ConsolePage>
    </I18nScope>
  );
}
