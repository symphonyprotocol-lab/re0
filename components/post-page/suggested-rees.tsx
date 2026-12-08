'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { SuggestedRee } from '@/lib/domain/post';
import { answerRee } from '@/components/content/answer';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Button, ReeMarkAvatar, SkeletonRow } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';

/*
 * "这些 Ree 可能知道" (v48 `.qa-guide`'s rows and the rail under it): the
 * Rees the search finds for the author's own unanswered post. Asked for
 * once per post and page and shared by the guide and the rail: the search
 * embeds the question, which costs a model call.
 */

type Suggested = { state: 'loading' | 'ready' | 'failed'; rees: SuggestedRee[] };

const LOADING: Suggested = { state: 'loading', rees: [] };
const entries = new Map<string, Suggested>();
const listeners = new Map<string, Set<() => void>>();

function put(postId: string, entry: Suggested) {
  entries.set(postId, entry);
  for (const listener of listeners.get(postId) ?? []) listener();
}

function load(postId: string) {
  put(postId, LOADING);
  fetch(`/api/posts/${postId}/suggested-rees`, { headers: { accept: 'application/json' } })
    .then(async (response) => {
      /* No longer an unanswered post of theirs (a Ree answered meanwhile): nothing to suggest. */
      if (response.status === 404) return put(postId, { state: 'ready', rees: [] });
      if (!response.ok) throw new Error(String(response.status));
      const reply = (await response.json()) as { rees?: SuggestedRee[] };
      put(postId, { state: 'ready', rees: reply.rees ?? [] });
    })
    .catch(() => put(postId, { state: 'failed', rees: [] }));
}

/** The suggestions for this post, loaded once (`enabled`: only where they are shown); `retry` asks again, `drop` takes one out once it was asked. */
export function useSuggestedRees(postId: string, enabled = true) {
  const subscribe = useCallback(
    (listener: () => void) => {
      const set = listeners.get(postId) ?? new Set();
      set.add(listener);
      listeners.set(postId, set);
      return () => void set.delete(listener);
    },
    [postId],
  );
  const entry = useSyncExternalStore(subscribe, () => entries.get(postId) ?? LOADING, () => LOADING);
  useEffect(() => {
    if (enabled && !entries.has(postId)) load(postId);
  }, [postId, enabled]);
  return {
    entry,
    retry: () => load(postId),
    drop: (reeId: string) => {
      const current = entries.get(postId);
      if (current) put(postId, { ...current, rees: current.rees.filter((ree) => ree.reeId !== reeId) });
    },
  };
}

/**
 * The guide's rows: each Ree, who made it, and 请它回答 · {price}, which asks
 * it through "请 Ree 回答" (`onAsk`). Rows' shapes while loading; nothing
 * when none was found; a line and 重试 when the search failed.
 */
export function SuggestedRees({ postId, busy, onAsk }: { postId: string; busy: (reeId: string) => boolean; onAsk: (ree: SuggestedRee, asked: () => void) => void }) {
  const { t } = useI18n();
  const { entry, retry, drop } = useSuggestedRees(postId);
  if (entry.state === 'failed') {
    return (
      <p className="ans-guide-label" role="alert">
        {t.postPage.recFailed}{' '}
        <button type="button" className="ui-link" onClick={retry}>
          {t.common.actions.retry}
        </button>
      </p>
    );
  }
  if (entry.state === 'loading') return <SuggestedLoading />;
  return <SuggestedRows rees={entry.rees} busy={busy} onAsk={(ree) => onAsk(ree, () => drop(ree.reeId))} />;
}

/** While the search runs: the label and the shapes of rows, said once for the list. */
function SuggestedLoading() {
  const { t } = useI18n();
  return (
    <div aria-busy="true">
      <p className="ans-guide-label">{t.postPage.recTitle}</p>
      <span className="ui-sr" role="status">
        {t.common.actions.loading}
      </span>
      <SkeletonRow />
      <SkeletonRow />
    </div>
  );
}

/** The rows themselves (v48 `.g-l` and `.qp-row`), under 这些 Ree 可能知道; nothing without any. */
export function SuggestedRows({ rees, busy, onAsk }: { rees: readonly SuggestedRee[]; busy: (reeId: string) => boolean; onAsk: (ree: SuggestedRee) => void }) {
  const { t, locale } = useI18n();
  const w = t.postPage;
  if (rees.length === 0) return null;
  return (
    <>
      <p className="ans-guide-label">{w.recTitle}</p>
      {rees.map((ree) => (
        <div key={ree.reeId} className="postpg-row">
          <ReeMarkAvatar ree={answerRee(ree)} size={36} />
          <span className="postpg-row-n">
            <Link href={`/r/${ree.reeSlug}`}>
              <b>{ree.reeName}</b>
            </Link>
            <small>{ree.ownerName}</small>
          </span>
          <Button look="secondary" small disabled={busy(ree.reeId)} onClick={() => onAsk(ree)}>
            {fill(w.askRee, { n: formatNumber(ree.price, locale) })}
          </Button>
        </div>
      ))}
    </>
  );
}

/** The rail's "这些 Ree 可能知道": the same Rees, with what each costs; rows' shapes while loading, — when there are none. */
export function SuggestedRail({ postId }: { postId: string }) {
  const { t, locale } = useI18n();
  const w = t.postPage;
  const { entry } = useSuggestedRees(postId);
  return (
    <section className="postpg-rel" aria-busy={entry.state === 'loading' || undefined}>
      <h2>{w.recTitle}</h2>
      {entry.state === 'loading' ? (
        <>
          <SkeletonRow />
          <SkeletonRow />
        </>
      ) : entry.rees.length === 0 ? (
        <p className="postpg-rel-none">—</p>
      ) : (
        entry.rees.map((ree) => (
          <Link key={ree.reeId} href={`/r/${ree.reeSlug}`} className="postpg-mini">
            <ReeMarkAvatar ree={answerRee(ree)} size={32} />
            <span>
              <b>{ree.reeName}</b>
              <small>{fill(w.price, { n: formatNumber(ree.price, locale) })}</small>
            </span>
          </Link>
        ))
      )}
    </section>
  );
}
