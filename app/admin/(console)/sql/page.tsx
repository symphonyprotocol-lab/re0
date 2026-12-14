import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { ConsolePage } from '@/components/admin/console-topbar';
import { SqlConsole } from '@/components/admin/sql-console';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await serverMessages()).t.sqlConsole.title };
}

/** `/admin/sql`: one SQL statement at a time, read-only unless a TOTP code allows a write (lib/services/admin-sql.ts). */
export default async function SqlPage() {
  await requireAdministrator();
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={['sqlConsole']}>
      <ConsolePage>
        <SqlConsole />
      </ConsolePage>
    </I18nScope>
  );
}
