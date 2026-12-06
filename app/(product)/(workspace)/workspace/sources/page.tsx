import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { OwnerBack, OwnerEmpty, OwnerFigures, OwnerHeading, OwnerPager, OwnerTable, OwnerTakenDown } from '@/components/statistics/owner/detail';
import { OwnerFilters } from '@/components/statistics/owner/filters';
import { hrefFor } from '@/components/statistics/shared';
import { Badge } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { formatDateTime, formatNumber } from '@/i18n/format';
import { serverMessages } from '@/i18n/server';
import { LIST_PAGE_SIZES } from '@/lib/constants';
import { currentUser } from '@/lib/http/session';
import { ownedReeRows, WORKSPACE_KINDS, WORKSPACE_SOURCE_STATES, workspaceQuery, workspaceSources } from '@/lib/services/statistics';

const STATE_TONES = { ready: 'ok', processing: 'info', failed: 'err', paused: undefined } as const;

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.statistics.workspace.sources.title };
}

/**
 * `/workspace/sources`: every current source across my Rees, the trash
 * excluded, filtered by Ree, type and state, with a way into the preview or
 * the Ree's knowledge page.
 */
export default async function WorkspaceSourcesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = (await currentUser())!;
  const { t, locale } = await serverMessages();
  const w = t.statistics.workspace;
  const s = w.sources;
  const rees = await ownedReeRows(user.id);
  const query = workspaceQuery(await searchParams, rees.map((ree) => ree.id), false);
  const list = await workspaceSources(user.id, query);
  const moderated = new Set(rees.filter((ree) => ree.moderatedAt).map((ree) => ree.id));
  const href = (page: number) =>
    hrefFor('/workspace/sources', {
      ree: query.ree === 'all' ? null : query.ree,
      kind: query.kind === 'all' ? null : query.kind,
      status: query.status === 'all' ? null : query.status,
      q: query.q,
      size: query.size === LIST_PAGE_SIZES[0] ? null : query.size,
      page: page > 1 ? page : null,
    });
  return (
    <main className={`${UI_ROOT} ui-page`}>
      <div className="ui-page-in">
        <OwnerBack t={t} />
        <OwnerHeading title={s.title} lede={s.lede} tag={w.mine} />
        <OwnerFigures
          items={[
            { label: s.all, value: formatNumber(list.all, locale) },
            { label: s.matching, value: formatNumber(list.total, locale) },
          ]}
        />
        <section className="ui-card ostat-card" aria-label={s.title}>
          <OwnerFilters
            search={{ value: query.q, label: s.search, placeholder: s.search }}
            selects={[
              { name: 'ree', label: w.ree, value: query.ree, options: [['all', w.allRees], ...rees.map((ree) => [ree.id, ree.name] as [string, string])] },
              { name: 'kind', label: s.kind, value: query.kind, options: WORKSPACE_KINDS.map((kind) => [kind, s.kinds[kind]] as [string, string]) },
              { name: 'status', label: s.status, value: query.status, options: WORKSPACE_SOURCE_STATES.map((state) => [state, s.statuses[state]] as [string, string]) },
            ]}
            size={query.size}
            resetKeys={['ree', 'kind', 'status']}
          />
          <OwnerTable
            label={s.title}
            heads={[s.heads.source, s.heads.ree, s.heads.status, s.heads.updated, s.heads.actions]}
            rows={list.items.map((source) => ({
              key: source.id,
              cells: [
                <span key="source">
                  <Link href={`/rees/${source.reeId}/knowledge/${source.id}`} className="ui-link">
                    {source.title}
                  </Link>
                  <small>{s.kinds[source.kind as keyof typeof s.kinds] ?? source.kind}</small>
                </span>,
                <span key="ree">
                  <Link href={`/rees/${source.reeId}/knowledge`} className="ui-link">
                    {source.reeName}
                  </Link>
                  {moderated.has(source.reeId) && <OwnerTakenDown t={t} />}
                </span>,
                <Badge key="state" tone={STATE_TONES[source.state]}>
                  {s.statuses[source.state]}
                </Badge>,
                formatDateTime(source.updatedAt, locale),
                <span key="actions" className="ostat-row">
                  <Link href={`/rees/${source.reeId}/knowledge/${source.id}`} className="ui-link">
                    {s.preview}
                  </Link>
                  <Link href={`/rees/${source.reeId}/knowledge${query.status !== 'all' ? `?status=${query.status}` : ''}`} className="ui-link">
                    {s.manage}
                  </Link>
                </span>,
              ],
            }))}
            empty={list.all ? <OwnerEmpty icon="search" title={s.empty} body={s.emptyBody} /> : <OwnerEmpty icon="file" title={s.none} body={s.noneBody} />}
          />
          <OwnerPager t={t} locale={locale} page={list.page} size={query.size} total={list.total} href={href} />
        </section>
      </div>
    </main>
  );
}
