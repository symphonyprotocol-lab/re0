import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { redirect } from 'next/navigation';
import { csvHref, listHref, redeemBatchesView } from '@/lib/domain/admin-lists';
import { batchCounts, listBatches } from '@/lib/services/admin-redeem';
import { currentUnitCredits } from '@/lib/services/pricing';
import { db } from '@/lib/infra/db';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { formatNumber } from '@/i18n/format';
import { ListFilters } from '@/components/admin/list-client';
import { LinkPager, OpenLink, PageHead, RecordSection, RecordsTable, Subline, SummaryCards, Tag } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { RowTitle } from '@/components/ui/kit/records';
import { CreateBatchButton } from '@/components/admin/redeem-codes';
import { PHASE_TONES, stamp } from '@/components/admin/redeem-kit';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'redeemAdmin.create', 'redeemAdmin.detail', 'redeemAdmin.errors', 'redeemAdmin.form',
  'redeemAdmin.result',
];

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.redeemAdmin.title };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** `/admin/redeem-codes` (the mockup's 兑换码; docs/design/redeem-codes.md 6.1): every batch, filtered, with the new-batch form. */
export default async function RedeemCodesPage({ searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const r = t.redeemAdmin;
  const l = t.console.list;
  const view = redeemBatchesView(await searchParams);
  const [data, counts, planCredits, packCredits] = await Promise.all([
    listBatches(administrator, view),
    batchCounts(administrator),
    currentUnitCredits(db(), 'plan'),
    currentUnitCredits(db(), 'pack'),
  ]);
  const current = { ...view, page: data.page };
  const href = (changes: Record<string, string | number | null>) => listHref('/admin/redeem-codes', current, changes);
  if (data.page !== view.page) redirect(href({}));
  const n = (value: number) => formatNumber(value, locale);
  const filtered = Boolean(view.q) || view.status !== 'all' || view.kind !== 'all' || view.period !== 'all' || view.sort !== 'newest';
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <ConsolePage>
        <PageHead title={r.title} lede={r.lede} actions={<CreateBatchButton planCredits={planCredits} packCredits={packCredits} />} />
        <SummaryCards
          items={[
            { label: r.cards.batches, value: n(counts.batches) },
            { label: r.cards.active, value: n(counts.active) },
            { label: r.cards.codes, value: n(counts.codes) },
            { label: r.cards.redemptions, value: n(counts.redemptions) },
          ]}
        />
        <RecordSection>
          <ListFilters
            q={view.q}
            placeholder={r.search}
            defaults={{ status: 'all', kind: 'all', period: 'all', sort: 'newest', size: '20' }}
            resetHref={listHref('/admin/redeem-codes', { size: view.size })}
            filtered={filtered}
            exportHref={data.total ? csvHref('/api/admin/redeem-batches', view) : undefined}
            selects={[
              { name: 'status', label: r.filters.status, value: view.status, options: [['all', r.all], ...(['active', 'scheduled', 'expired', 'disabled'] as const).map((phase) => [phase, r.listPhases[phase]] as [string, string])] },
              { name: 'kind', label: r.filters.kind, value: view.kind, options: [['all', r.allKinds], ['plan', r.kinds.plan], ['pack', r.kinds.pack]] },
              { name: 'period', label: r.filters.period, value: view.period, options: [['all', l.allTime], ['7', l.last7], ['30', l.last30], ['90', l.last90]] },
              { name: 'sort', label: r.filters.sort, value: view.sort, options: [['newest', l.newest], ['oldest', l.oldest]] },
            ]}
          />
          <RecordsTable
            t={t}
            label={l.tableRegion}
            empty={l.emptyBody}
            actions
            widths={[1.6, 0.7, 0.7, 0.8, 0.8, 1, 0.6]}
            head={[r.columns.name, r.columns.target, r.columns.codes, r.columns.used, r.columns.status, r.columns.created, '']}
            rows={data.items.map((batch) => [
              <RowTitle key="name" sub={batch.codePrefix ?? undefined}>{batch.name}</RowTitle>,
              r.kinds[batch.kind],
              n(batch.codeCount),
              n(batch.redemptionCount),
              <Tag key="status" tone={PHASE_TONES[batch.phase]}>{r.listPhases[batch.phase]}</Tag>,
              <span key="created">
                {batch.createdByName ?? '—'}
                <Subline>{stamp(batch.createdAt)}</Subline>
              </span>,
              <OpenLink key="open" href={`/admin/redeem-codes/${batch.id}`}>{r.open}</OpenLink>,
            ])}
          />
          <LinkPager t={t} page={data.page} total={data.total} size={data.size} href={(page) => href({ page })} />
        </RecordSection>
      </ConsolePage>
    </I18nScope>
  );
}
