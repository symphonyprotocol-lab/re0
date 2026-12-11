import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { redirect } from 'next/navigation';
import { requireAdministrator } from '@/lib/http/admin';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { formatDay, formatNumber } from '@/i18n/format';
import { COST_SORTS, COST_STATUSES, costUsd, knowledgeCostsView } from '@/lib/domain/knowledge-costs';
import { KNOWLEDGE_KIND_LIST } from '@/lib/domain/knowledge';
import { financeFilter } from '@/lib/domain/admin-finance';
import { csvHref, listHref } from '@/lib/domain/admin-lists';
import { knowledgeCostReport } from '@/lib/services/admin-knowledge-costs';
import { ConsolePage } from '@/components/admin/console-topbar';
import { ConsolePeriodControls } from '@/components/admin/finance-chart';
import { ListFilters } from '@/components/admin/list-client';
import { DetailSection, LinkPager, OpenLink, PageHead, RecordSection, RecordsTable, Stats, Tag } from '@/components/admin/list-kit';
import { CostStatus, CostUsage } from '@/components/admin/knowledge-costs';
import { Dollars } from '@/components/admin/govern-kit';
import { Fine, RowTitle } from '@/components/ui/kit/records';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'consolePayouts.finance', 'consolePayouts.payoutStatus', 'consoleUsers.purchases',
  'statistics.calendar', 'statistics.pager', 'statistics.period',
];

const USAGE = ['inputTokens', 'outputTokens', 'audioInputTokens', 'seconds', 'firecrawlCredits'] as const;

export async function generateMetadata() { return { title: (await serverMessages()).t.knowledgeCosts.title }; }

/** `/admin/knowledge-costs` (the mockup's 知识处理成本): figures, supplier usage, the period, filters and every processing attempt; a CSV of every match. */
export default async function KnowledgeCostsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdministrator();
  const { t, locale } = await serverMessages();
  const c = t.knowledgeCosts;
  const l = t.console.list;
  const view = knowledgeCostsView(await searchParams);
  const report = await knowledgeCostReport(view);
  const current = { ...view, page: report.page };
  const href = (changes: Record<string, string | number | null>) => listHref('/admin/knowledge-costs', current, changes);
  if (report.page !== view.page) redirect(href({}));
  const n = (value: number) => formatNumber(value, locale);
  const s = report.summary;
  const kind = (value: string) => t.common.kinds[value as keyof typeof t.common.kinds] ?? value;
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <ConsolePage>
        <PageHead title={c.title} lede={c.description} />
        <Stats columns={5} items={[
          { label: c.summary.cost, value: <Dollars value={s.knownCostUsd} /> },
          { label: c.summary.failedCost, value: <Dollars value={s.failedCostUsd} /> },
          { label: c.summary.charged, value: n(s.chargedCredits) },
          { label: c.summary.refunded, value: n(s.refundedCredits) },
          { label: c.summary.held, value: n(s.heldCredits) },
          { label: c.summary.attempts, value: n(s.attempts) },
          { label: c.summary.ready, value: n(s.ready) },
          { label: c.summary.failed, value: n(s.failed) },
          { label: c.summary.active, value: n(s.active) },
          { label: c.summary.unknown, value: n(s.unknown) },
        ]} />
        <DetailSection title={c.providers}>
          <RecordsTable label={c.providers} empty={l.empty} widths={[1, 1, 0.7, 1, 0.7]} head={[c.service, c.basis, c.calls, c.usage, c.cost]} rows={report.providers.map((p) => [
            <RowTitle key="service" sub={p.model}>{c.services[p.service as keyof typeof c.services] ?? p.service}</RowTitle>,
            c.bases[p.basis as keyof typeof c.bases] ?? p.basis,
            n(p.calls),
            <CostUsage key="usage" t={t} locale={locale} usage={Object.fromEntries(USAGE.filter((key) => Number(p[key]) > 0).map((key) => [key, Number(p[key])]))} />,
            <span key="cost" title={p.endpoint}>{costUsd(p.costUsd)}{p.unresolved > 0 && <small className="cn-govern-sub">{c.unknown} · {n(p.unresolved)}</small>}</span>,
          ])} />
        </DetailSection>
        <ConsolePeriodControls filter={financeFilter(view)} id="knowledge-cost-period" />
        <RecordSection>
          <ListFilters q={view.q} placeholder={c.search} resetHref="/admin/knowledge-costs" exportHref={csvHref('/api/admin/knowledge-costs', current)} defaults={{ page: '1', size: '20', status: 'all', kind: 'all', sort: 'newest' }} selects={[
            { name: 'status', label: c.status, value: view.status, options: COST_STATUSES.map((v) => [v, v === 'all' ? l.all : c.states[v]]) },
            { name: 'kind', label: c.kind, value: view.kind, options: [['all', l.all], ...KNOWLEDGE_KIND_LIST.map((v): [string, string] => [v, t.common.kinds[v]])] },
            { name: 'sort', label: l.sort, value: view.sort, options: COST_SORTS.map((v) => [v, v === 'newest' ? l.newest : v === 'oldest' ? l.oldest : v === 'cost-high' ? c.costHigh : c.costLow]) },
          ]} />
          <RecordsTable t={t} label={c.records} empty={l.emptyBody} actions widths={[1.2, 0.6, 0.9, 0.7, 0.8, 0.6, 0.5, 0.5, 0.7, 0.5]} head={[c.source, c.kind, c.user, c.status, c.time, c.cost, c.charged, c.held, c.check, c.details]} rows={report.items.map((r) => [
            <b key="source" title={`${r.title} · ${r.reeName}`}>{r.title}</b>,
            kind(r.kind),
            <Link key="user" className="cn-name" href={`/admin/users/${r.userId}`} title={r.email ?? undefined}>{r.name ?? r.email ?? '—'}</Link>,
            <CostStatus key="status" t={t} status={r.status} />,
            formatDay(r.createdAt),
            r.costUsd === null ? '—' : costUsd(r.costUsd),
            r.chargedCredits === null ? '—' : n(r.chargedCredits),
            n(r.heldCredits),
            r.costUsd === null ? <Tag key="check" tone="orange">{c.unknown}</Tag> : '—',
            <OpenLink key="open" href={`/admin/knowledge-costs/${r.id}`}>{c.details}</OpenLink>,
          ])} />
          <Fine>{c.note} {c.unknownNote} {c.refundNote}</Fine>
          <LinkPager t={t} page={report.page} total={report.total} size={report.size} href={(page) => href({ page })} />
        </RecordSection>
      </ConsolePage>
    </I18nScope>
  );
}
