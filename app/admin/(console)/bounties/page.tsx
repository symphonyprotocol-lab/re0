import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { requireAdministrator } from '@/lib/http/admin';
import { bountyFigures, listBounties } from '@/lib/services/admin-bounties';
import { reviewCounts } from '@/lib/services/bounty-review';
import { deadlineDay } from '@/lib/domain/bounty';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatNumber } from '@/i18n/format';
import { PageHead, RecordsTable, SummaryCards } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { CI } from '@/components/admin/console-icon';
import { Badge, buttonClass } from '@/components/ui/kit/parts';
import { RowTitle } from '@/components/ui/kit/records';
import { BOUNTY_STATUS_TONES, BountyTabs, deadlineLabel } from '@/components/admin/bounty-kit';
import { BountyRowActions } from '@/components/admin/bounty-actions';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleBounties.title };
}

/**
 * `/admin/bounties` (the mockup's 管理后台 · 悬赏, admin-list;
 * docs/design/bounties.md §9): the figures, then every bounty with its
 * actions. Trial runs are not counted anywhere here.
 */
export default async function BountiesPage() {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const b = t.consoleBounties;
  const [rows, figures, counts] = await Promise.all([listBounties(administrator), bountyFigures(administrator), reviewCounts()]);
  const n = (value: number) => formatNumber(value, locale);
  const now = Date.now();
  return (
    <I18nScope t={t} locale={locale} names={['consoleBounties']}>
      <ConsolePage>
        <BountyTabs t={t} counts={counts} />
        <PageHead
          title={b.title}
          lede={b.lede}
          actions={
            <>
              <Link className={buttonClass('secondary', { small: true })} href="/admin/bounties/settings">
                <CI name="settings" />
                {b.settingsLink}
              </Link>
              <Link className={buttonClass('primary', { small: true })} href="/admin/bounties/new">
                <CI name="plus" />
                {b.create}
              </Link>
            </>
          }
        />
        <SummaryCards
          items={[
            { label: b.figures.live, value: n(figures.live) },
            { label: b.figures.runs, value: n(figures.runsThisMonth) },
            { label: b.figures.fees, value: n(figures.runFees) },
            { label: b.figures.paid, value: n(figures.rewardsPaid) },
          ]}
        />
        <RecordsTable
          t={t}
          label={b.title}
          empty={b.empty}
          actions
          widths={[2.2, 0.9, 1, 0.8, 0.9, 0.8, 1.8]}
          head={[b.columns.bounty, b.columns.status, b.columns.rewardFee, b.columns.places, b.columns.entries, b.columns.ends, '']}
          rows={rows.map((row) => {
            const title = row.title[locale] || row.title[locale === 'zh' ? 'en' : 'zh'] || b.untitled;
            return [
              <RowTitle key="title" sub={fill(b.questionsCount, { subject: b.subjects[row.subject], n: row.questions })}>
                {title}
              </RowTitle>,
              <span key="status" className="cn-bt-status">
                <Badge tone={BOUNTY_STATUS_TONES[row.status]}>{b.statuses[row.status]}</Badge>
                {row.featured && <Badge tone="info">{b.featured}</Badge>}
              </span>,
              `${n(row.rewardCredits)} / ${n(row.runFeeCredits)}`,
              `${n(row.slotsTaken)} / ${n(row.maxWinners)}`,
              row.status === 'draft' ? '—' : `${n(row.entries)} / ${n(row.runs)}`,
              row.status === 'draft' ? '—' : deadlineLabel(deadlineDay(row.deadlineAt), locale, now),
              <BountyRowActions key="actions" id={row.id} status={row.status} revision={row.revision} featured={row.featured} title={title} />,
            ];
          })}
        />
      </ConsolePage>
    </I18nScope>
  );
}
