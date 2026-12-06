import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import {
  OwnerAnswerCell,
  OwnerBack,
  OwnerCitationCell,
  OwnerEmpty,
  OwnerFigures,
  OwnerHeading,
  OwnerPager,
  OwnerTable,
  OwnerTakenDown,
} from '@/components/statistics/owner/detail';
import { OwnerFilters } from '@/components/statistics/owner/filters';
import { OwnerPeriod } from '@/components/statistics/owner/period';
import { hrefFor } from '@/components/statistics/shared';
import { UI_ROOT } from '@/components/ui/kit/root';
import { formatDateTime, formatNumber } from '@/i18n/format';
import { serverMessages } from '@/i18n/server';
import { LIST_PAGE_SIZES } from '@/lib/constants';
import { periodParams } from '@/lib/domain/statistics';
import { currentUser } from '@/lib/http/session';
import { ownedReeRows, workspaceAnswers, workspaceQuery } from '@/lib/services/statistics';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.statistics.workspace.answers.title };
}

/**
 * `/workspace/answers`: successful answers across my Rees in a period, by
 * Ree or record by record.
 */
export default async function WorkspaceAnswersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = (await currentUser())!;
  const { t, locale } = await serverMessages();
  const w = t.statistics.workspace;
  const a = w.answers;
  const rees = await ownedReeRows(user.id);
  const query = workspaceQuery(await searchParams, rees.map((ree) => ree.id), true);
  const data = await workspaceAnswers(user.id, query);
  const moderated = new Set(rees.filter((ree) => ree.moderatedAt).map((ree) => ree.id));
  const ranged = query.period !== 'all';
  const n = (value: number) => formatNumber(value, locale);
  const href = (patch: Partial<{ ree: string; view: 'summary' | 'records'; q: string; page: number }>) => {
    const next = { ree: query.ree, view: query.view, q: query.q, page: query.page, ...patch };
    return hrefFor('/workspace/answers', {
      ...periodParams(query),
      ree: next.ree === 'all' ? null : next.ree,
      view: next.view === 'summary' ? null : next.view,
      q: next.q,
      size: query.size === LIST_PAGE_SIZES[0] ? null : query.size,
      page: next.page > 1 ? next.page : null,
    });
  };
  const answerLabel = ranged ? a.answersPeriod : a.answers;
  const list = data.records ?? data.summary!;
  const filtered = Boolean(query.q) || query.ree !== 'all' || ranged;
  const statistics = (id: string) => `/rees/${id}/statistics`;
  return (
    <main className={`${UI_ROOT} ui-page`}>
      <div className="ui-page-in">
        <OwnerBack t={t} />
        <OwnerHeading title={a.title} lede={a.lede} tag={w.mine} />
        <OwnerPeriod filter={{ period: query.period, date: query.date, start: query.start, end: query.end }} />
        <OwnerFigures
          items={[
            { label: answerLabel, value: n(data.totals.answers) },
            { label: a.saved, value: n(data.totals.saved) },
          ]}
        />
        <p className="ui-small">{a.explanation}</p>
        <section className="ui-card ostat-card" aria-label={a.title}>
          <OwnerFilters
            search={{ value: query.q, label: query.view === 'summary' ? a.searchSummary : a.searchRecords, placeholder: query.view === 'summary' ? a.searchSummary : a.searchRecords }}
            selects={[
              { name: 'ree', label: w.ree, value: query.ree, options: [['all', w.allRees], ...rees.map((ree) => [ree.id, ree.name] as [string, string])] },
              {
                name: 'view',
                label: a.view,
                value: query.view,
                options: [
                  ['summary', a.views.summary],
                  ['records', a.views.records],
                ],
              },
            ]}
            size={query.size}
            resetKeys={['ree']}
          />
          {data.records ? (
            <OwnerTable
              label={a.title}
              heads={[a.heads.qa, a.heads.answering, a.heads.source, a.heads.time]}
              rows={data.records.items.map((record) => ({
                key: record.id,
                cells: [
                  <OwnerAnswerCell key="qa" question={record.question} answer={record.answer} t={t} />,
                  <span key="ree">
                    <Link href={statistics(record.reeId)} className="ui-link">
                      {record.reeName}
                    </Link>
                    {moderated.has(record.reeId) && <OwnerTakenDown t={t} />}
                  </span>,
                  <OwnerCitationCell key="source" citation={record.citation} t={t} locale={locale} />,
                  formatDateTime(record.createdAt, locale),
                ],
              }))}
              empty={<OwnerEmpty icon="search" title={a.empty} body={a.emptyBody} />}
            />
          ) : (
            <OwnerTable
              label={a.title}
              heads={[a.heads.ree, answerLabel, a.heads.saved, a.heads.actions]}
              rows={data.summary!.items.map((row) => ({
                key: row.reeId,
                cells: [
                  <span key="ree">
                    <Link href={statistics(row.reeId)} className="ui-link">
                      {row.name}
                    </Link>
                    {moderated.has(row.reeId) && <OwnerTakenDown t={t} />}
                  </span>,
                  <b key="answers">{n(row.answers)}</b>,
                  n(row.saved),
                  <span key="actions" className="ostat-row">
                    {row.saved ? (
                      <Link href={href({ ree: row.reeId, view: 'records', q: '', page: 1 })} className="ui-link">
                        {a.viewRecords}
                      </Link>
                    ) : (
                      a.noRecords
                    )}
                    <Link href={statistics(row.reeId)} className="ui-link">
                      {a.openRee}
                    </Link>
                  </span>,
                ],
              }))}
              empty={<OwnerEmpty icon="search" title={a.empty} body={filtered ? a.emptyBody : t.statistics.dashboard.ranking.empty} />}
            />
          )}
          <OwnerPager t={t} locale={locale} page={list.page} size={query.size} total={list.total} href={(page) => href({ page })} />
        </section>
      </div>
    </main>
  );
}
