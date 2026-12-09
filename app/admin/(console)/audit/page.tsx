import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { redirect } from 'next/navigation';
import { AUDIT_ACTIONS } from '@/lib/domain/audit';
import { RECENT_PERIODS, auditView, csvHref, listHref } from '@/lib/domain/admin-lists';
import { auditCounts, listAudit } from '@/lib/services/admin-audit';
import { serverMessages } from '@/i18n/server';
import { formatNumber } from '@/i18n/format';
import { ListFilters } from '@/components/admin/list-client';
import { LinkPager, PageHead, PeriodChips, RecordSection, SummaryCards } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { AuditTable, actionLabel } from '@/components/admin/audit-kit';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleRees.audit.title };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** `/admin/audit` (the mockup's 审计): read-only, filtered by the one list of action codes, CSV of every match. */
export default async function AuditPage({ searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const a = t.consoleRees.audit;
  const l = t.console.list;
  const view = auditView(await searchParams);
  const [data, counts] = await Promise.all([listAudit(administrator, view), auditCounts(administrator)]);
  const current = { ...view, page: data.page };
  const href = (changes: Record<string, string | number | null>) => listHref('/admin/audit', current, changes);
  // A page past the end (rows went away, a stale link) lands on the last page's canonical URL.
  if (data.page !== view.page) redirect(href({}));
  const n = (value: number) => formatNumber(value, locale);
  const periods: Record<(typeof RECENT_PERIODS)[number], string> = { all: l.allTime, '7': l.last7, '30': l.last30, '90': l.last90 };
  return (
    <ConsolePage>
      <PageHead title={a.title} lede={a.lede} />
      <SummaryCards
        items={[
          { label: a.cards.total, value: n(counts.total) },
          { label: a.cards.administrators, value: n(counts.administrators) },
          { label: a.cards.actions, value: n(counts.actions) },
        ]}
      />
      <PeriodChips label={l.periodLabel} note={l.utc8} items={RECENT_PERIODS.map((period) => ({ key: period, label: periods[period], href: href({ period }), current: view.period === period }))} />
      <RecordSection>
        <ListFilters
          q={view.q}
          placeholder={a.search}
          defaults={{ action: 'all', period: 'all', sort: 'newest', size: '20' }}
          resetHref={listHref('/admin/audit', { size: view.size })}
          exportHref={csvHref('/api/admin/audit', view)}
          selects={[
            { name: 'action', label: a.filters.action, aria: a.filterLabels.action, value: view.action, options: [['all', a.allActions], ...AUDIT_ACTIONS.map((code) => [code, actionLabel(t, code)] as [string, string])] },
            { name: 'sort', label: a.filters.sort, aria: a.filterLabels.sort, value: view.sort, options: [['newest', l.newest], ['oldest', l.oldest]] },
          ]}
        />
        <AuditTable t={t} rows={data.items} from={href({})} variant="records" />
        <LinkPager t={t} page={data.page} total={data.total} size={data.size} href={(page) => href({ page })} />
      </RecordSection>
    </ConsolePage>
  );
}
