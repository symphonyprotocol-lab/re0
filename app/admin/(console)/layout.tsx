import type { ReactNode } from 'react';
import { consoleEnvironment } from '@/lib/environment';
import { requireAdministrator } from '@/lib/http/admin';
import { pendingVerifications } from '@/lib/services/roles';
import { pendingKyc } from '@/lib/services/kyc';
import { recentRecoveries } from '@/lib/services/admin-recovery';
import { openPayoutCount } from '@/lib/services/payouts';
import { ConsoleShell } from '@/components/admin/console-shell';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';

/** The console frame: its own session (checked here against the database), its top bar and its pages by group. */
export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const administrator = await requireAdministrator();
  const [verifications, kyc, payouts, recoveries, { t, locale }] = await Promise.all([pendingVerifications(), pendingKyc(), openPayoutCount(), recentRecoveries(administrator), serverMessages()]);
  /* With what ./error.tsx, ./loading.tsx and ./not-found.tsx read, which every console page reads too. */
  return (
    <I18nScope t={t} locale={locale} names={['common', 'console', 'consoleRecovery', 'ui']}>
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
