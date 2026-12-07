'use client';

import { EARNED_MATURITY_DAYS, QUERY_FEE } from '@/lib/constants';
import { FeatureCard, SectionTitle } from '@/components/ui/kit/showcase';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatShortDate } from '@/i18n/format';
import type { PublicBountyCard } from '@/lib/services/bounties';
import { textIn } from '@/components/bounties/words';

/** 首页's bounty card's facts (O13): how many are live, and the one it names. */
export interface HomeBounty {
  live: number;
  featured: PublicBountyCard | null;
}

/**
 * 首页's two ways to earn (v47), under the examples while nothing is typed.
 *
 * The bounty card says how many bounties are live and names one -- the
 * featured one, else the live one that ends first (`homeBounty`) -- and
 * opens /bounties; with none live it has neither. The fee card
 * states the code's rules -- the fee range (`QUERY_FEE`), the days before a
 * payout may draw on a fee (`EARNED_MATURITY_DAYS`) and the console's payout
 * minimum (`payoutMin`, already in dollars; null when it could not be read).
 * A visitor opens the pricing page's answer on withdrawing earnings, a
 * signed-in user a new Ree. The cards are the kit's `FeatureCard`.
 */
export function HomeEarn({ signedIn, payoutMin, bounty = null, now = 0 }: { signedIn: boolean; payoutMin: string | null; bounty?: HomeBounty | null; now?: number }) {
  const { t, locale } = useI18n();
  const e = t.home.earn;
  const n = (value: number) => formatNumber(value, locale);
  const days = n(EARNED_MATURITY_DAYS);
  const featured = bounty?.featured ?? null;
  const named = featured && (
    <>
      <b>{textIn(featured.title, locale)}</b>
      {' · '}
      {fill(featured.placesLeft > 0 ? e.bounty.featured : e.bounty.featuredFull, { reward: n(featured.rewardCredits), left: n(featured.placesLeft), date: formatShortDate(featured.deadlineAt, now || Date.now(), locale) })}
    </>
  );
  return (
    <section className="front-earn" aria-labelledby="front-earn-title">
      <SectionTitle id="front-earn-title" icon="coins">
        {e.title}
      </SectionTitle>
      <div className="front-earn-cards">
        <FeatureCard icon="trophy" title={e.bounty.title} tag={bounty && bounty.live > 0 ? fill(e.bounty.tag, { n: n(bounty.live) }) : undefined} note={named || undefined} noteIcon="sparkle" link={{ href: '/bounties', label: e.bounty.go }}>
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
