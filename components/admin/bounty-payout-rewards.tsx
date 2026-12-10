import type { Messages } from '@/i18n';
import type { Locale } from '@/i18n/locale';
import { fill, formatNumber, formatShortDate } from '@/i18n/format';
import type { PayoutReward } from '@/lib/services/bounty-takedown';
import { Badge } from '@/components/ui/kit/parts';
import { Fine, Panel, RowTitle } from '@/components/ui/kit/records';
import { bountyTitle } from '@/components/admin/bounty-kit';
import { DuplicateClawback } from '@/components/admin/bounty-review-actions';

/**
 * 悬赏奖励 on a payout record (docs/design/bounties.md §5.2, §5.4 B; not in
 * the mock-up, built from the kit): the bounty rewards the request draws
 * on, and, while it is still open, 重复领奖，扣回… for each.
 */
export function BountyRewardsCard({ t, locale, rewards, open }: { t: Messages; locale: Locale; rewards: PayoutReward[]; open: boolean }) {
  const r = t.consoleBountyReview.payoutRewards;
  const n = (value: number) => formatNumber(value, locale);
  const now = Date.now();
  return (
    <Panel title={r.title}>
      <Fine>{r.lede}</Fine>
      <ul className="cn-pay-rewards">
        {rewards.map((reward) => (
          <li key={reward.entryId}>
            <RowTitle sub={fill(r.line, { reward: n(reward.reward), inPayout: n(reward.inPayout), date: reward.awardedAt ? formatShortDate(reward.awardedAt, now, locale) : '—' })}>
              {bountyTitle(reward.title, locale)} · {reward.ree}
            </RowTitle>
            <span className="cn-pay-reward-acts">
              {reward.clawedBack > 0 && <Badge tone="err">{fill(r.clawedBack, { n: n(reward.clawedBack) })}</Badge>}
              {reward.banned && <Badge tone="warn">{r.banned}</Badge>}
              {open && reward.clawedBack === 0 && <DuplicateClawback entryId={reward.entryId} />}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
