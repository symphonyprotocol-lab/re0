'use client';

import type { PostView } from '@/lib/domain/post';
import { PostCard } from '@/components/content/post-card';
import { Pagination } from '@/components/ui/kit/choices';
import { useI18n } from '@/i18n/client';

/** 我的帖子's cards, as their author sees them, and 上一页 / 下一页 when there is more than one page. */
export function MyPostsList({ posts, now, trash, page, pages, hrefs }: {
  posts: PostView[];
  now: number;
  trash: boolean;
  page: number;
  pages: number;
  hrefs: { previous: string | null; next: string | null };
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="acct-list">
        {posts.map((post) => (
          <PostCard key={post.id} post={post} now={now} signedIn mine={trash ? 'trash' : true} />
        ))}
      </div>
      {pages > 1 && <Pagination look="text" page={page} pages={pages} hrefs={hrefs} label={t.common.nav.myPosts} />}
    </>
  );
}
