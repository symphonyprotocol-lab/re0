'use client';

import { EARNED_MATURITY_DAYS, QUERY_FEE } from '@/lib/constants';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';

/**
 * 首页's two ways to earn (v46), under the examples while nothing is typed.
 *
 * Bounties are not built yet, so their card has the rule and 即将上线 and
 * nothing else: no count, no featured bounty, nothing to open. The fee card
 * states the code's rules -- the fee range (`QUERY_FEE`), the days before a
 * payout may draw on a fee (`EARNED_MATURITY_DAYS`) and the console's payout
 * minimum (`payoutMin`, already in dollars; null when it could not be read).
 * A visitor opens the pricing page's answer on withdrawing earnings, a
 * signed-in user a new Ree. Only the card's own link is a link: the card is
 * pressable through it (home.css), and its name is just the link's words.
 */
export function HomeEarn({ signedIn, payoutMin }: { signedIn: boolean; payoutMin: string | null }) {
  const { t, locale } = useI18n();
  const e = t.home.earn;
  const n = (value: number) => formatNumber(value, locale);
  const days = n(EARNED_MATURITY_DAYS);
  return (
    <section className="front-earn" aria-labelledby="front-earn-title">
      <h2 id="front-earn-title" className="front-earn-title">
        <Icon name="coins" className="" />
        {e.title}
      </h2>
      <div className="front-earn-cards">
        <div className="front-ec is-soon">
          <span className="front-ec-icon">
            <Icon name="trophy" className="" />
          </span>
          <span className="front-ec-body">
            <span className="front-ec-head">
              <b>{e.bounty.title}</b>
              <span className="front-ec-tag">{e.bounty.tag}</span>
            </span>
            <small>{e.bounty.body}</small>
          </span>
        </div>
        <div className="front-ec">
          <span className="front-ec-icon is-fee">
            <Icon name="coins" className="" />
          </span>
          <span className="front-ec-body">
            <span className="front-ec-head">
              <b>{e.fee.title}</b>
              <span className="front-ec-tag">{e.fee.tag}</span>
            </span>
            <small>{fill(e.fee.body, { min: n(QUERY_FEE.min), max: n(QUERY_FEE.max) })}</small>
            <span className="front-ec-note">
              <Icon name="wallet" className="" />
              <span>{payoutMin ? fill(e.payout, { days, usd: payoutMin }) : fill(e.payoutAny, { days })}</span>
            </span>
            <Link href={signedIn ? '/rees/new' : '/pricing#faq-q5'} className="front-ec-go">
              {signedIn ? e.build : e.pricing}
              <Icon name="arrow" className="" />
            </Link>
          </span>
        </div>
      </div>
    </section>
  );
}
