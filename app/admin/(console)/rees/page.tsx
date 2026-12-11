import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { redirect } from 'next/navigation';
import { csvHref, listHref, reesView, REE_PIN_FILTERS, REE_VISIBILITY } from '@/lib/domain/admin-lists';
import { listAdminRees } from '@/lib/services/admin-rees';
import { consoleReeAnswers } from '@/lib/services/ree-counts';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatNumber } from '@/i18n/format';
import { Badge } from '@/components/ui/kit/parts';
import { RowTitle } from '@/components/ui/kit/records';
import { ListFilters } from '@/components/admin/list-client';
import { LinkPager, PageHead, RecordSection, RecordsTable } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { ReeRowActions, VISIBILITY_TONES } from '@/components/admin/ree-detail';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleRees.rees.title };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * `/admin/rees` (the mockup's rees): every live Ree with its owner, pin,
 * sources and successful answers, filtered by visibility and by Discover
 * pin (the pinned ones in pin order), sorted, server paging, CSV of every
 * match, and takedown / restore from the row.
 */
export default async function ReesPage({ searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const r = t.consoleRees.rees;
  const l = t.console.list;
  const view = reesView(await searchParams);
  const data = await listAdminRees(administrator, view);
  const current = { ...view, page: data.page };
  const href = (changes: Record<string, string | number | null>) => listHref('/admin/rees', current, changes);
  // A page past the end (rows went away, a stale link) lands on the last page's canonical URL.
  if (data.page !== view.page) redirect(href({}));
  const answers = await consoleReeAnswers(data.items.map((row) => row.id));
  const n = (value: number) => formatNumber(value, locale);
  const filtered = Boolean(view.q) || view.status !== 'all' || view.pin !== 'all' || view.sort !== 'newest';
  const back = encodeURIComponent(href({}));
  return (
    <I18nScope t={t} locale={locale} names={['consoleBountyReview.errors', 'consoleBountyReview.takedown', 'consoleRees.ree']}>
      <ConsolePage>
        <PageHead title={r.title} lede={r.lede} />
        <RecordSection>
          <ListFilters
            q={view.q}
            placeholder={r.search}
            defaults={{ status: 'all', pin: 'all', sort: 'newest', size: '20' }}
            resetHref={listHref('/admin/rees', { size: view.size })}
            filtered={filtered}
            formId="admin-ree-filter"
            exportHref={csvHref('/api/admin/rees', view)}
            selects={[
              { name: 'status', label: r.filters.status, value: view.status, options: [['all', r.allStatuses], ...REE_VISIBILITY.map((s) => [s, r.visibility[s]] as [string, string])] },
              { name: 'pin', label: r.filters.pin, value: view.pin, options: REE_PIN_FILTERS.map((p) => [p, r.pins[p]] as [string, string]) },
              { name: 'sort', label: r.filters.sort, value: view.sort, options: [['newest', l.newest], ['oldest', l.oldest]] },
            ]}
          />
          <RecordsTable
            t={t}
            label={r.tableRegion}
            empty={l.emptyBody}
            actions
            widths={[1.5, 0.9, 0.7, 0.7, 0.9, 0.5, 0.7, 1.1]}
            head={[r.columns.ree, r.columns.owner, r.columns.visibility, r.columns.pin, r.columns.sources, r.columns.fee, r.columns.answers, '']}
            rows={data.items.map((row) => {
              const counted = answers.get(row.id) ?? { others: 0, own: 0 };
              return [
                <RowTitle key="ree">{row.name}</RowTitle>,
                <Link key="owner" className="cn-name" href={`/admin/users/${row.ownerId}?from=${back}`} title={row.ownerEmail}>
                  {row.ownerName || row.ownerEmail}
                </Link>,
                <Badge key="visibility" tone={VISIBILITY_TONES[row.visibility]}>
                  {r.visibility[row.visibility]}
                </Badge>,
                row.pinOrder !== null ? (
                  <span key="pin" title={fill(r.pinTitle, { n: row.pinOrder })}>
                    <Badge tone="info">{r.pinned}</Badge>
                  </span>
                ) : (
                  '—'
                ),
                `${n(row.readySources)} / ${n(row.sources)}`,
                n(row.queryFee),
                <span key="answers">
                  {n(counted.others)}
                  <small className="cn-rees-sub">{fill(r.ownAnswers, { n: n(counted.own) })}</small>
                </span>,
                <ReeRowActions key="action" t={t} ree={row} detailHref={`/admin/rees/${row.id}?from=${back}`} />,
              ];
            })}
          />
          <LinkPager t={t} page={data.page} total={data.total} size={data.size} href={(page) => href({ page })} />
        </RecordSection>
      </ConsolePage>
    </I18nScope>
  );
}
