import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { payoutBoard } from '@/lib/services/bounty-awards';
import { reviewCounts } from '@/lib/services/bounty-review';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatNumber, formatShortDate, formatTodayOrDate } from '@/i18n/format';
import { PageHead, RecordsTable, SummaryCards, personColor, personInitials } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { CI } from '@/components/admin/console-icon';
import { BountyTabs, bountyTitle } from '@/components/admin/bounty-kit';
import { PayoutActions } from '@/components/admin/bounty-review-actions';
import { Badge } from '@/components/ui/kit/parts';
import { Fine, Who } from '@/components/ui/kit/records';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleBountyReview.payouts.title };
}

/**
 * `/admin/bounties/payouts` (the mockup's admin-payout; docs/design/bounties.md
 * §5.2, §9): the confirmed passes waiting for their reward, then the rewards
 * paid this month. 批准发放 pays the reward as withdrawable earned credits
 * (it checks the budget and that the Ree is still public); 暂缓 keeps it
 * waiting with a note. KYC is asked only at withdrawal.
 */
export default async function BountyPayoutsPage() {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const p = t.consoleBountyReview.payouts;
  const [board, counts] = await Promise.all([payoutBoard(administrator), reviewCounts()]);
  const n = (value: number) => formatNumber(value, locale);
  const now = Date.now();
  return (
    <I18nScope t={t} locale={locale} names={['consoleBountyReview', 'consoleBounties']}>
      <ConsolePage>
        <BountyTabs t={t} active="payouts" counts={counts} />
        <PageHead title={p.title} lede={p.lede} />
        <SummaryCards
          items={[
            { label: p.toApprove, value: n(board.toApprove) },
            { label: p.paidThisMonth, value: n(board.paidThisMonth) },
            ...board.budgets.slice(0, 2).map((budget) => ({ label: fill(p.budget, { bounty: bountyTitle(budget.title, locale) }), value: `${n(budget.awarded)} / ${n(budget.budget)}` })),
          ]}
        />
        <RecordsTable
          t={t}
          label={p.title}
          empty={p.empty}
          actions
          widths={[1.4, 1.6, 0.8, 0.8, 1, 1.4]}
          head={[p.columns.user, p.columns.bounty, p.columns.amount, p.columns.kyc, p.columns.reviewed, p.columns.actions]}
          rows={board.items.map((item) => [
            <Who key="who" initials={personInitials(item.user.name)} color={personColor(item.user.id)} name={item.user.name} />,
            bountyTitle(item.title, locale),
            <b key="amount">{n(item.reward)}</b>,
            <Badge key="kyc" tone={item.kyc === 'verified' ? 'ok' : 'warn'}>
              {p.kyc[item.kyc]}
            </Badge>,
            <span key="reviewed" className="cn-pay-reviewed">
              {item.status === 'awarded'
                ? fill(p.paidOn, { date: item.at ? formatShortDate(item.at, now, locale) : '—' })
                : fill(p.reviewedBy, { name: item.by ?? '—', date: item.at ? formatTodayOrDate(item.at, now, locale) : '—' })}
              {item.holdNote && <small>{fill(p.held, { note: item.holdNote })}</small>}
            </span>,
            item.status === 'awarded' ? (
              <Badge key="paid">
                <CI name="check" /> {p.paid}
              </Badge>
            ) : (
              <PayoutActions key="actions" entryId={item.entryId} held={item.holdNote !== null} />
            ),
          ])}
        />
        <Fine>{p.fine}</Fine>
      </ConsolePage>
    </I18nScope>
  );
}
