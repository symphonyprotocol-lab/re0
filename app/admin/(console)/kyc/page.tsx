import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { Fragment } from 'react';
import { redirect } from 'next/navigation';
import { csvHref, KYC_DEFAULTS, KYC_FILTERS, kycView, listHref, RECENT_PERIODS } from '@/lib/domain/admin-lists';
import { listKyc } from '@/lib/services/kyc';
import { kycAvailability } from '@/lib/services/kyc-availability';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatDay, formatNumber } from '@/i18n/format';
import { ListFilters } from '@/components/admin/list-client';
import { Clip, LinkPager, OpenLink, PageHead, PeriodChips, Person, RecordSection, RecordsTable, Subline, SummaryCards } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { KycAvailabilityCard } from '@/components/admin/kyc-availability-card';
import { KycStatusTag } from '@/components/admin/payout-kit';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consolePayouts.kyc.title };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * `/admin/kyc` (the mockup's KYC 记录): the figures by status, the period,
 * filters, every submission (oldest first) and its pages, exported as CSV
 * with the same filters. Under the head, the switch for new submissions.
 */
export default async function KycPage({ searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const c = t.consolePayouts;
  const k = c.kyc;
  const l = t.console.list;
  const view = kycView(await searchParams);
  const [data, availability] = await Promise.all([listKyc(view), kycAvailability()]);
  const current = { ...view, page: data.page };
  const href = (changes: Record<string, string | number | null>) => listHref('/admin/kyc', current, changes, KYC_DEFAULTS);
  // A page past the end (rows went away, a stale link) lands on the last page's canonical URL.
  if (data.page !== view.page) redirect(href({}));
  const n = (value: number) => formatNumber(value, locale);
  const filtered = Boolean(view.q) || view.status !== 'all' || view.period !== 'all' || view.sort !== 'oldest';
  const back = encodeURIComponent(href({}));
  const periods: Record<(typeof RECENT_PERIODS)[number], string> = { all: l.allTime, '7': l.last7, '30': l.last30, '90': l.last90 };
  const reset = listHref('/admin/kyc', { size: view.size }, {}, KYC_DEFAULTS);
  return (
    <I18nScope t={t} locale={locale} names={['consolePayouts.availability']}>
      <ConsolePage>
        <PageHead title={k.title} lede={k.lede} />
        <KycAvailabilityCard initial={availability} owner={administrator.role === 'owner'} />
        <SummaryCards
          label={c.summary}
          items={(['all', 'pending', 'verified', 'rejected', 'reset'] as const).map((status) => ({
            label: k.cards[status],
            value: n(data.counts[status] ?? 0),
            href: status === 'all' ? reset : href({ status }),
            active: status === 'all' ? !filtered : view.status === status,
            title: status === 'all' ? c.clear.kyc : fill(l.filterBy, { label: k.cards[status] }),
          }))}
        />
        <PeriodChips label={l.periodLabel} note={l.utc8} items={RECENT_PERIODS.map((period) => ({ key: period, label: periods[period], href: href({ period }), current: view.period === period }))} />
        <RecordSection>
          <ListFilters
            q={view.q}
            placeholder={k.search}
            defaults={{ status: 'all', period: 'all', sort: 'oldest', size: '20' }}
            resetHref={reset}
            filtered={filtered}
            exportHref={csvHref('/api/admin/kyc', view, KYC_DEFAULTS)}
            selects={[
              { name: 'status', label: l.status, aria: c.aria.status, value: view.status, options: KYC_FILTERS.map((status) => [status, status === 'all' ? k.allStatuses : c.kycStatus[status]] as [string, string]) },
              { name: 'sort', label: l.sort, aria: c.aria.sort, value: view.sort, options: [['newest', l.newest], ['oldest', l.oldest]] },
            ]}
          />
          <RecordsTable
            t={t}
            actions
            label={l.tableRegion}
            empty={l.emptyBody}
            widths={[1.2, 1.2, 0.9, 0.8, 0.7, 0.8, 0.5]}
            head={[k.columns.applicant, k.columns.submission, k.columns.status, k.columns.submitted, k.columns.reviewer, k.columns.decided, '']}
            rows={data.items.map((row) => [
              <Person key="applicant" name={row.name} href={`/admin/users/${row.userId}?tab=kyc&from=${back}`} />,
              /* The mockup's 资料: the kind of submission and its tax form; the identity in it is only on the detail page. */
              <span key="submission">{[row.status === 'pending' ? k.submissionPending : k.submissionFiled, row.taxForm].filter(Boolean).join(' · ')}</span>,
              <Fragment key="status">
                <KycStatusTag t={t} status={row.status} />
                {row.resetAt && <Subline>{k.superseded}</Subline>}
                {row.filesDeleted && <Subline>{k.filesDeleted}</Subline>}
              </Fragment>,
              formatDay(row.createdAt),
              <Clip key="reviewer" value={row.reviewer ?? (row.expired ? t.consolePayouts.kycDetail.system : null)} />,
              row.decidedAt ? formatDay(row.decidedAt) : '—',
              <OpenLink key="action" href={`/admin/kyc/${row.id}?from=${back}`}>
                {row.status === 'pending' ? k.review : k.view}
              </OpenLink>,
            ])}
          />
          <LinkPager t={t} page={data.page} total={data.total} size={data.size} href={(page) => href({ page })} />
        </RecordSection>
      </ConsolePage>
    </I18nScope>
  );
}
