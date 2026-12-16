import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { ADMIN_REASON } from '@/lib/constants';
import { documentValid } from '@/lib/domain/kyc';
import { param } from '@/lib/domain/list';
import { reportingDate } from '@/lib/domain/statistics';
import { kycDetail } from '@/lib/services/kyc';
import { kycSubmissionsOpen } from '@/lib/services/kyc-availability';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatDay } from '@/i18n/format';
import { ReasonAction } from '@/components/admin/list-client';
import { Clip, DetailSection, Fields, OpenLink, PageHead, RecordsTable, Tag } from '@/components/admin/list-kit';
import { ConsolePage, ConsoleTopbar } from '@/components/admin/console-topbar';
import { KycStatusTag, shortDay, shortTime } from '@/components/admin/payout-kit';
import { KycDecision, KycFiles } from '@/components/admin/kyc-review';
import { Note } from '@/components/ui/kit/parts';
import { Fine } from '@/components/ui/kit/records';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consolePayouts.kycDetail.title };
}

/** The way back: the KYC list (with its filters), a user page, or a payout that linked here. */
function backTo(raw: string): string {
  return /^\/admin\/(kyc|users|payouts|payout-history)(?:[/?]|$)/.test(raw) ? raw : '/admin/kyc';
}

/**
 * `/admin/kyc/[id]` (the mockup's 人工身份审核): the submitted details, both
 * images side by side through 60-second signed links (every fetch
 * audited), and -- on the user's newest pending submission -- the decision.
 * A decided record shows its result instead, and the newest decided one can
 * be sent back for a recheck. The user's other submissions follow.
 */
export default async function KycReviewPage({ params, searchParams }: Props) {
  await requireAdministrator();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const query = await searchParams;
  const { t, locale } = await serverMessages();
  const [data, submissionsOpen] = await Promise.all([kycDetail(id), kycSubmissionsOpen()]);
  if (!data) notFound();
  const k = t.consolePayouts.kyc;
  const d = t.consolePayouts.kycDetail;
  const { record, user } = data;
  const from = backTo(param(query, 'from'));
  const keep = from !== '/admin/kyc' ? `?from=${encodeURIComponent(from)}` : '';
  const back = encodeURIComponent(`/admin/kyc/${id}${keep}`);
  const reviewable = data.latest && record.status === 'pending';
  const resettable = data.latest && (record.status === 'verified' || record.status === 'rejected') && user.role !== 'official';
  const expired = Boolean(record.documentExpires && !documentValid(record.documentExpires, reportingDate()));
  const crumb = from.startsWith('/admin/users')
    ? t.console.nav.users
    : from.startsWith('/admin/payout-history')
      ? t.console.nav['payout-history']
      : from.startsWith('/admin/payouts')
        ? t.console.nav.payouts
        : 'KYC';
  const document = [record.documentKind ? t.payouts.kyc.kinds[record.documentKind] : null, record.documentLast4 ? fill(d.facts.last4, { n: record.documentLast4 }) : null].filter(Boolean).join(' · ') || '—';
  const tax = record.taxForm ? `${record.taxForm} · ${record.taxDeclaredAt ? k.declared : k.notDeclared}` : '—';
  const facts: [ReactNode, ReactNode][] = [
    [d.facts.legalName, record.legalName ?? '—'],
    [d.facts.country, record.country ?? '—'],
    [d.facts.kind, document],
    [
      d.facts.expires,
      <span key="expires" className="cn-money-inline">
        {record.documentExpires ?? '—'}
        {expired && <Tag tone="red">{d.expired}</Tag>}
      </span>,
    ],
    [d.facts.tax, tax],
  ];
  const files = record.status !== 'reset' && <KycFiles id={record.id} available={!record.filesDeletedAt && (record.hasDocument || record.hasSelfie)} />;
  const filesDue = <Fine>{`${d.filesDue} ${record.filesDeletedAt ? fill(d.filesDeletedAt, { time: shortTime(record.filesDeletedAt) }) : data.filesDueAt ? shortTime(data.filesDueAt) : '—'}`}</Fine>;
  return (
    <I18nScope t={t} locale={locale} names={['consoleConfirm', 'consolePayouts.errors', 'consolePayouts.kycDetail', 'consolePayouts.payoutDetail']}>
      <ConsolePage>
        <ConsoleTopbar crumbs={[{ label: t.console.nav.home, href: '/admin/overview' }, { label: crumb, href: from }, { label: user.name }]} />
        <PageHead
          title={
            <>
              {d.title} · {user.name} <KycStatusTag t={t} status={record.status} />
            </>
          }
          lede={fill(d.submittedOn, { date: shortDay(record.createdAt, locale) })}
        />
        {record.status === 'reset' && data.latest && (
          <Note tone="info" icon="clock" role="status">
            {d.waiting}
          </Note>
        )}
        {user.role === 'official' && <Note tone="warn">{d.official}</Note>}
        {reviewable ? (
          <>
            <div className="cn-2">
              <DetailSection title={d.details}>
                <Fields items={facts} />
              </DetailSection>
              <div className="cn-stack">
                {files}
                {filesDue}
              </div>
            </div>
            <KycDecision id={record.id} submissionsOpen={submissionsOpen} expired={expired} name={record.legalName ? `${user.name} · ${record.legalName}` : user.name} />
          </>
        ) : (
          <>
            <div className="cn-2">
              <DetailSection title={d.details}>
                <Fields items={facts} />
              </DetailSection>
              <DetailSection title={d.result}>
                <Fields
                  items={[
                    [record.status === 'reset' ? d.handlerTime : d.reviewerTime, `${data.reviewer ?? (record.expired ? d.system : '—')} · ${shortTime(record.decidedAt)}`],
                    [d.resultNote, record.reason ? <span className="cn-money-wrap">{record.reason}</span> : record.expired ? d.expiredNote : '—'],
                  ]}
                />
                {!data.latest && <Fine>{d.historical}</Fine>}
              </DetailSection>
            </div>
            {resettable && (
              <div className="cn-acts">
                <ReasonAction
                  endpoint={`/api/admin/kyc/${record.id}/reset`}
                  label={d.reset}
                  look="danger"
                  danger
                  title={d.resetTitle}
                  body={submissionsOpen ? d.resetBody : `${d.resetBody} ${d.resetClosed}`}
                  confirmLabel={d.resetConfirm}
                  reason={{ min: ADMIN_REASON.min, max: ADMIN_REASON.max, required: true, label: d.resetReason }}
                  errors={t.consolePayouts.errors}
                />
              </div>
            )}
            {files}
            {files && filesDue}
          </>
        )}
        <DetailSection title={d.others}>
          <RecordsTable
            t={t}
            actions
            label={d.others}
            empty={d.noneBody}
            widths={[0.9, 1.4, 0.8, 0.6]}
            head={[k.columns.status, k.columns.submission, k.columns.submitted, '']}
            rows={data.history.map((row) => [
              <span key="status" className="cn-money-inline">
                <KycStatusTag t={t} status={row.status} />
                {row.id === data.latestId && <Tag tone="blue">{d.current}</Tag>}
              </span>,
              <Clip key="name" value={row.legalName} />,
              formatDay(row.createdAt),
              row.id === record.id ? '—' : (
                <OpenLink key="open" href={`/admin/kyc/${row.id}${keep}`}>
                  {k.view}
                </OpenLink>
              ),
            ])}
          />
          <div className="cn-acts">
            <OpenLink href={`/admin/users/${user.id}?tab=kyc&from=${back}`}>{d.userLink}</OpenLink>
          </div>
        </DetailSection>
      </ConsolePage>
    </I18nScope>
  );
}
