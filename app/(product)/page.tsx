import { currentUser } from '@/lib/http/session';
import { homeCounts, homeWall } from '@/lib/services/home';
import { sitePayoutMinimum } from '@/lib/services/payout-minimum';
import { homeBounty, type PublicBountyCard } from '@/lib/services/bounties';
import { formatCreditsUsdInText } from '@/lib/domain/payouts';
import { sampleQuestions } from '@/lib/domain/home';
import { homeMetadata } from '@/lib/home-metadata';
import { siteJsonLd } from '@/lib/seo';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { HomeHero } from '@/components/home/hero';
import { JsonLd } from '@/components/site/json-ld';
import { UI_ROOT } from '@/components/ui/kit/root';

/** The site's front page: its title, description, canonical `/` and the site's structured data. */
export const generateMetadata = homeMetadata;

/**
 * `/` -- 首页 (components/home): one box to ask in, over the bubble wall,
 * and nothing under it but the footer. The posts feeds, channels and post
 * search are Explore's 帖子 tab; their old addresses here (`?tab=`, `?q=`)
 * go there (`movedPostsPath`, in the middleware).
 *
 * The whole page is in the first response: its reads are a kept count,
 * a look-up by id, the payout minimum's one row and the bounty card's two.
 */
export default async function Page() {
  const [user, { t, locale }, counts, payoutMin, bounty] = await Promise.all([currentUser(), serverMessages(), homeCounts(), payoutMinimum(), bountyCard()]);
  const wall = await homeWall(locale);
  return (
    <I18nScope t={t} locale={locale} names={['bounties.feeValue', 'bounties.gap', 'bounties.gapAdj', 'bounties.placesLeft', 'home']}>
      <>
        <JsonLd data={siteJsonLd(t.site.seo.description)} />
        <main className={`${UI_ROOT} ui-page`}>
          <HomeHero counts={counts} wall={wall} samples={sampleQuestions(wall)} owner={user?.id ?? null} payoutMin={payoutMin} bounty={bounty} now={Date.now()} />
        </main>
      </>
    </I18nScope>
  );
}

/** The site's payout minimum in dollars for the earning row: one row by its key. Without it the row leaves the amount out. */
async function payoutMinimum(): Promise<string | null> {
  try {
    return formatCreditsUsdInText((await sitePayoutMinimum()).credits);
  } catch (error) {
    console.error('home: payout minimum could not be read', error instanceof Error ? error.message : '');
    return null;
  }
}

/** 首页's bounty card (O13): how many are live and the one it names. Without them the card names none. */
async function bountyCard(): Promise<{ live: number; featured: PublicBountyCard | null } | null> {
  try {
    return await homeBounty();
  } catch (error) {
    console.error('home: bounties could not be read', error instanceof Error ? error.message : '');
    return null;
  }
}
