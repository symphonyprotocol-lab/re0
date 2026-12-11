import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { redirect } from 'next/navigation';
import QRCode from 'qrcode';
import { totpProvisioningUri } from '@/lib/domain/totp';
import { currentAdministrator, signedOutForInactivity } from '@/lib/http/admin';
import { ADMIN_HOME, safeAdminNext } from '@/lib/http/admin-next';
import { bootstrapChallenge, hasAdministrator } from '@/lib/services/admin';
import { enrolmentChallenge } from '@/lib/services/admin-administrators';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill } from '@/i18n/format';
import { ADMIN_INVITE_TTL_MS, ADMIN_LOCKOUT_MS, ADMIN_MAX_FAILED_ATTEMPTS, ADMIN_SESSION_IDLE_MS, ADMIN_SESSION_LIFETIME_MS } from '@/lib/constants';
import { ConsoleAuthFrame } from '@/components/admin/console-auth-frame';
import { AdminBootstrapForm, AdminEnrolForm, AdminLoginForm } from '@/components/admin/admin-auth-forms';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.admin.console };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * `/admin/login`: on an empty installation the first visitor registers the
 * owner (password + TOTP); from then on it only signs in (2.5). An invited
 * administrator's link (`?invite=…`) opens their enrolment instead; a link
 * that is invalid or expired says so above the sign-in form. A signed-out
 * deep link arrives with `?next=`, where sign-in then returns. A session that
 * went idle says so above the form, read from the session itself. Drawn as the
 * mockup's cn-login (`ConsoleAuthFrame`).
 */
export default async function AdminLoginPage({ searchParams }: Props) {
  const params = await searchParams;
  const raw = params.invite;
  const invite = typeof raw === 'string' ? raw.slice(0, 4096) : '';
  const next = safeAdminNext(params.next) ?? ADMIN_HOME;
  if (!invite && (await currentAdministrator())) redirect(next);
  const { t, locale } = await serverMessages();
  const empty = !(await hasAdministrator());
  const challenge = empty ? await bootstrapChallenge() : null;
  const qr = challenge
    ? await QRCode.toDataURL(totpProvisioningUri({ secret: challenge.secret, account: 'owner', issuer: 'RE0 Console' }), { margin: 1, width: 168 })
    : null;
  const enrolment = !empty && invite ? await enrolmentChallenge(invite) : null;
  const enrolmentQr = enrolment
    ? await QRCode.toDataURL(totpProvisioningUri({ secret: enrolment.secret, account: enrolment.email, issuer: 'RE0 Console' }), { margin: 1, width: 168 })
    : null;
  const invalidInvite = !empty && Boolean(invite) && !enrolment;
  if (invalidInvite && (await currentAdministrator())) redirect(next);
  const idle = !invalidInvite && !empty && !enrolment && (await signedOutForInactivity());
  const notice = invalidInvite
    ? { text: t.consoleRees.enrol.invalid, tone: 'err' as const }
    : idle
      ? { text: fill(t.admin.login.idle, { minutes: ADMIN_SESSION_IDLE_MS / 60_000 }), tone: 'info' as const }
      : undefined;
  const l = t.admin.login;
  const title = empty ? t.admin.setup.title : enrolment ? t.consoleRees.enrol.title : idle ? l.idleTitle : l.title;
  const lede = empty ? t.admin.setup.lede : enrolment ? fill(t.consoleRees.enrol.lede, { days: ADMIN_INVITE_TTL_MS / 86_400_000 }) : idle ? l.idleLede : l.lede;
  return (
    <I18nScope t={t} locale={locale} names={['admin.login', 'admin.setup', 'common.errors', 'consoleRees.enrol']}>
      <ConsoleAuthFrame
        t={t}
        title={title}
        lede={lede}
        caption={fill(l.caption, { attempts: ADMIN_MAX_FAILED_ATTEMPTS, minutes: ADMIN_LOCKOUT_MS / 60_000, idle: ADMIN_SESSION_IDLE_MS / 60_000, hours: ADMIN_SESSION_LIFETIME_MS / 3_600_000 })}
        below={
          <Link href="/login" className="cn-lfine">
            {l.userLogin}
          </Link>
        }
      >
        {challenge && qr ? (
          <AdminBootstrapForm sealedSecret={challenge.sealed} secret={challenge.secret} qr={qr} />
        ) : enrolment && enrolmentQr ? (
          <AdminEnrolForm token={invite} name={enrolment.name} email={enrolment.email} sealedSecret={enrolment.sealedSecret} secret={enrolment.secret} qr={enrolmentQr} />
        ) : (
          <AdminLoginForm next={next} notice={notice} />
        )}
      </ConsoleAuthFrame>
    </I18nScope>
  );
}
