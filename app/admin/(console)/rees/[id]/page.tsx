import type { Metadata } from 'next';
import { cache } from 'react';
import { requireAdministrator } from '@/lib/http/admin';
import type { Administrator } from '@/lib/services/admin';
import { adminRee, adminReeSources, reeAudit, sourceFilter } from '@/lib/services/admin-rees';
import { reeStatistics, statisticsQuery } from '@/lib/services/statistics';
import { consoleReeAnswers } from '@/lib/services/ree-counts';
import { adminPublicQa } from '@/lib/services/public-qa';
import { takedownContext } from '@/lib/services/bounty-takedown';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { formatDateTime, formatShortDate } from '@/i18n/format';
import { StateCard } from '@/components/ui/kit/parts';
import { BackLink } from '@/components/ui/kit/records';
import { ConsolePage } from '@/components/admin/console-topbar';
import { actionLabel } from '@/components/admin/audit-kit';
import { OpenLink, RecordsTable } from '@/components/admin/list-kit';
import { NotFoundCard, ReeHeader, ReeOverviewTab, ReeSourcesTab, ReeTabsNav, reeBackLabel, reeBackPath, reeDetailHref, reeTab, sourceParams } from '@/components/admin/ree-detail';
import { ReeStatisticsPage } from '@/components/admin/ree-statistics';
import { ReePublicQaTab } from '@/components/admin/ree-public-qa';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'consoleBountyReview.errors', 'consoleBountyReview.takedown', 'consoleRees.ree',
  'statistics.calendar', 'statistics.pager', 'statistics.period',
];

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Once per request: the title (generateMetadata, which the loading state now waits for) and the page read the same Ree. */
const load = cache(async (administrator: Administrator, id: string) => (UUID.test(id) ? adminRee(administrator, id) : null));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const administrator = await requireAdministrator();
  const { t } = await serverMessages();
  const detail = await load(administrator, (await params).id);
  return { title: detail ? `${detail.ree.name} · ${t.consoleRees.rees.title}` : t.consoleRees.ree.notFound };
}

/**
 * `/admin/rees/[id]` (the mockup's ree, r-src, r-st, r-qa, r-log): the way
 * back, the head (with its actions and figures on the overview), five tabs
 * as addresses, and the tab. `from` is kept for the way back.
 */
export default async function ReeDetailPage({ params, searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const r = t.consoleRees.ree;
  const id = (await params).id;
  const query = await searchParams;
  const back = reeBackPath(query);
  const backLink = <BackLink href={back.href}>{reeBackLabel(t, back.href)}</BackLink>;
  const detail = await load(administrator, id);
  if (!detail) {
    return (
      <I18nScope t={t} locale={locale} names={MESSAGES}>
        <ConsolePage>
          {backLink}
          <NotFoundCard title={r.notFound} href={back.href} label={r.back} />
        </ConsolePage>
      </I18nScope>
    );
  }
  const tab = reeTab(query);
  const from = back.from;
  let body;
  let answers = { others: 0, own: 0 };
  if (tab === 'sources') {
    const filter = sourceFilter(query);
    const data = await adminReeSources(administrator, id, filter);
    body = <ReeSourcesTab t={t} locale={locale} id={id} from={from} filter={filter} data={data} />;
  } else if (tab === 'statistics') {
    const data = await reeStatistics(id, statisticsQuery(query), { withIncome: true });
    body = (
      <ReeStatisticsPage
        t={t}
        locale={locale}
        name={detail.ree.name}
        data={data}
        base={`/admin/rees/${id}`}
        keep={{ tab: 'statistics', ...(from ? { from } : {}) }}
        sourcesHref={reeDetailHref(id, from, 'sources', sourceParams({ q: '', status: 'ready' }))}
      />
    );
  } else if (tab === 'qa') {
    body = <ReePublicQaTab reeId={id} rows={await adminPublicQa(id)} />;
  } else if (tab === 'audit') {
    const rows = await reeAudit(administrator, id);
    const a = r.audit;
    const view = `?from=${encodeURIComponent(reeDetailHref(id, from, 'audit'))}`;
    body = rows.length ? (
      <RecordsTable
        label={r.tabs.audit}
        empty={a.none}
        actions
        widths={[1, 1.2, 1.4, 0.8]}
        head={[a.columns.time, a.columns.administrator, a.columns.action, '']}
        rows={rows.map((row) => [
          formatDateTime(row.audit.createdAt, locale),
          row.administrator ?? t.consoleRees.audit.system,
          actionLabel(t, row.audit.action),
          <OpenLink key="view" href={`/admin/audit/${row.audit.id}${view}`}>
            {a.view}
          </OpenLink>,
        ])}
      />
    ) : (
      <StateCard icon="list" title={a.none} />
    );
  } else {
    const [counts, qa] = await Promise.all([consoleReeAnswers([id]), adminPublicQa(id, 5)]);
    answers = counts.get(id) ?? answers;
    body = <ReeOverviewTab t={t} locale={locale} detail={detail} from={from} qa={qa} />;
  }
  const won = tab === 'overview' ? await takedownContext(administrator, id) : null;
  const winner = won && {
    bounty: won.title[locale] || won.title[locale === 'zh' ? 'en' : 'zh'],
    reward: won.standing.reward,
    until: won.keepPublicUntil ? formatShortDate(won.keepPublicUntil, Date.now(), locale) : '—',
    reclaim: won.standing.reclaim,
    kept: won.standing.reward - won.standing.clawedBack - won.standing.reclaim,
    inPayouts: won.standing.inPayouts,
  };
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <ConsolePage>
        {backLink}
        <ReeHeader t={t} locale={locale} detail={detail} answers={answers} full={tab === 'overview'} winner={winner} />
        <ReeTabsNav t={t} id={id} from={from} active={tab} />
        {body}
      </ConsolePage>
    </I18nScope>
  );
}
