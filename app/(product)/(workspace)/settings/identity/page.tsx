import type { Metadata } from 'next';
import { reportingDate } from '@/lib/domain/statistics';
import { currentUser } from '@/lib/http/session';
import { kycOverview } from '@/lib/services/kyc';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { BackLink } from '@/components/account/parts';
import { StateCard } from '@/components/ui/kit/parts';
import { IdentityForm } from '@/components/payouts/identity-form';
import { UI_ROOT } from '@/components/ui/kit/root';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.payouts.identity.title };
}

/**
 * `/settings/identity` (8.2: the KYC page stands on its own; prototype
 * `#/settings/identity`). Official accounts do not verify identity and see
 * a notice instead of the form (v47: a state card under the back link). While submissions are closed the form is
 * not rendered at all: a notice and the user's own status take its place.
 */
export default async function IdentityPage() {
  const user = (await currentUser())!;
  const { t, locale } = await serverMessages();
  const f = t.payouts.identity;
  const { open, state, official, record } = await kycOverview(user.id);
  return (
    <I18nScope t={t} locale={locale} names={['payouts.identity', 'payouts.kyc']}>
      <main className={`${UI_ROOT} ui-page is-glow`}>
        <div className="ui-page-in is-wide acct-page">
          <BackLink href="/settings?tab=payouts" label={t.account.payoutsBack} />
          {official ? (
            <>
              <h1 className="ui-sr">{f.title}</h1>
              <StateCard icon="shield" title={t.roles.official.title} body={t.roles.official.body} />
            </>
          ) : (
            <IdentityForm
              open={open}
              state={state}
              today={reportingDate()}
              record={
                record && {
                  legalName: record.legalName,
                  country: record.country,
                  documentKind: record.documentKind,
                  documentLast4: record.documentLast4,
                  documentExpires: record.documentExpires,
                  taxForm: record.taxForm,
                  declared: Boolean(record.taxDeclaredAt),
                  reason: record.reason ?? (record.expired ? f.expiredReason : null),
                  createdAt: record.createdAt.toISOString(),
                  decidedAt: record.decidedAt?.toISOString() ?? null,
                  hasDocument: record.hasDocument,
                  hasSelfie: record.hasSelfie,
                  filesDeleted: Boolean(record.filesDeletedAt),
                }
              }
            />
          )}
        </div>
      </main>
    </I18nScope>
  );
}
