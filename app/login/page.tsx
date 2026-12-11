import { welcomeCredits } from '@/lib/services/signup-reward';
import { inviteLanding } from '@/lib/services/invites';
import { homeWall } from '@/lib/services/home';
import { fill, formatNumber } from '@/i18n/format';
import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { redirect } from 'next/navigation';
import { isLoginError, safeReturnTo } from '@/lib/domain/auth';
import { currentUser } from '@/lib/http/session';
import { UNLISTED_ROBOTS } from '@/lib/seo';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { SignInProviders } from '@/components/login/providers';
import { SignInWaiting } from '@/components/login/sign-in-waiting';
import { SignInWall } from '@/components/login/sign-in-wall';
import { BareTop } from '@/components/site/bare-top';
import { Icon } from '@/components/ui/icons';
import { Badge, Note, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import '@/components/login/login.css';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'common.language', 'home.pause', 'home.resume', 'login', 'publicPages.login', 'ui.brand',
  'ui.footer', 'ui.home',
];

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.login.title, robots: UNLISTED_ROBOTS };
}

const TITLE_ID = 'signin-title';

/**
 * `/login`: Google or GitHub, then back where the visitor was going, over
 * 首页's bubble wall. What they were doing is on the card (SignInWaiting).
 * `?invite=CODE` (an inviter's link) rides through the OAuth round trip and
 * counts only if the sign-in creates a new account.
 */
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const returnTo = safeReturnTo(params.returnTo);
  if (await currentUser()) redirect(returnTo);
  const { t, locale } = await serverMessages();
  const [welcome, invite, wall] = await Promise.all([welcomeCredits(), params.invite ? inviteLanding(params.invite) : null, homeWall(locale)]);
  const l = t.login;
  const p = t.publicPages.login;
  const error = isLoginError(params.error) ? params.error : null;
  const inviteCode = invite?.code ?? null;
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <div className={`${UI_ROOT} signin`}>
        <SignInWall items={wall}>
          <BareTop />
          <main id="main" tabIndex={-1} className="signin-main">
            <div className="signin-card">
              <span className="signin-bubble" aria-hidden="true">
                0
              </span>
              <h1 id={TITLE_ID} tabIndex={-1}>
                {p.hello}
              </h1>
              <p className="signin-subtitle">{p.subtitle}</p>
              {/* A bad link says so; switched-off invitations simply show no invitation. */}
              {invite?.state === 'open' && invite.inviterName && (
                <Note avatar={<ReeMarkAvatar ree={{ id: invite.code ?? invite.inviterName, name: invite.inviterName, avatar: invite.inviterAvatar }} size={32} />}>
                  <b>{fill(p.invited, { name: invite.inviterName })}</b>
                  <br />
                  {t.invites.login.invitedBody}
                </Note>
              )}
              {invite?.state === 'unknown' && (
                <Note tone="warn" role="status">
                  {t.invites.login.unknown}
                </Note>
              )}
              <SignInWaiting returnTo={returnTo} plainHref={inviteCode ? `/login?invite=${encodeURIComponent(inviteCode)}` : '/login'} titleId={TITLE_ID} />
              {error && (
                <Note tone={error === 'oauth_canceled' ? 'warn' : 'err'} icon={error === 'oauth_canceled' ? 'clock' : error === 'account_disabled' ? 'close' : undefined} role="alert">
                  {error === 'oauth_canceled' ? p.canceled : l.errors[error]}
                </Note>
              )}
              <SignInProviders returnTo={returnTo} invite={inviteCode} />
              {welcome.credits > 0 && (
                <p className="signin-gift">
                  <Badge tone="ok" icon="gift">
                    {fill(l.giftAmount, { welcomeCredits: formatNumber(welcome.credits, locale) })}
                  </Badge>
                  <small>{l.giftText}</small>
                </p>
              )}
              <p className="signin-terms">
                {l.termsBefore}{' '}
                <Link href="/legal/terms" className="ui-link">
                  {l.termsLink}
                </Link>{' '}
                {l.termsAnd}{' '}
                <Link href="/legal/privacy" className="ui-link">
                  {l.privacyLink}
                </Link>
                {l.termsAfter}
              </p>
              <div className="signin-more">
                <Link href="/explore" className="ui-link">
                  {l.explore}
                  <Icon name="arrow" className="" />
                </Link>
              </div>
            </div>
          </main>
        </SignInWall>
      </div>
    </I18nScope>
  );
}
