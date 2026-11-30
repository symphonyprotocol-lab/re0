import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { CI } from '@/components/admin/console-icon';
import { ConsoleWordmark } from '@/components/admin/console-shell';
import { AdminRecoveryForm } from '@/components/admin/admin-recovery-form';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { serverMessages } from '@/i18n/server';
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
  const { t } = await serverMessages();
  const r = t.consoleRecovery;
  const nonce = /'nonce-([^']+)'/.exec((await headers()).get(policyHeaderName()) ?? '')?.[1];
  return (
    <main id="main" tabIndex={-1} className="admin-login-page">
      <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: TAKE_TOKEN }} />
      <div className="admin-login-top">
        <ConsoleWordmark label={t.common.brand} />
        <Link href="/" className="text-link">
          {t.admin.backToSite}
          <CI name="external" />
        </Link>
      </div>
      <section className="admin-login-card">
        <div className="admin-lock">
          <CI name="shield" />
        </div>
        <p className="eyebrow">{t.admin.eyebrow}</p>
        <h1>{r.title}</h1>
        <p>{r.lede}</p>
        <AdminRecoveryForm />
        <div className="between admin-login-bottom">
          <Link href="/admin/login" className="text-link">
            {r.signIn}
          </Link>
        </div>
      </section>
      <p className="admin-login-caption">{r.caption}</p>
    </main>
  );
}
