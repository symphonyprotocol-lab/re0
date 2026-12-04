'use client';

import { useState } from 'react';
import type { HomeCounts, WallItem } from '@/lib/domain/home';
import type { AskOwner } from '@/components/ask/drafts';
import { HomeEarn } from '@/components/home/earn';
import { BubbleWall } from '@/components/home/wall';
import { HomeAsk } from '@/components/home/home-ask';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { StatPills } from '@/components/ui/kit/showcase';
import { useI18n } from '@/i18n/client';
import './home.css';

function Counts({ counts }: { counts: HomeCounts }) {
  const { t } = useI18n();
  const c = t.home.counts;
  const tones = { official: 'c1', shared: 'c2', total: 'coral' } as const;
  return <StatPills label={c.label} items={(['official', 'shared', 'total'] as const).map((key) => ({ key, value: counts[key], label: c[key][0], short: c[key][1], title: c.titles[key], tone: tones[key] }))} />;
}

/**
 * 首页's first screen (v45-v47): the counts, one line, the box, real
 * questions to start from and the two ways to earn, over the bubble wall.
 * `counts` is null when they could not be read; then they are left out.
 * `payoutMin` is the payout minimum in dollars, null when it could not be read.
 */
export function HomeHero({ counts, wall, samples, owner, payoutMin }: { counts: HomeCounts | null; wall: WallItem[]; samples: string[]; owner: AskOwner; payoutMin: string | null }) {
  const { t, locale } = useI18n();
  const h = t.home;
  const [paused, setPaused] = useState(false);
  return (
    <section className="front-hero" aria-labelledby="front-lede">
      <BubbleWall items={wall} locale={locale} paused={paused} />
      <div className="front-mid">
        {counts && <Counts counts={counts} />}
        <h1 id="front-lede" className="ui-lede front-lede">
          {h.lede}
          <em>{h.ledeEm}</em>
          {h.ledeEnd}
        </h1>
        <HomeAsk samples={samples} owner={owner} paused={paused} idle={<HomeEarn signedIn={owner !== null} payoutMin={payoutMin} />} />
      </div>
      <div className="front-foot">
        {/* Nothing moves under reduced motion, so there is nothing to pause (home.css). */}
        <button type="button" className="front-pause" onClick={() => setPaused((value) => !value)}>
          <Icon name={paused ? 'play' : 'stop'} className="" />
          {paused ? h.resume : h.pause}
        </button>
        <Link href="/legal/privacy">{t.ui.footer.privacy}</Link>
        <Link href="/legal/terms">{t.ui.footer.terms}</Link>
      </div>
    </section>
  );
}
