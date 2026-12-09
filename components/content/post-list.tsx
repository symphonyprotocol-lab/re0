'use client';

import type { ReactNode, RefObject } from 'react';
import type { FeedTab, PostPage, PostView } from '@/lib/domain/post';
import { PostCard } from '@/components/content/post-card';
import { useMore } from '@/components/content/use-more';
import { Button, Loading, SkeletonCard } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import './post.css';

/**
 * The end of a list that loads as it scrolls: loading, failed with 重试,
 * 加载更多 where the browser cannot tell that the end is near, and, once
 * the list has grown, that there is no more.
 */
export function ListFoot({ sentinel, observing, more, loading, failed, onMore, skeleton = false, labels }: {
  sentinel: RefObject<HTMLDivElement | null>;
  observing: boolean;
  more: boolean;
  loading: boolean;
  failed: boolean;
  onMore: () => void;
  /** Loading shows a post's skeleton above the words (v48 ree-more), not a spinner. */
  skeleton?: boolean;
  /** `end` null: say nothing at the end. */
  labels: { more: string; loading: string; failed: string; end: string | null };
}) {
  const { t } = useI18n();
  return (
    <div ref={sentinel} className="list-foot">
      {!more ? (
        labels.end && <p className="ui-small">{labels.end}</p>
      ) : failed ? (
        <>
          <p role="alert">{labels.failed}</p>
          <Button look="white" small onClick={onMore}>
            {t.common.actions.retry}
          </Button>
        </>
      ) : loading ? (
        skeleton ? (
          <>
            <div aria-busy="true">
              <SkeletonCard kind="post" />
            </div>
            <p role="status">{labels.loading}</p>
          </>
        ) : (
          <Loading>{labels.loading}</Loading>
        )
      ) : (
        !observing && (
          <Button look="white" small onClick={onMore}>
            {labels.more}
          </Button>
        )
      )}
    </div>
  );
}

/**
 * Posts from the feed's API: the first page from the server, the rest as it
 * scrolls. `q` searches them, `channel` is one channel's, `quotes` are the
 * ones quoting that post. `empty` shows when there are none. For another
 * tab, search or channel, give it a new `key`.
 */
export function PostList({ tab, q = null, quotes = null, channel = null, initial, now, signedIn, empty = null }: {
  tab: FeedTab;
  q?: string | null;
  quotes?: string | null;
  channel?: string | null;
  initial: PostPage;
  now: number;
  signedIn: boolean;
  empty?: ReactNode;
}) {
  const { t } = useI18n();
  const h = t.posts.home;
  const { page, foot } = useMore<PostView>(
    initial,
    async (cursor) => {
      const params = new URLSearchParams({ tab, cursor, ...(q && { q }), ...(quotes && { quotes }), ...(channel && { channel }) });
      const response = await fetch(`/api/posts?${params}`, { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(String(response.status));
      return (await response.json()) as PostPage;
    },
    (post) => post.id,
  );
  if (page.items.length === 0) return <>{empty}</>;
  return (
    <div className="post-list" aria-busy={foot.loading || undefined}>
      {page.items.map((post) => (
        <PostCard key={post.id} post={post} now={now} signedIn={signedIn} />
      ))}
      <ListFoot {...foot} labels={{ more: h.more, loading: h.loading, failed: h.loadError, end: foot.grew ? h.end : null }} />
    </div>
  );
}
