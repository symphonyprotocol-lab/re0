import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Fragment, type ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { requireAdministrator } from '@/lib/http/admin';
import { serverMessages } from '@/i18n/server';
import { formatNumber } from '@/i18n/format';
import { costUsd } from '@/lib/domain/knowledge-costs';
import { knowledgeCostDetail } from '@/lib/services/admin-knowledge-costs';
import { ConsolePage } from '@/components/admin/console-topbar';
import { DetailSection, Fields, PageHead } from '@/components/admin/list-kit';
import { CostAmount, CostStatus, usageLines } from '@/components/admin/knowledge-costs';
import { Mono, stamp } from '@/components/admin/govern-kit';
import { BackLink, CodeBlock, Fine, textActionClass } from '@/components/ui/kit/records';

export async function generateMetadata() { return { title: (await serverMessages()).t.knowledgeCosts.receipts }; }

/** `/admin/knowledge-costs/[id]` (the mockup's kc-d): one processing attempt, its credits, and every supplier call it made. */
export default async function CostDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdministrator();
  const { t, locale } = await serverMessages();
  const c = t.knowledgeCosts;
  const d = c.detail;
  const r = await knowledgeCostDetail((await params).id);
  if (!r) notFound();
  const n = (value: number) => formatNumber(value, locale);
  const time = (value: Date | null) => (value ? stamp(value) : '—');
  /* Still running, with nothing spent yet: no cost to verify. */
  const open = r.status === 'pending' || r.status === 'processing';
  const mono = (value: string | null | undefined) => (value ? <Mono>{value}</Mono> : '—');
  return <ConsolePage>
    <BackLink href="/admin/knowledge-costs">{c.back}</BackLink>
    <PageHead title={r.title} lede={c.retention} actions={r.knowledgeId && r.reeId ? <Link className={textActionClass()} href={`/admin/rees/${r.reeId}/sources/${r.knowledgeId}`}>{c.openSource}</Link> : undefined} />
    <DetailSection title={c.records}>
      <Fields items={[
        [d.status, <CostStatus key="status" t={t} status={r.status} record />],
        [d.kind, t.common.kinds[r.kind as keyof typeof t.common.kinds] ?? r.kind],
        [c.ree, r.reeId ? <Link key="ree" className="ui-link" href={`/admin/rees/${r.reeId}`}>{r.reeName}</Link> : r.reeName],
        [c.user, <Link key="user" className="cn-name" href={`/admin/users/${r.userId}`} title={r.email ?? undefined}>{r.name ?? r.email ?? '—'}</Link>],
        [c.holdId, mono(r.id)], [c.runId, mono(r.runId)], [c.sourceId, mono(r.knowledgeId)],
        [c.createdAt, time(r.createdAt)], [c.closedAt, time(r.closedAt)],
        [d.cost, open && r.costUsd === null && Number(r.knownCostUsd) === 0 ? '—' : <CostAmount key="cost" t={t} cost={r.costUsd} known={r.knownCostUsd} />],
        [d.reserved, n(r.reservedCredits)], [d.charged, r.chargedCredits === null ? '—' : n(r.chargedCredits)],
        [d.refunded, n(r.refundedCredits)],
        ...(r.heldCredits > 0 ? [[d.held, n(r.heldCredits)] as [string, string]] : []),
        ...(r.error ? [[c.error, r.error] as [string, string]] : []),
      ]} />
      <Fine>{!r.metered && <>{c.legacy} · </>}{c.unknownNote}</Fine>
    </DetailSection>
    <DetailSection title={c.receipts}>
      {r.charges.length === 0 && <Fine>{c.noCalls}</Fine>}
      {r.charges.map((charge) => {
        const lines: [ReactNode, ReactNode][] = [
          [`${c.services[charge.service] ?? charge.service} · ${charge.model}`, time(new Date(charge.at))],
          ...usageLines(t, locale, charge.usage),
          ...(charge.account && charge.account !== '*' ? [[d.account, charge.account] as [string, string]] : []),
          [d.costBasis, `${costUsd(charge.costUsd)} · ${c.bases[charge.basis]}`],
          ...(charge.requestId ? [[c.requestId, <Mono key="request">{charge.requestId}</Mono>] as [string, ReactNode]] : []),
        ];
        /* The receipt's other facts (endpoint, rate, revision, billing ID) are in its JSON. */
        return <Fragment key={charge.id}>
          <Fields items={lines} />
          <CodeBlock summary={`${c.receipts} · JSON`}>{JSON.stringify(charge, null, 2)}</CodeBlock>
        </Fragment>;
      })}
    </DetailSection>
  </ConsolePage>;
}
