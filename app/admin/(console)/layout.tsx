import type { ReactNode } from 'react';
import { consoleEnvironment } from '@/lib/environment';
import { requireAdministrator } from '@/lib/http/admin';
import { pendingVerifications } from '@/lib/services/roles';
import { pendingKyc } from '@/lib/services/kyc';
import { recentRecoveries } from '@/lib/services/admin-recovery';
import { openPayoutCount } from '@/lib/services/payouts';
import { ConsoleShell } from '@/components/admin/console-shell';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';

/** What this file's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'common.actions', 'common.brand', 'common.errors', 'common.language', 'common.pager', 'console',
  'consoleRecovery.notice', 'ui.next', 'ui.pageOf', 'ui.pages', 'ui.previous',
];

/** The console frame: its own session (checked here against the database), its top bar and its pages by group. */
export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const administrator = await requireAdministrator();
  const [verifications, kyc, payouts, recoveries, { t, locale }] = await Promise.all([pendingVerifications(), pendingKyc(), openPayoutCount(), recentRecoveries(administrator), serverMessages()]);
  /* With what ./error.tsx, ./loading.tsx and ./not-found.tsx read, which every console page reads too. */
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <ConsoleShell
        name={administrator.name}
        email={administrator.email}
        environment={consoleEnvironment()}
        pendingVerifications={verifications}
        pendingKyc={kyc}
        openPayouts={payouts}
        recoveries={recoveries}
      >
        {children}
      </ConsoleShell>
    </I18nScope>
  );
}
