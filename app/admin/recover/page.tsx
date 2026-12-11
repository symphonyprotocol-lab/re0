import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { ConsoleAuthFrame } from '@/components/admin/console-auth-frame';
import { AdminRecoveryForm } from '@/components/admin/admin-recovery-form';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { policyHeaderName } from '@/lib/http/csp';
import { TAKE_TOKEN } from '@/lib/http/recovery-token';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleRecovery.title, robots: { index: false, follow: false } };
}

/**
 * `/admin/recover#<token>`: where an administrator's recovery link opens. It
 * needs no session (middleware.ts) and is the same page for everyone: the
 * token stays in the fragment, which browsers do not send. The script takes
 * it off the address before anything else runs, so it has to stay first; it
 * carries the nonce middleware.ts put in this request's policy. The form
 * posts the token to find out whose account it is.
 */
export default async function AdminRecoverPage() {
  const { t, locale } = await serverMessages();
  const r = t.consoleRecovery;
  const nonce = /'nonce-([^']+)'/.exec((await headers()).get(policyHeaderName()) ?? '')?.[1];
  return (
    <I18nScope t={t} locale={locale} names={['admin.login', 'admin.setup', 'common.errors', 'consoleRecovery', 'consoleRees.enrol']}>
      <ConsoleAuthFrame
        t={t}
        first={<script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: TAKE_TOKEN }} />}
        title={r.title}
        lede={r.lede}
        caption={r.caption}
        below={
          <Link href="/admin/login" className="cn-lfine">
            {r.signIn}
          </Link>
        }
      >
        <AdminRecoveryForm />
      </ConsoleAuthFrame>
    </I18nScope>
  );
}
