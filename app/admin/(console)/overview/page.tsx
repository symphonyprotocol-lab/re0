import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { adminOverview } from '@/lib/services/admin-overview';
import { serverMessages } from '@/i18n/server';
import { fill, formatNumber } from '@/i18n/format';
import { CI, type ConsoleIconName } from '@/components/admin/console-icon';
import { PageHead, RecordsTable, Stats, Subline } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { actionLabel } from '@/components/admin/audit-kit';
import { KeyValues, Panel } from '@/components/ui/kit/records';
import { Badge } from '@/components/ui/kit/parts';
import { ChartTotal, shortTime, TrendBars } from '@/components/admin/traffic';
import '@/components/admin/cn-platform.css';
import { reviewCounts } from '@/lib/services/bounty-review';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleRees.overview.title };
}

/** Small amounts keep their cents' fractions: an embedding month can cost $0.0042. The same in both languages: $612.30. */
function usd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: value > 0 && value < 1 ? 4 : 2,
  }).format(value);
}

/** Today in UTC+8 as the page's line under its title: 11 月 29 日 / 29 Nov. */
function today(locale: 'zh' | 'en', now = new Date()): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' }).formatToParts(now).map((part) => [part.type, part.value]));
  if (locale === 'zh') return `${parts.month} 月 ${parts.day} 日`;
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', day: 'numeric', month: 'short' }).format(now);
}

/** `/admin/overview` (the mockup's 概览), on live figures. */
export default async function OverviewPage() {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const o = t.consoleRees.overview;
  const [data, bounties] = await Promise.all([adminOverview(administrator), reviewCounts()]);
  const n = (value: number) => formatNumber(value, locale);
  const answers = data.trend.reduce((sum, day) => sum + day.answers, 0);
  const anonymous = data.trend.reduce((sum, day) => sum + day.anonymous, 0);
  const votes = data.aiAnswers.helpful + data.aiAnswers.unhelpful;
  const helpful = votes ? Math.round((data.aiAnswers.helpful / votes) * 100) : 0;
  // The mockup's order: money first, then identity, verification, models.
  const attention: { href: string; count: number; label: string; icon: ConsoleIconName }[] = [
    { href: '/admin/payouts', count: data.pending.payouts, label: o.attention.payouts, icon: 'coins' },
    { href: '/admin/kyc?status=pending', count: data.pending.kyc, label: o.attention.kyc, icon: 'eye' },
    { href: '/admin/verifications', count: data.pending.verifications, label: o.attention.verifications, icon: 'check' },
    { href: '/admin/models', count: data.pending.reembed, label: o.attention.reembed, icon: 'cpu' },
  ];
  return (
    <ConsolePage>
      <PageHead title={o.title} lede={fill(t.console.overview.date, { date: today(locale) })} />
      <Stats
        items={[
          { label: o.cards.users, value: n(data.users.total), note: fill(o.cards.usersNote, { n: n(data.users.disabled) }) },
          { label: o.cards.rees, value: n(data.rees.total), note: fill(o.cards.reesNote, { public: n(data.rees.public), unpublished: n(data.rees.unpublished), private: n(data.rees.private), moderated: n(data.rees.moderated), forced: n(data.forcedPublishes30) }) },
          { label: o.cards.sources, value: n(data.sources.total), note: fill(o.cards.sourcesNote, { ready: n(data.sources.ready) }) },
          { label: o.cards.questions, value: n(data.questions30), note: fill(o.cards.questionsNote, { posts: n(data.questions.posts), followups: n(data.questions.followups), tests: n(data.questions.tests) }) },
        ]}
      />
      <Stats
        items={[
          { label: o.ai.answers, value: n(data.aiAnswers.answered), note: fill(o.ai.answersNote, { failed: n(data.aiAnswers.failed), skipped: n(data.aiAnswers.skipped) }) },
          { label: o.ai.success, value: data.aiAnswers.total ? `${Math.round((data.aiAnswers.answered / data.aiAnswers.total) * 1000) / 10}%` : '—' },
          { label: o.ai.revenue, value: n(data.aiAnswers.revenue) },
          { label: o.ai.votes, value: votes ? `${helpful}% / ${100 - helpful}%` : '—' },
        ]}
      />
      <div className="cn-2">
        <Panel title={o.trend.title}>
          <ChartTotal value={n(answers)}>
            {o.trend.legend}
            {anonymous > 0 && <> · {fill(o.trend.anonymous, { n: n(anonymous) })}</>}
          </ChartTotal>
          <TrendBars points={data.trend.map((day) => ({ day: day.day, value: day.answers }))} unit="day" label={`${t.console.overview.chartLabel}: ${o.trend.legend} ${n(answers)}`} format={n} />
        </Panel>
        <Panel title={o.attention.title}>
          <KeyValues
            className="cn-platform-attn"
            items={[
              ...attention.map(
                (item) =>
                  [
                    <>
                      <CI name={item.icon} /> {item.label}
                    </>,
                    <Link key={item.href} href={item.href}>
                      {n(item.count)} <CI name="arrow" />
                    </Link>,
                  ] as const,
              ),
              [
                <>
                  <CI name="trophy" /> {t.consoleBountyReview.attention}
                </>,
                <Link key="bounties" href="/admin/bounties/review">
                  {n(bounties.review)} · {n(bounties.appeals)} <CI name="arrow" />
                </Link>,
              ] as const,
              [
                <>
                  <CI name="wallet" /> {o.income.earned}
                </>,
                <b key="earned">{n(data.earned30)}</b>,
              ] as const,
            ]}
          />
        </Panel>
      </div>
      <Panel
        title={o.models.title}
        small={
          <Link className="cn-platform-more" href="/admin/model-calls">
            {o.models.callsLink}
          </Link>
        }
      >
        <RecordsTable
          label={t.console.list.tableRegion}
          empty={t.console.list.empty}
          widths={[1, 1.6, 1, 1]}
          head={[t.console.overview.kind, o.models.active, o.models.calls, t.console.overview.cost]}
          rows={data.models.map((row) => [
            o.models.kinds[row.kind],
            <>
              {row.active}
              {row.activePlan && (
                <Subline>
                  {t.admin.models.audiences.plan} · {row.activePlan}
                </Subline>
              )}
              {row.rows.length > 1 && row.rows.map((entry) => <Subline key={entry.model}>{fill(o.models.byModel, { model: entry.model, n: n(entry.calls) })}</Subline>)}
            </>,
            n(row.calls),
            row.calls > 0 && row.cost === null ? (
              <span title={o.models.noPrice}>—</span>
            ) : (
              <>
                {usd(row.cost ?? 0)} {row.unpriced && <Badge tone="warn">{o.models.unpriced}</Badge>}
              </>
            ),
          ])}
        />
      </Panel>
      <Panel
        title={o.recent.title}
        small={
          <Link className="cn-platform-more" href="/admin/audit">
            {o.recent.all}
          </Link>
        }
      >
        <RecordsTable
          label={t.console.list.tableRegion}
          empty={t.console.list.empty}
          widths={[1, 1, 1.6, 1]}
          head={[o.recent.columns.time, o.recent.columns.administrator, o.recent.columns.action, o.recent.columns.target]}
          rows={data.recent.map((row) => [
            shortTime(row.createdAt),
            row.administrator ?? t.consoleRees.audit.system,
            <Link key="action" className="cn-platform-plain" href={`/admin/audit/${row.id}?from=${encodeURIComponent('/admin/overview')}`}>
              {actionLabel(t, row.action)}
            </Link>,
            row.target ?? '—',
          ])}
        />
      </Panel>
    </ConsolePage>
  );
}
