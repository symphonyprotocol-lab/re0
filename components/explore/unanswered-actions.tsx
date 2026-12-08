'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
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
 * 我的 Ree 能答 (signed in, with a public Ree of one's own, on someone
 * else's post) and 有答案时通知我.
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

/**
 * A busy kit `Button` (or a pick) is disabled, and the focus on it drops to
 * the page. Arm it at the press with where the focus belongs (`find`, read
 * once the press is over and the controls are drawn again); if the focus is
 * still nowhere then, it goes back there.
 */
function useFocusAfter(busy: boolean) {
  const target = useRef<(() => HTMLElement | null) | null>(null);
  useEffect(() => {
    if (busy || !target.current) return;
    const find = target.current;
    target.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    find()?.focus();
  }, [busy]);
  return (find: () => HTMLElement | null) => {
    target.current = find;
  };
}

/** 有答案时通知我: one label (the design's), pressed while following; pressed again, no longer. Signed out, it goes to sign in. Not on one's own post. */
function FollowButton({ post, signedIn, onChange }: { post: PostView; signedIn: boolean; onChange: (following: boolean) => void }) {
  const { t } = useI18n();
  const x = t.explore;
  const toast = useToast();
  const { busy, run } = useOneAtATime();
  const self = useRef<HTMLButtonElement>(null);
  const refocus = useFocusAfter(busy);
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
    const { ok, status, reply } = await send(`/api/posts/${post.id}/follow`, 'POST', { on });
    if (ok) {
      onChange(reply.following === true);
      return toast(reply.following ? x.followed : x.unfollowed);
    }
    toast(followError(status, reply, x) ?? t.common.errors.generic);
  }
  return (
    <Button
      ref={self}
      look="secondary"
      small
      icon="bell"
      className="xpl-follow"
      aria-pressed={post.following}
      busy={busy}
      onClick={() => {
        refocus(() => self.current);
        void run(toggle);
      }}
    >
      {x.follow}
    </Button>
  );
}

/** Why a follow was refused: already answered, or (404) no longer a post to wait on, in the words the panel uses; null for anything else (the generic line). */
export function followError(status: number, reply: Reply, x: { followAnswered: string; mineErrors: { not_found: string } }): string | null {
  if (reply.error === 'answered') return x.followAnswered;
  if (status === 404) return x.mineErrors.not_found;
  return null;
}

const mineId = (postId: string) => `mine-${postId}`;

/** What the panel shows for the Rees' answer: the list, or why there is none (`not_found` for a 404: the post no longer waits for one; `failed`: try again). */
export type MineRees = OfferRee[] | { error: string };

export function mineReply({ ok, status, reply }: { ok: boolean; status: number; reply: Reply }, known: Readonly<Record<string, string>>): MineRees {
  if (ok) return reply.rees ?? [];
  if (status === 404) return { error: 'not_found' };
  return { error: reply.error && reply.error in known ? reply.error : 'failed' };
}

/**
 * 我的 Ree 能答: the reader's public Rees under the card, each with whether
 * it may offer to answer; one picked is offered, and answers once the
 * post's author agrees (they pay, as for any answer to their post). Focus
 * moves into it when it opens and back to `trigger` when it closes.
 */
