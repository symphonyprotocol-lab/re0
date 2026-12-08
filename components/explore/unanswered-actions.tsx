'use client';

import { useEffect, useState } from 'react';
import type { OfferRee, PostView } from '@/lib/domain/post';
import { useOneAtATime } from '@/components/content/one-at-a-time';
import { postLoginHref } from '@/components/content/post-parts';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Button, buttonClass, Loading, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';

/*
 * v48 `.pc-acts` under an unanswered post in Explore: 建一个讲这个的 Ree,
 * 我的 Ree 能答 (signed in, with a public Ree of one's own) and 有答案时通知我.
 */

type Reply = { error?: string; following?: boolean; state?: string; rees?: OfferRee[] };

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; status: number; reply: Reply }> {
  try {
    const response = await fetch(url, { method, headers: { 'content-type': 'application/json', accept: 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { ok: response.ok, status: response.status, reply: (await response.json().catch(() => ({}))) as Reply };
  } catch {
    return { ok: false, status: 0, reply: {} };
  }
}

/** 有答案时通知我: pressed while following; pressed again, no longer. Signed out, it goes to sign in. Not on one's own post. */
function FollowButton({ post, signedIn, onChange }: { post: PostView; signedIn: boolean; onChange: (following: boolean) => void }) {
  const { t } = useI18n();
  const x = t.explore;
  const toast = useToast();
  const { busy, run } = useOneAtATime();
  if (!signedIn) {
    return (
      <Link rel="nofollow" href={postLoginHref(post.id)} className={buttonClass('secondary', { small: true })}>
        <Icon name="bell" className="" />
        {x.follow}
      </Link>
    );
  }
  async function toggle() {
    const on = !post.following;
    const { ok, reply } = await send(`/api/posts/${post.id}/follow`, 'POST', { on });
    if (ok) {
      onChange(reply.following === true);
      return toast(reply.following ? x.followed : x.unfollowed);
    }
    toast(reply.error === 'answered' ? x.followAnswered : t.common.errors.generic);
  }
  return (
    <Button look="secondary" small icon="bell" aria-pressed={post.following} busy={busy} onClick={() => void run(toggle)}>
      {post.following ? x.following : x.follow}
    </Button>
  );
}

const mineId = (postId: string) => `mine-${postId}`;

/**
 * 我的 Ree 能答: a list of the reader's public Rees under the card, each
 * with whether it may answer; one picked answers the post (the asker pays,
 * as for any answer to their post).
 */
function MinePanel({ post, onClose }: { post: PostView; onClose: () => void }) {
  const { t } = useI18n();
  const x = t.explore;
  const toast = useToast();
  const [rees, setRees] = useState<OfferRee[] | 'failed' | null>(null);
  const [tries, setTries] = useState(0);
  const { busy, run } = useOneAtATime();
  useEffect(() => {
    let live = true;
    setRees(null);
    void send(`/api/posts/${post.id}/my-rees`, 'GET').then(({ ok, status, reply }) => {
      if (!live) return;
      /* The post no longer waits for a Ree: nothing of theirs can answer it. */
      if (status === 404) return setRees([]);
      setRees(ok ? (reply.rees ?? []) : 'failed');
    });
    return () => {
      live = false;
    };
  }, [post.id, tries]);

  async function answer(ree: OfferRee) {
    const { ok, reply } = await send(`/api/posts/${post.id}/my-rees`, 'POST', { reeId: ree.reeId });
    if (ok) {
      onClose();
      return toast(fill(reply.state === 'awaiting' ? x.mineAwaiting : x.mineAnswering, { name: ree.reeName }));
    }
    const words: Record<string, string> = x.mineErrors;
    toast(words[reply.error ?? ''] ?? t.common.errors.generic);
    if (reply.error === 'already') setRees((current) => (Array.isArray(current) ? current.map((entry) => (entry.reeId === ree.reeId ? { ...entry, state: 'asked' } : entry)) : current));
  }

  return (
    <div
      id={mineId(post.id)}
      role="group"
      aria-label={x.mineTitle}
      className="xpl-mine"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onClose();
      }}
    >
      <p className="xpl-mine-t">{x.mineTitle}</p>
      <p className="xpl-mine-note">{x.mineNote}</p>
      {rees === null ? (
        <Loading>{t.common.actions.loading}</Loading>
      ) : rees === 'failed' ? (
        <p role="alert">
          {t.common.errors.generic}{' '}
          <Button look="white" small onClick={() => setTries((count) => count + 1)}>
            {t.common.actions.retry}
          </Button>
        </p>
      ) : rees.length === 0 ? (
        <p className="xpl-mine-note" role="status">
          {x.mineEmpty}
        </p>
      ) : (
        <div className="xpl-mine-list">
          {rees.map((ree) => (
            <button key={ree.reeId} type="button" className="xpl-mine-pick" disabled={ree.state !== 'ok' || busy} onClick={() => void run(() => answer(ree))}>
              <ReeMarkAvatar ree={{ id: ree.reeId, name: ree.reeName, avatar: ree.reeAvatar, color: ree.reeColor }} size={26} />
              <span>{ree.reeName}</span>
              <small>{ree.state === 'ok' ? (ree.paid ? x.minePaid : null) : x.mineState[ree.state]}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The actions of an unanswered card. `hasRees`: the reader has a public Ree of their own. */
export function UnansweredActions({ post, signedIn, hasRees, onFollow }: { post: PostView; signedIn: boolean; hasRees: boolean; onFollow: (following: boolean) => void }) {
  const { t } = useI18n();
  const x = t.explore;
  const mine = 'mine' in post.author && post.author.mine;
  /* Only a post with an author to pay for the answer (not RE0's examples or a visitor's question). */
  const answerable = post.author.kind === 'user' || post.author.kind === 'hidden';
  const offer = signedIn && hasRees && answerable;
  const [open, setOpen] = useState(false);
  return (
    <div className="xpl-pc-acts">
      <Link href={signedIn ? '/rees/new' : `/login?returnTo=${encodeURIComponent('/rees/new')}`} rel={signedIn ? undefined : 'nofollow'} className={buttonClass('secondary', { small: true })}>
        <Icon name="plus" className="" />
        {x.buildForIt}
      </Link>
      {offer && (
        <Button look="secondary" small icon="msg" aria-expanded={open} aria-controls={open ? mineId(post.id) : undefined} onClick={() => setOpen(!open)}>
          {x.myReeCan}
        </Button>
      )}
      {!mine && <FollowButton post={post} signedIn={signedIn} onChange={onFollow} />}
      {offer && open && <MinePanel post={post} onClose={() => setOpen(false)} />}
    </div>
  );
}
