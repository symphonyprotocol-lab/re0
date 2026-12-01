'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { nextFolded } from '@/components/explore/rules';
import { LinkTabs } from '@/components/ui/kit/choices';
import { useI18n } from '@/i18n/client';
import { postsHref } from '@/lib/domain/posts-view';
import './explore.css';

/**
 * Explore's top bar, the same on both tabs: the search, then Rees / 帖子
 * and what filters this one. It sticks to the top and folds as the page
 * scrolls (`nextFolded`). `total`: how many Rees there are.
 */
export function ExploreHead({ current, total, search, filters }: { current: 'rees' | 'posts'; total?: number; search: ReactNode; filters: ReactNode }) {
  const { t } = useI18n();
  const x = t.explore;
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    const follow = () => setFolded((before) => nextFolded(before, window.scrollY));
    follow();
    window.addEventListener('scroll', follow, { passive: true });
    return () => window.removeEventListener('scroll', follow);
  }, []);
  return (
    <div className={`ui-sticky xpl-head${folded ? ' is-stuck' : ''}`}>
      <div className="xpl-search">{search}</div>
      <div className="xpl-row">
        <LinkTabs
          label={x.tabs}
          toTop
          items={[
            { href: '/explore', label: t.posts.explore.rees, current: current === 'rees', count: total },
            { href: postsHref('for_you'), label: t.posts.explore.posts, current: current === 'posts' },
          ]}
        />
        <div className="xpl-filters">{filters}</div>
      </div>
    </div>
  );
}
