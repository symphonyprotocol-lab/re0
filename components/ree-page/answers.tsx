'use client';

import { useState } from 'react';
import type { PostView } from '@/lib/domain/post';
import { Action, ConfirmAction } from '@/components/content/bits';
import { PostCard } from '@/components/content/post-card';
import { ListFoot } from '@/components/content/post-list';
import { useMore } from '@/components/content/use-more';
import { Badge } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';
import './ree-page.css';

export interface AnsweredPosts {
  items: PostView[];
  total: number;
  next: string | null;
}

export type OwnerAction = 'pin' | 'unpin' | 'hide';

/** The list after its owner's action: one answer is pinned at most, and comes first; a hidden one is gone. */
export function afterOwnerAction(items: readonly PostView[], postId: string, action: OwnerAction): PostView[] {
  if (action === 'hide') return items.filter((post) => post.id !== postId);
  const pinned = (post: PostView) => (action === 'pin' ? post.id === postId : post.id !== postId && Boolean(post.answers[0]?.pinned));
  const next = items.map((post) => ({ ...post, answers: post.answers.map((answer, at) => (at === 0 ? { ...answer, pinned: pinned(post) } : answer)) }));
  return action === 'pin' ? [...next.filter((post) => post.answers[0]?.pinned), ...next.filter((post) => !post.answers[0]?.pinned)] : next;
}

/** The public posts this Ree answered, each with its answer, loading more as it scrolls. Its owner pins one or hides any. */
export function ReeAnswers({ reeId, initial, signedIn, owner, now }: { reeId: string; initial: AnsweredPosts; signedIn: boolean; owner: boolean; now: number }) {
  const { t, locale } = useI18n();
  const q = t.discover.public.qa;
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [hidden, setHidden] = useState(0);
  const { page, setPage, foot } = useMore<PostView>(
    initial,
    async (cursor) => {
      const response = await fetch(`/api/rees/${reeId}/posts?before=${encodeURIComponent(cursor)}`, { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(String(response.status));
      return (await response.json()) as AnsweredPosts;
    },
    (post) => post.id,
  );

  async function act(post: PostView, action: OwnerAction) {
    const answer = post.answers[0];
    if (!answer) return;
    setBusy(post.id);
    try {
      const response = await fetch(`/api/rees/${reeId}/public-qa/${answer.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) });
      if (!response.ok) throw new Error(String(response.status));
      setPage((current) => ({ ...current, items: afterOwnerAction(current.items, post.id, action) }));
      if (action === 'hide') setHidden((before) => before + 1);
      toast(action === 'hide' ? q.hidden : action === 'pin' ? q.pinnedDone : q.unpinnedDone);
    } catch {
      toast(t.common.errors.generic);
    } finally {
      setBusy(null);
    }
  }

  if (page.items.length === 0) return null;
  return (
    <div className="reepg-answers">
      {owner && <p className="reepg-fine">{fill(plural(Math.max(0, initial.total - hidden), t.reePage.answeredCount), { n: formatNumber(Math.max(0, initial.total - hidden), locale) })}</p>}
      <div className="post-list" role="group" aria-label={q.list} aria-busy={foot.loading || undefined}>
        {page.items.map((post) => {
          const pinned = Boolean(post.answers[0]?.pinned);
          return (
            <div key={`${post.id}:${pinned}`} className="reepg-answer">
              {owner && post.answers[0] && (
                <div className="reepg-owner-row">
                  {pinned && <Badge tone="info">{q.pinned}</Badge>}
                  <Action disabled={busy === post.id} onClick={() => void act(post, pinned ? 'unpin' : 'pin')}>
                    {pinned ? q.unpin : q.pin}
                  </Action>
                  <ConfirmAction icon="eyeOff" primary label={q.hide} question={`${q.hide}?`} confirmLabel={q.hideConfirm} disabled={busy === post.id} onConfirm={() => void act(post, 'hide')} />
                </div>
              )}
              <PostCard post={post} now={now} signedIn={signedIn} />
            </div>
          );
        })}
        <ListFoot {...foot} skeleton labels={{ more: q.more, loading: q.loading, failed: q.loadError, end: foot.grew ? q.end : null }} />
      </div>
    </div>
  );
}
