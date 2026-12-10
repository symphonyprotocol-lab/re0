'use client';

import { useTransition } from 'react';
import { explorePath } from '@/lib/domain/explore';
import { ExploreBox } from '@/components/explore/explore-box';
import { ExploreHead } from '@/components/explore/explore-head';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { ChipBar } from '@/components/ui/kit/discover';
import { useI18n } from '@/i18n/client';
import './explore.css';

/**
 * The top of Explore's 帖子 (v47): the same box as on Rees (a question goes
 * to the Rees that can answer it), the tabs, and the feed's three orders.
 */
export function PostsTop({ total, tabs }: { total: number | null; tabs: { key: string; href: string; label: string; on: boolean; count: string | null }[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <ExploreHead
      current="posts"
      total={total}
      box={<ExploreBox value="" busy={busy} status={{ kind: 'idle' }} onSearch={(q) => start(() => router.push(explorePath({ q })))} />}
      filters={
        <ChipBar label={t.posts.explore.posts}>
          {tabs.map((tab) => (
            <Link key={tab.key} href={tab.href} className="ui-chip" aria-current={tab.on ? 'page' : undefined}>
              {tab.label}
              {tab.count && <small>{tab.count}</small>}
            </Link>
          ))}
        </ChipBar>
      }
    />
  );
}
