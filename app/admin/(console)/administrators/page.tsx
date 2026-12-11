import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { listAdministrators } from '@/lib/services/admin-administrators';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { ConsolePage } from '@/components/admin/console-topbar';
import { AdministratorsBoard } from '@/components/admin/administrators-board';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await serverMessages()).t.consoleRees.administrators.title };
}

/** The console's administrators (2.5): every administrator sees the list; only the owner manages it, as `/api/admin/administrators` enforces. */
export default async function AdministratorsPage() {
  const administrator = await requireAdministrator();
  const items = await listAdministrators(administrator);
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={['consoleRees.administrators']}>
      <ConsolePage>
        <AdministratorsBoard initial={items.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }))} self={administrator.id} owner={administrator.role === 'owner'} />
      </ConsolePage>
    </I18nScope>
  );
}
