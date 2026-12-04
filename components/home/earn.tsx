'use client';

import { EARNED_MATURITY_DAYS, QUERY_FEE } from '@/lib/constants';
import { FeatureCard, SectionTitle } from '@/components/ui/kit/showcase';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';

/**
 * 首页's two ways to earn (v46), under the examples while nothing is typed.
 *
 * Bounties are not built yet. Their card is the mock-up's, with 即将上线
 * where it has the number running, and no featured bounty: nothing that
 * needs a real one. It opens /bounties, which says so and gives the rules.
 * The fee card
 * states the code's rules -- the fee range (`QUERY_FEE`), the days before a
 * payout may draw on a fee (`EARNED_MATURITY_DAYS`) and the console's payout
 * minimum (`payoutMin`, already in dollars; null when it could not be read).
 * A visitor opens the pricing page's answer on withdrawing earnings, a
 * signed-in user a new Ree. The cards are the kit's `FeatureCard`.
 */
export function HomeEarn({ signedIn, payoutMin }: { signedIn: boolean; payoutMin: string | null }) {
  const { t, locale } = useI18n();
  const e = t.home.earn;
  const n = (value: number) => formatNumber(value, locale);
  const days = n(EARNED_MATURITY_DAYS);
  return (
    <section className="front-earn" aria-labelledby="front-earn-title">
      <SectionTitle id="front-earn-title" icon="coins">
        {e.title}
      </SectionTitle>
      <div className="front-earn-cards">
        <FeatureCard icon="trophy" title={e.bounty.title} tag={e.bounty.tag} link={{ href: '/bounties', label: e.bounty.go }}>
          {e.bounty.body}
        </FeatureCard>
        <FeatureCard
          icon="coins"
          tone="ok"
          title={e.fee.title}
          tag={e.fee.tag}
          note={payoutMin ? fill(e.payout, { days, usd: payoutMin }) : fill(e.payoutAny, { days })}
          link={{ href: signedIn ? '/rees/new' : '/pricing#faq-q5', label: signedIn ? e.build : e.pricing }}
        >
          {fill(e.fee.body, { min: n(QUERY_FEE.min), max: n(QUERY_FEE.max) })}
        </FeatureCard>
      </div>
    </section>
  );
}
