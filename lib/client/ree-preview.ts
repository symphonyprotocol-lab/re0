'use client';

import { useEffect, useState } from 'react';
import type { PublicRee } from '@/lib/services/public-rees';

type PreviewFields = Pick<PublicRee, 'name' | 'description' | 'avatarBlob' | 'color' | 'category' | 'tags' | 'sampleQuestions'> & {
  queryFee: number | null;
};
/** Whose Ree it is. Everything kept here belongs to both: another account, or another Ree, never gets it. */
type ReeIdentity = Pick<PublicRee, 'id' | 'ownerId'>;
/** A picked file, a saved cover's pathname, or none. */
type Cover = File | string | null;
type Draft = { ree: ReeIdentity; fields: PreviewFields; cover: Cover; at: number };
export type PreviewDraft = { fields: PreviewFields; coverSrc: string | null };

/*
 * Unsaved settings, only in this tab's memory: never in the address,
 * storage or a request. 预览 opens by client-side navigation, so the memory
 * is still there; a reload or a new tab has none. The address carries only
 * a random id. (A `blob:` URL cannot carry them: reading one is a `fetch`,
 * which the Content-Security-Policy refuses.)
 */
const DRAFT_MS = 15 * 60_000;
const MAX_REES = 5;
/** What each preview shows, by its id: the last one of each Ree. */
const previews = new Map<string, Draft>();
/** Each Ree's form, for the way back to its settings. */
const kept = new Map<string, { ree: ReeIdentity; draft: unknown }>();

const same = (a: ReeIdentity, b: ReeIdentity) => a.id === b.id && a.ownerId === b.ownerId;

/** Another account is signed in: nothing of the last one's stays. */
function forgetOthers(ownerId: string): void {
  for (const [id, draft] of previews) if (draft.ree.ownerId !== ownerId) previews.delete(id);
  for (const [id, entry] of kept) if (entry.ree.ownerId !== ownerId) kept.delete(id);
}

function trim(map: Map<string, unknown>): void {
  while (map.size > MAX_REES) map.delete(map.keys().next().value!);
}

/** All of it: signing out. */
export function forgetReePreviews(): void {
  previews.clear();
  kept.clear();
}

let listening = false;
/* Signing out is a form post that leaves the page, which a browser may keep for its back button, memory and all. */
function listenForSignOut(): void {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  document.addEventListener(
    'submit',
    (event) => {
      const form = event.target as HTMLFormElement;
      if (form.getAttribute?.('action') === '/api/auth/logout') forgetReePreviews();
    },
    true,
  );
}

/** Keeps what the preview shows and answers its address. It replaces this Ree's last one; a preview already open keeps what it read. */
export function reePreviewHref(ree: ReeIdentity, fields: PreviewFields, cover: Cover, now = Date.now()): string {
  listenForSignOut();
  forgetOthers(ree.ownerId);
  for (const [id, draft] of previews) if (same(draft.ree, ree)) previews.delete(id);
  const id = crypto.randomUUID();
  previews.set(id, { ree: { id: ree.id, ownerId: ree.ownerId }, fields, cover, at: now });
  trim(previews);
  return `/rees/${ree.id}/preview?draft=${id}`;
}

/**
 * What a preview shows, or null for one that is missing, too old, or of
 * another account or Ree. A picked cover gets an object URL of its own:
 * `close` releases it, so call it when the preview goes.
 */
export function openPreviewDraft(draftId: string, ree: ReeIdentity, now = Date.now()): { draft: PreviewDraft; close: () => void } | null {
  forgetOthers(ree.ownerId);
  const found = previews.get(draftId);
  if (!found || !same(found.ree, ree)) return null;
  if (now - found.at > DRAFT_MS) {
    previews.delete(draftId);
    return null;
  }
  const local = found.cover instanceof File ? URL.createObjectURL(found.cover) : null;
  return {
    draft: { fields: found.fields, coverSrc: typeof found.cover === 'string' ? `/media/${found.cover}` : local },
    close: () => {
      if (local) URL.revokeObjectURL(local);
    },
  };
}

export function keepSettingsDraft<T>(ree: ReeIdentity, draft: T): void {
  listenForSignOut();
  forgetOthers(ree.ownerId);
  kept.delete(ree.id);
  kept.set(ree.id, { ree: { id: ree.id, ownerId: ree.ownerId }, draft });
  trim(kept);
}

export function keptSettingsDraft<T>(ree: ReeIdentity): T | undefined {
  const entry = kept.get(ree.id);
  return entry && same(entry.ree, ree) ? (entry.draft as T) : undefined;
}

/** The form has it again. Opening it is also how another account is noticed. */
export function dropSettingsDraft(ree: ReeIdentity): void {
  forgetOthers(ree.ownerId);
  if (keptSettingsDraft(ree) !== undefined) kept.delete(ree.id);
}

/** Saved, discarded or deleted: nothing about this Ree is unsaved any more. */
export function forgetReePreview(ree: ReeIdentity): void {
  for (const [id, draft] of previews) if (same(draft.ree, ree)) previews.delete(id);
  dropSettingsDraft(ree);
}

/**
 * The draft a preview's address names, or `'unavailable'`; null until it
 * has been read. It is read in an effect, as the server has none, and
 * again under React Strict Mode: each read has its own cover URL and
 * releases only that. Read for another draft, Ree or account, it is not
 * shown, not even for one render.
 */
export function useReePreviewDraft(draftId: string | undefined, { id, ownerId }: ReeIdentity): PreviewDraft | 'unavailable' | null {
  const key = draftId ? `${draftId}|${id}|${ownerId}` : null;
  const [result, setResult] = useState<{ key: string; value: PreviewDraft | 'unavailable' } | null>(null);
  useEffect(() => {
    if (!draftId || !key) return;
    const opened = openPreviewDraft(draftId, { id, ownerId });
    setResult({ key, value: opened?.draft ?? 'unavailable' });
    return opened?.close;
  }, [draftId, id, ownerId, key]);
  return result && result.key === key ? result.value : null;
}
