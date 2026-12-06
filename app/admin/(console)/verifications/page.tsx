import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { redirect } from 'next/navigation';
import { csvHref, listHref, verificationsView, LIST_DEFAULTS } from '@/lib/domain/admin-lists';
import { REQUIREMENT_KEYS } from '@/lib/domain/roles';
import { listVerifications } from '@/lib/services/roles';
import { serverMessages } from '@/i18n/server';
import { fill, formatDay, formatNumber } from '@/i18n/format';
import { ListFilters } from '@/components/admin/list-client';
import { LinkPager, OpenLink, PageHead, Person, RecordSection, RecordsTable, SummaryCards } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { criterion, VerificationStatusTag } from '@/components/admin/user-detail-roles';
import '@/components/admin/cn-users.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleUsers.verifications.title };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The queue opens on pending, so its URL leaves `status=pending` out. */
const DEFAULTS = { ...LIST_DEFAULTS, status: 'pending' };
const STATUSES = ['pending', 'approved', 'rejected', 'closed'] as const;

/**
 * `/admin/verifications` (the mockup's verifs): the five criteria, the
 * figures by status, the filters, the table and its pages. Pending reads
 * oldest first, every other view newest first; the filters live in the URL,
 * and the CSV holds every match.
 */
export default async function VerificationsPage({ searchParams }: Props) {
  await requireAdministrator();
  const { t, locale } = await serverMessages();
  const v = t.consoleUsers.verifications;
  const l = t.console.list;
  const view = verificationsView(await searchParams);
  const data = await listVerifications(view);
  const current = { ...view, page: data.page };
  const href = (changes: Record<string, string | number | null>) => listHref('/admin/verifications', current, changes, DEFAULTS);
  // A page past the end (rows went away, a stale link) lands on the last page's canonical URL.
  if (data.page !== view.page) redirect(href({}));
  const n = (value: number) => formatNumber(value, locale);
  const back = encodeURIComponent(href({}));
  const card = (status: 'all' | (typeof STATUSES)[number]) => ({
    label: v.cards[status],
    value: n(data.counts[status] ?? 0),
    href: href({ status }),
    active: view.status === status,
    title: fill(l.filterBy, { label: v.cards[status] }),
  });
  return (
    <ConsolePage>
      <PageHead title={v.title} lede={fill(v.lede, { items: REQUIREMENT_KEYS.map((key) => criterion(t, key, true)).join(locale === 'zh' ? '、' : ', ') })} />
      <SummaryCards label={v.title} items={[card('all'), ...STATUSES.map(card)]} />
      <RecordSection>
        <ListFilters
          q={view.q}
          placeholder={v.search}
          defaults={{ status: 'pending', size: '20' }}
          resetHref={listHref('/admin/verifications', { size: view.size }, {}, DEFAULTS)}
          exportHref={csvHref('/api/admin/verifications', view, DEFAULTS)}
          selects={[{ name: 'status', label: v.filters.status, value: view.status, options: [['all', v.allStatuses], ...STATUSES.map((status) => [status, v.status[status]] as [string, string])] }]}
        />
        <RecordsTable
          t={t}
          label={l.tableRegion}
          empty={l.emptyBody}
          actions
          widths={[1.4, 1.6, 0.6, 0.7, 0.7, 0.6]}
          head={[v.columns.applicant, v.columns.statement, v.columns.snapshot, v.columns.status, v.columns.time, '']}
          rows={data.items.map((row) => [
            <Person key="applicant" name={row.name} href={`/admin/users/${row.userId}?tab=roles&from=${back}`} />,
            <span key="statement" className="cn-users-line">
              <span className="cn-users-clip" title={row.statement}>
                {row.statement}
              </span>
              <span>· {fill(v.links, { n: row.links.length })}</span>
            </span>,
            fill(v.passed, { n: row.passed }),
            <VerificationStatusTag key="status" t={t} status={row.status} />,
            formatDay(row.createdAt),
            <OpenLink key="action" href={`/admin/verifications/${row.id}?from=${back}`}>
              {row.status === 'pending' ? v.review : v.view}
            </OpenLink>,
          ])}
        />
        <LinkPager t={t} page={data.page} total={data.total} size={data.size} href={(page) => href({ page })} />
      </RecordSection>
    </ConsolePage>
  );
}
