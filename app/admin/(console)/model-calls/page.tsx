import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { redirect } from 'next/navigation';
import { requireAdministrator } from '@/lib/http/admin';
import { financeFilter } from '@/lib/domain/admin-finance';
import { csvHref, listHref } from '@/lib/domain/admin-lists';
import { costUsd } from '@/lib/domain/knowledge-costs';
import { CALL_PURPOSES, CALL_STATUSES, callCostBasis, modelCallsView } from '@/lib/domain/model-calls';
import { modelCallReport } from '@/lib/services/admin-model-calls';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { formatNumber } from '@/i18n/format';
import { ConsolePage } from '@/components/admin/console-topbar';
import { ConsolePeriodControls } from '@/components/admin/finance-chart';
import { ListFilters } from '@/components/admin/list-client';
import { DetailSection, LinkPager, OpenLink, PageHead, RecordSection, RecordsTable, SummaryCards, Tag } from '@/components/admin/list-kit';
import { Dollars, compact, secondsOf, stamp } from '@/components/admin/govern-kit';
import { Fine } from '@/components/ui/kit/records';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'consolePayouts.finance', 'consolePayouts.payoutStatus', 'consoleUsers.purchases',
  'statistics.calendar', 'statistics.pager', 'statistics.period',
];

export async function generateMetadata() { return { title: (await serverMessages()).t.modelCalls.title }; }

/** `/admin/model-calls` (the mockup's 生成调用): figures, the totals by model and audience, the period, filters, every call; a CSV of every match. */
export default async function ModelCallsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdministrator();
  const { t, locale } = await serverMessages();
  const m = t.modelCalls;
  const l = t.console.list;
  const view = modelCallsView(await searchParams);
  const report = await modelCallReport(view);
  const current = { ...view, page: report.page };
  const href = (changes: Record<string, string | number | null>) => listHref('/admin/model-calls', current, changes);
  if (report.page !== view.page) redirect(href({}));
  const n = (value: number) => formatNumber(value, locale);
  const s = report.summary;
  const models = [...new Set([...report.models.map((row) => row.model), ...(view.model ? [view.model] : [])])];
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <ConsolePage>
        <PageHead title={m.title} lede={m.lede} />
        <SummaryCards items={[
          { label: m.cards.calls, value: n(s.calls) }, { label: m.cards.succeeded, value: n(s.succeeded) },
          { label: m.cards.failed, value: n(s.failed + s.aborted) }, { label: m.cards.tokens, value: <data value={`${s.inputTokens} / ${s.outputTokens}`} title={`${n(s.inputTokens)} / ${n(s.outputTokens)}`}>{compact(s.inputTokens)} / {compact(s.outputTokens)}</data> },
          { label: m.cards.cost, value: <Dollars value={s.knownCostUsd} /> }, { label: m.cards.estimated, value: <Dollars value={s.estimatedCostUsd} /> },
          { label: m.cards.unpriced, value: n(s.unpriced) }, { label: m.cards.latency, value: s.averageMs === null ? '—' : secondsOf(s.averageMs) },
        ]} />
        <DetailSection title={m.groupTitle}>
          <RecordsTable empty={l.empty} label={m.groupTitle} widths={[1.4, 1, 0.8, 0.8]} head={[m.model, m.audience, m.cards.calls, m.cards.cost]} rows={report.models.map((row) => [
            <span key="model" title={row.endpoint ?? undefined}>{row.model}</span>, m.audiences[row.audience ?? 'unknown'], n(row.calls), <Dollars key="cost" value={row.knownCostUsd} />,
          ])} />
        </DetailSection>
        <ConsolePeriodControls filter={financeFilter(view)} id="model-call-period" />
        <RecordSection className="cn-govern-calls">
          <ListFilters q={view.q} placeholder={m.search} resetHref="/admin/model-calls" exportHref={csvHref('/api/admin/model-calls', view)} defaults={{ status: 'all', audience: 'all', purpose: 'all', model: '', sort: 'newest', size: '20' }} selects={[
            { name: 'model', label: m.model, value: view.model, options: [['', m.allModels], ...models.map((value): [string, string] => [value, value])] },
            { name: 'audience', label: m.audience, value: view.audience, options: Object.entries(m.audiences) },
            { name: 'purpose', label: m.purpose, value: view.purpose, options: [['all', m.purposes.all], ...CALL_PURPOSES.map((value): [string, string] => [value, m.purposes[value]])] },
            { name: 'status', label: m.status, value: view.status, options: CALL_STATUSES.map((value): [string, string] => [value, m.statuses[value]]) },
            { name: 'sort', label: l.sort, value: view.sort, options: [['newest', l.newest], ['oldest', l.oldest], ['cost-high', m.costHigh], ['cost-low', m.costLow]] },
          ]} />
          <RecordsTable t={t} label={m.records} empty={l.emptyBody} actions widths={[1, 1.2, 0.8, 0.8, 0.7, 0.7, 0.9, 0.9, 0.6, 0.5]} head={[m.time, m.model, m.audience, m.user, m.purpose, m.status, m.inOut, m.costColumn, m.duration, m.details]} rows={report.items.map((row) => {
            const usage = row.usageKnown || row.status === 'unknown';
            return [
              stamp(row.createdAt),
              <span key="model" title={row.configName ?? undefined}>{row.model}</span>,
              <Tag key="audience">{m.audiences[row.audience ?? 'unknown']}</Tag>,
              row.userId ? <Link key="user" className="cn-name" href={`/admin/users/${row.userId}`} title={row.userEmail ?? undefined}>{row.userName ?? row.userId}</Link> : '—',
              row.purpose ? m.purposes[row.purpose] : '—',
              <Tag key="status" tone={row.status === 'succeeded' ? 'green' : row.status === 'failed' ? 'red' : row.status === 'aborted' ? 'orange' : 'grey'}>{m.statuses[row.status]}</Tag>,
              usage ? `${n(row.inputTokens)} / ${n(row.outputTokens)}` : '—',
              <span key="cost">{row.costUsd === null ? '—' : costUsd(row.costUsd)}<small className="cn-govern-sub">{row.costUsd === null ? row.status === 'unknown' ? m.historicalPriceMissing : m.priceMissing : m.basis[callCostBasis(row)]}</small></span>,
              row.durationMs === null ? '—' : secondsOf(row.durationMs),
              <OpenLink key="open" href={`/admin/model-calls/${row.id}?from=${encodeURIComponent(href({}))}`}>{m.details}</OpenLink>,
            ];
          })} />
          <Fine>{m.note}</Fine>
          <LinkPager t={t} page={report.page} total={report.total} size={report.size} href={(page) => href({ page })} />
        </RecordSection>
      </ConsolePage>
    </I18nScope>
  );
}
