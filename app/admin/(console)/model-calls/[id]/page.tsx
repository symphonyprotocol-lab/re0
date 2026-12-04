import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { notFound } from 'next/navigation';
import { requireAdministrator } from '@/lib/http/admin';
import { costUsd } from '@/lib/domain/knowledge-costs';
import { callCostBasis } from '@/lib/domain/model-calls';
import { modelCallDetail } from '@/lib/services/admin-model-calls';
import { serverMessages } from '@/i18n/server';
import { formatNumber } from '@/i18n/format';
import { ConsolePage } from '@/components/admin/console-topbar';
import { DetailSection, Fields, PageHead } from '@/components/admin/list-kit';
import { Mono, stamp } from '@/components/admin/govern-kit';
import { BackLink, Fine } from '@/components/ui/kit/records';
import { Note } from '@/components/ui/kit/parts';

export async function generateMetadata() { return { title: (await serverMessages()).t.modelCalls.detail.title }; }

/** `/admin/model-calls/[id]` (the mockup's 生成调用详情): the call, its usage and cost with the unit prices saved at the time. */
export default async function ModelCallPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdministrator();
  const { t, locale } = await serverMessages();
  const m = t.modelCalls;
  const d = m.detail;
  const row = await modelCallDetail((await params).id);
  if (!row) notFound();
  const raw = (await searchParams).from;
  const from = typeof raw === 'string' && (raw === '/admin/model-calls' || raw.startsWith('/admin/model-calls?')) && !raw.includes('\\') ? raw : '/admin/model-calls';
  const n = (value: number) => formatNumber(value, locale);
  /* A unit price under a USD heading: the amount without its sign. */
  const plain = (value: string) => costUsd(value).replace(/^\$/, '');
  const usage = row.usageKnown || row.status === 'unknown';
  const basis = callCostBasis(row);
  const source = [row.rate?.source, row.priceRevision].filter(Boolean).join(' · ');
  return <ConsolePage>
    <BackLink href={from}>{d.back}</BackLink>
    <PageHead title={d.title} lede={row.model} />
    <DetailSection title={d.record}><Fields items={[
      [d.id, <Mono key="id">{row.id}</Mono>], [d.time, stamp(row.createdAt, true)], [m.config, row.configName ?? row.configId ?? '—'],
      [m.user, row.userId ? <Link key="user" className="ui-link" href={`/admin/users/${row.userId}`}>{row.userName ?? row.userId}{row.userEmail ? ` · ${row.userEmail}` : ''}</Link> : d.unknown],
      [m.audience, m.audiences[row.audience ?? 'unknown']], [m.purpose, row.purpose ? m.purposes[row.purpose] : d.unknown],
      [m.status, m.statuses[row.status]], [m.duration, row.durationMs === null ? d.unknown : `${n(row.durationMs)} ms`],
      [d.endpoint, row.endpoint ? <Mono key="endpoint">{row.endpoint}</Mono> : '—'], [d.requestId, row.requestId ? <Mono key="request">{row.requestId}</Mono> : '—'], [d.error, row.errorCode ?? '—'],
    ]} /></DetailSection>
    <DetailSection title={d.usage}>
      <Fields items={[
        [m.input, usage ? n(row.inputTokens) : d.unknown], [m.output, usage ? n(row.outputTokens) : d.unknown],
        [m.cost, costUsd(row.costUsd)], [m.basisLabel, m.basis[basis]],
        [d.inputPrice, row.rate ? plain(row.rate.usdPerUnit) : d.unknown],
        [d.outputPrice, row.rate?.outputUsdPerUnit !== undefined ? plain(row.rate.outputUsdPerUnit) : d.unknown],
        [d.source, source || '—'],
      ]} />
      <Fine>
        {!row.usageKnown && <>{d.noUsage}<br /></>}
        {basis === 'historical_estimate' ? d.backfillNote : d.snapshot}
      </Fine>
    </DetailSection>
    <Note icon="lock">{d.private}</Note>
  </ConsolePage>;
}