export function MinePanel({ post, trigger, onClose }: { post: PostView; trigger: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const { t } = useI18n();
  const x = t.explore;
  const toast = useToast();
  const [rees, setRees] = useState<MineRees | null>(null);
  const [tries, setTries] = useState(0);
  const { busy, run } = useOneAtATime();
  const panel = useRef<HTMLDivElement>(null);
  const refocus = useFocusAfter(busy);
  const words: Record<string, string> = x.mineErrors;

  useEffect(() => {
    let live = true;
    setRees(null);
    void send(`/api/posts/${post.id}/my-rees`, 'GET').then((result) => {
      if (live) setRees(mineReply(result, words));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `words` is the locale's, fixed for the page
  }, [post.id, tries]);

  /* Into the panel once its contents are there: the first Ree that may be picked, else the panel itself. */
  useEffect(() => {
    if (rees === null) return;
    const first = panel.current?.querySelector<HTMLButtonElement>('.xpl-mine-pick:not(:disabled)');
    (first ?? panel.current)?.focus();
  }, [rees]);

  function close() {
    onClose();
    trigger.current?.focus();
  }

  async function offer(ree: OfferRee) {
    const { ok, reply } = await send(`/api/posts/${post.id}/my-rees`, 'POST', { reeId: ree.reeId });
    if (ok) {
      close();
      return toast(fill(x.mineSent, { name: ree.reeName }));
    }
    toast(words[reply.error ?? ''] ?? t.common.errors.generic);
    if (reply.error === 'already') setRees((current) => (Array.isArray(current) ? current.map((entry) => (entry.reeId === ree.reeId ? { ...entry, state: 'asked' } : entry)) : current));
  }

  return (
    <div
      ref={panel}
      id={mineId(post.id)}
      role="group"
      tabIndex={-1}
      aria-label={x.mineTitle}
      className="xpl-mine"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        close();
      }}
    >
      <p className="xpl-mine-t">{x.mineTitle}</p>
      <p className="xpl-mine-note">{x.mineNote}</p>
      <MineBody
        rees={rees}
        busy={busy}
        onRetry={() => setTries((count) => count + 1)}
        onOffer={(ree) => {
          /* Refused: back on that Ree, or (asked already now) the next one that may be picked, or the panel. */
          refocus(() => panel.current?.querySelector<HTMLButtonElement>(`.xpl-mine-pick[data-ree="${ree.reeId}"]:not(:disabled)`) ?? panel.current?.querySelector<HTMLButtonElement>('.xpl-mine-pick:not(:disabled)') ?? panel.current ?? null);
          void run(() => offer(ree));
        }}
      />
    </div>
  );
}

/** The panel's list, or why there is none: loading, a reason (`MineRees`), 重试 after a failure, or no public Rees yet. */
export function MineBody({ rees, busy, onRetry, onOffer }: { rees: MineRees | null; busy: boolean; onRetry: () => void; onOffer: (ree: OfferRee) => void }) {
  const { t } = useI18n();
  const x = t.explore;
  const words: Record<string, string> = x.mineErrors;
  return (
    <>
      {rees === null ? (
        <Loading>{t.common.actions.loading}</Loading>
      ) : !Array.isArray(rees) ? (
        rees.error === 'failed' ? (
          <p role="alert">
            {t.common.errors.generic}{' '}
            <Button look="white" small onClick={onRetry}>
              {t.common.actions.retry}
            </Button>
          </p>
        ) : (
          <p className="xpl-mine-note" role="status">
            {words[rees.error]}
          </p>
        )
      ) : rees.length === 0 ? (
        <p className="xpl-mine-note" role="status">
          {x.mineEmpty}
        </p>
      ) : (
        <div className="xpl-mine-list">
          {rees.map((ree) => (
            <button key={ree.reeId} type="button" className="xpl-mine-pick" data-ree={ree.reeId} disabled={ree.state !== 'ok' || busy} onClick={() => onOffer(ree)}>
              <ReeMarkAvatar ree={{ id: ree.reeId, name: ree.reeName, avatar: ree.reeAvatar, color: ree.reeColor }} size={26} />
              <span>{ree.reeName}</span>
              <small>{ree.state === 'ok' ? (ree.paid ? x.minePaid : null) : x.mineState[ree.state]}</small>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** The actions of an unanswered card. `hasRees`: the reader has a public Ree of their own. */
export function UnansweredActions({ post, signedIn, hasRees, onFollow }: { post: PostView; signedIn: boolean; hasRees: boolean; onFollow: (following: boolean) => void }) {
  const { t } = useI18n();
  const x = t.explore;
  const mine = 'mine' in post.author && post.author.mine;
  /* Someone else's post with an author to agree and pay (not RE0's examples or a visitor's question); on their own, the author asks a Ree from the post's page. */
  const offer = signedIn && hasRees && !mine && (post.author.kind === 'user' || post.author.kind === 'hidden');
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="xpl-pc-acts">
      <Link href={signedIn ? '/rees/new' : `/login?returnTo=${encodeURIComponent('/rees/new')}`} rel={signedIn ? undefined : 'nofollow'} className={buttonClass('secondary', { small: true })}>
        <Icon name="plus" className="" />
        {x.buildForIt}
      </Link>
      {offer && (
        <Button ref={trigger} look="secondary" small icon="msg" aria-expanded={open} aria-controls={open ? mineId(post.id) : undefined} onClick={() => setOpen(!open)}>
          {x.myReeCan}
        </Button>
      )}
      {!mine && <FollowButton post={post} signedIn={signedIn} onChange={onFollow} />}
      {offer && open && <MinePanel post={post} trigger={trigger} onClose={() => setOpen(false)} />}
    </div>
  );
}
