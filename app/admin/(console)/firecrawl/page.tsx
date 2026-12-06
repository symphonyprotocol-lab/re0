import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { listFirecrawlKeys } from '@/lib/services/firecrawl-keys';
import { serverMessages } from '@/i18n/server';
import { ConsolePage } from '@/components/admin/console-topbar';
import { FirecrawlKeysBoard } from '@/components/admin/firecrawl-keys-board';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await serverMessages()).t.firecrawl.title };
}

/** `/admin/firecrawl` (the mockup's Firecrawl): the saved keys, the default parsing cost and how keys are used. */
export default async function FirecrawlPage() {
  await requireAdministrator();
  const data = await listFirecrawlKeys();
  return (
    <ConsolePage>
      <FirecrawlKeysBoard initial={JSON.parse(JSON.stringify(data))} />
    </ConsolePage>
  );
}
