import { redirect } from 'next/navigation';
import { currentPricing, ownsPaddleTransaction, pendingCheckoutPricing } from '@/lib/services/pricing';
import { paymentLinkAccess } from '@/lib/domain/payment-link';
import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { pageQuantity } from '@/lib/domain/billing';
import { currentUser } from '@/lib/http/session';
import { UNLISTED_ROBOTS } from '@/lib/seo';
import { db } from '@/lib/infra/db';
import { paddleConfig } from '@/lib/infra/paddle';
import { hasActivePlan } from '@/lib/services/billing';
import { earnedBalance, earnedSettings } from '@/lib/services/earned';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { Icon } from '@/components/ui/icons';
import { Badge, buttonClass, Note } from '@/components/ui/kit/parts';
import { UserAvatar } from '@/components/ui/ree-avatar';
import { CheckoutPanel } from '@/components/checkout/checkout-panel';
import { HeroLines } from '@/components/site/hero-lines';
import { PublicPage } from '@/components/site/public-page';
import '@/components/site/pricing.css';
import '@/components/checkout/checkout.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.site.checkout.title, robots: UNLISTED_ROBOTS };
}

/**
 * `/checkout?kind=plan|pack&quantity=` (prototype `#/checkout`). Open to
 * visitors; buying needs a session, and signing in returns here with the
 * same order. Paddle's own payment links land here too (`?_ptxn=`).
 */
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const [user, { t, locale }, prices] = await Promise.all([currentUser(), serverMessages(), currentPricing()]);
  const linked = typeof query._ptxn === 'string' ? query._ptxn : null;
  const pending = linked && /^txn_[a-z0-9]{10,64}$/.test(linked) ? linked : null;
  const previous = user && pending ? await pendingCheckoutPricing(user.id, pending) : null;
  const kind = previous?.kind ?? (query.kind === 'pack' ? 'pack' : 'plan');
  const quantity = previous?.quantity ?? (kind === 'pack' ? pageQuantity(query.quantity) : 1);
  const self = kind === 'pack' ? `/checkout?kind=pack&quantity=${quantity}` : '/checkout?kind=plan';
  /*
   * Paddle.js opens any `_ptxn` in the address on its own, so a transaction
   * that is not the viewer's never reaches the page (review C12): a visitor
   * signs in first, anyone else's link loses it.
   */
  if (linked !== null) {
    const owned = Boolean(user && pending && (previous || (await ownsPaddleTransaction(user.id, pending))));
    const access = paymentLinkAccess({ signedIn: Boolean(user), owned });
    if (access === 'sign_in') redirect(`/login?returnTo=${encodeURIComponent(pending ? `/checkout?_ptxn=${pending}` : self)}`);
    if (access === 'drop') redirect(self);
  }
  const c = t.site.checkout;
  const planActive = user ? await hasActivePlan(db(), user.id) : false;
  /* Earned credits that may pay for this order (paid for by askers), and the console's rules for it; none for a reopened payment link. */
  const [balance, rules] = user && !pending ? await Promise.all([earnedBalance(db(), user.id), earnedSettings()]) : [null, null];
  const earned = balance && rules && rules.deductEnabled
    ? {
        /* What this user's unpaid checkouts hold comes back when a new one uses earned credits (review S6). */
        deductible: balance.deductible + balance.checkoutHeld,
        creditsPerCent: rules.deductCreditsPerCent,
        maxPercent: rules.deductMaxPercent,
        minChargeMinor: rules.deductMinChargeMinor,
        /* Maturing earnings cannot pay; the note points them to conversion. */
        maturing: balance.maturing,
      }
    : null;
  const config = paddleConfig();
  return (
    <I18nScope t={t} locale={locale} names={['common.errors', 'publicPages.checkout', 'site.checkout', 'site.prices']}>
      <PublicPage wide>
        <p className="buy-steps">
          <b>{c.step1}</b>
          <span aria-hidden="true">—</span>
          <span>{c.step2}</span>
        </p>
        <div className="buy">
          <div className="buy-about">
            <h1>
              <HeroLines lines={[c.headline1, c.headline2]} locale={locale} />
            </h1>
            <section className="pub-section">
              <div className="buy-account-head">
                <h2>{c.account}</h2>
                <Badge tone={user ? 'ok' : undefined}>{user ? c.signedIn : c.signedOut}</Badge>
              </div>
              {user ? (
                <div className="buy-account">
                  <UserAvatar avatar={user.avatarBlob} name={user.name} className="" />
                  <p>
                    <b>{user.name}</b>
                    <small>{user.email}</small>
                  </p>
                </div>
              ) : (
                <>
                  <p className="pub-fine">{c.signInBody}</p>
                  <Link rel="nofollow" href={`/login?returnTo=${encodeURIComponent(pending ? `/checkout?_ptxn=${pending}` : self)}`} className={buttonClass('primary', { small: true, className: 'justify-self-start' })}>
                    {c.signIn}
                    <Icon name="arrow" className="" />
                  </Link>
                </>
              )}
            </section>
            <Note icon="shield">{c.paddleNote}</Note>
          </div>
          <CheckoutPanel
            price={previous?.price ?? prices[kind]}
            kind={kind}
            quantity={quantity}
            signedIn={Boolean(user)}
            email={user?.email ?? null}
            planActive={planActive}
            paddle={config ? { clientToken: config.clientToken, environment: config.environment } : null}
            pendingTransaction={pending}
            earned={earned}
          />
        </div>
      </PublicPage>
    </I18nScope>
  );
}
