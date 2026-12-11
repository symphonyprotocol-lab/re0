import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { notFound } from 'next/navigation';
import { param } from '@/lib/domain/list';
import { verificationDetail } from '@/lib/services/roles';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatNumber } from '@/i18n/format';
import { OpenLink, PageHead } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { CriteriaTable, VerificationStatusTag } from '@/components/admin/user-detail-roles';
import { VerificationDecision } from '@/components/admin/verification-decision';
import { CI } from '@/components/admin/console-icon';
import { shortDay, shortTime } from '@/components/admin/payout-kit';
import { Note } from '@/components/ui/kit/parts';
import { BackLink, DataTable, Fine, KeyValues, Panel, textActionClass } from '@/components/ui/kit/records';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import '@/components/admin/cn-users.css';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleUsers.verifications.detail.title };
}

/** The way back: the queue (with its filters) or the user page that linked here. */
function backTo(raw: string): string {
  return /^\/admin\/(verifications|users)(?:[/?]|$)/.test(raw) && !raw.includes('//') && !raw.includes('\\') ? raw : '/admin/verifications';
}

/** A link as the mockup writes it: without its scheme. */
const bare = (url: string) => url.replace(/^https?:\/\//i, '').replace(/\/$/, '');

/**
 * `/admin/verifications/[id]` (the mockup's verif states): the statement and
 * links, the criteria when submitted and now, the applicant's public Rees,
 * then the decision, or what was decided, by whom and when.
 */
export default async function VerificationReviewPage({ params, searchParams }: Props) {
  await requireAdministrator();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const query = await searchParams;
  const { t, locale } = await serverMessages();
  const data = await verificationDetail(id);
  if (!data) notFound();
  const v = t.consoleUsers.verifications;
  const d = v.detail;
  const { request, user, rees, current } = data;
  const from = backTo(param(query, 'from'));
  const self = `/admin/verifications/${id}${from !== '/admin/verifications' ? `?from=${encodeURIComponent(from)}` : ''}`;
  const back = encodeURIComponent(self);
  return (
    <I18nScope t={t} locale={locale} names={['consoleUsers.verifications']}>
      <ConsolePage>
        <BackLink href={from}>{from.startsWith('/admin/users') ? t.console.nav.users : v.title}</BackLink>
        <PageHead
          title={
            <span className="cn-users-h1">
              {user.name} <VerificationStatusTag t={t} status={request.status} />
            </span>
          }
          lede={fill(d.submitted, { date: shortDay(request.createdAt, locale) })}
        />
        <div className="cn-2">
          <Panel title={d.application}>
            <p className="cn-users-q">{request.statement}</p>
            <KeyValues
              items={[
                [
                  d.links,
                  request.links.length === 0
                    ? d.noLinks
                    : request.links.map((url, index) => (
                        <span key={url}>
                          {index > 0 && ' · '}
                          <a className="cn-users-url" href={url} title={url} target="_blank" rel="noopener noreferrer">
                            {bare(url)}
                          </a>
                        </span>
                      )),
                ],
              ]}
            />
          </Panel>
          <Panel title={d.criteria}>
            <CriteriaTable t={t} locale={locale} submitted={request.metrics} current={current} />
          </Panel>
        </div>
        <Panel title={d.rees}>
          {rees.length === 0 ? (
            <Fine>{d.noRees}</Fine>
          ) : (
            <DataTable
              label={d.rees}
              columns={[{ label: d.reeColumns.name, width: 2 }, { label: d.reeColumns.ready, width: 1 }, { label: '', width: 0.5, actions: true }]}
              rows={rees.map((ree) => [
                ree.name,
                formatNumber(ree.readySources, locale),
                <OpenLink key="view" href={`/admin/rees/${ree.id}?from=${back}`}>
                  {d.view}
                </OpenLink>,
              ])}
            />
          )}
        </Panel>
        {request.status === 'pending' ? (
          <Panel title={d.decision}>
            {user.disabled && <Note tone="warn">{d.disabled}</Note>}
            <VerificationDecision id={request.id} name={user.name} />
            <Fine>{d.decisionNote}</Fine>
          </Panel>
        ) : (
          <Panel title={d.result}>
            <KeyValues
              items={[
                [d.reviewer, request.status === 'closed' ? d.system : (data.reviewer ?? '—')],
                [d.time, shortTime(request.decidedAt)],
                [d.resultNote, request.rejectedReason || '—'],
                [d.currentRole, t.console.roles[user.role]],
              ]}
            />
            {request.status === 'rejected' && <Fine>{d.rejectedNote}</Fine>}
            {request.status === 'closed' && <Fine>{d.closedNote}</Fine>}
          </Panel>
        )}
        <div className="cn-acts">
          <Link className={textActionClass()} href={`/admin/users/${user.id}?tab=roles&from=${back}`}>
            {d.userLink} <CI name="arrow" />
          </Link>
        </div>
      </ConsolePage>
    </I18nScope>
  );
}
