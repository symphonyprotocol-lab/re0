/*
 * Whether a Ree can be shared, and what there is to share, apart from how
 * the window looks (share-button.tsx).
 */

/** Only `public` has a share page. `unpublished`: public, but not published yet. */
export const SHARE_STATES = ['public', 'unpublished', 'private', 'moderated', 'deleted'] as const;
export type ShareState = (typeof SHARE_STATES)[number];

/**
 * A Ree's, from its own fields. It is `public` exactly when `/s/[slug]`
 * opens: public, published, not taken down and not deleted (`publicRee` in
 * lib/services/explore.ts, which decides). Otherwise it is the reason that
 * matters most: its owner can change the last two, not the first two.
 */
export function shareStateOf(ree: {
  isPublic: boolean;
  isPublished: boolean;
  moderatedAt: Date | string | null;
  /** Where deleted Rees are never shown, it can be left out. */
  deletedAt?: Date | string | null;
}): ShareState {
  if (ree.deletedAt) return 'deleted';
  if (ree.moderatedAt) return 'moderated';
  if (!ree.isPublic) return 'private';
  return ree.isPublished ? 'public' : 'unpublished';
}

/** The share page's address, with nothing else in it; null for a Ree that has none. */
export function shareLink(origin: string, slug: string, state: ShareState): string | null {
  return state === 'public' ? `${origin}/s/${slug}` : null;
}

/** A QR code that was drawn (null: it could not be), and the link it is of. */
export interface DrawnQr {
  link: string;
  image: string | null;
}

/** What to show for `link` now: a code drawn for any other link is never shown. */
export function qrFor(link: string | null, drawn: DrawnQr | null): { state: 'none' | 'loading' | 'failed' } | { state: 'ready'; image: string } {
  if (!link) return { state: 'none' };
  if (drawn?.link !== link) return { state: 'loading' };
  return drawn.image ? { state: 'ready', image: drawn.image } : { state: 'failed' };
}

/** Whether the system's sharing really failed: closing it without sharing is not a failure. */
export const shareFailed = (error: unknown) => !(error instanceof Error && error.name === 'AbortError');
