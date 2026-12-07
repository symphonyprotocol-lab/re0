'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { nextFolded } from '@/components/explore/rules';
import { LinkTabs } from '@/components/ui/kit/choices';
import { useI18n } from '@/i18n/client';
import { postsHref } from '@/lib/domain/posts-view';
import './explore.css';

/** Where 悬赏 lives. Until bounties exist it is a page that says they are coming. */
export const BOUNTIES_HREF = '/bounties';

/**
 * Explore's top (v47): the box, then Rees / 帖子 / 悬赏 and what filters
 * this tab. It sticks to the top and folds as the page scrolls
 * (`nextFolded`). `total`: how many Rees there are.
 */
export function ExploreHead({ current, total, box, filters }: { current: 'rees' | 'posts'; total: number | null; box: ReactNode; filters?: ReactNode }) {
  const { t } = useI18n();
  const x = t.explore;
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    const follow = () => setFolded((before) => nextFolded(before, window.scrollY));
    follow();
    window.addEventListener('scroll', follow, { passive: true });
    return () => window.removeEventListener('scroll', follow);
  }, []);
  const tabs = [
    { href: '/explore', label: t.posts.explore.rees, count: total ?? undefined, current: current === 'rees' },
    { href: postsHref('for_you'), label: t.posts.explore.posts, current: current === 'posts' },
    { href: BOUNTIES_HREF, label: x.bounties, current: false },
  ];
  return (
    <div className={`ui-sticky xpl-stick${folded ? ' is-stuck' : ''}`}>
      <div className="xpl-search">{box}</div>
      <div className="xpl-row">
        <div className="xpl-tabs">
          <LinkTabs label={x.tabs} items={tabs} toTop />
        </div>
        {filters && <div className="xpl-fbar">{filters}</div>}
      </div>
    </div>
  );
}
