import { stripLocale } from '@/i18n/paths';

/**
 * How far a page's "← 返回" may go back in this tab's history, if at all:
 * to the nearest earlier entry that is another page of this site worth
 * returning to. Entries of this same page are passed over: the post window
 * opened and closed on it (`?compose=` pushed, then replaced by the page),
 * the page in the other language (the switch loads a new entry), an anchor
 * on it. Anything else before (a search engine, a shared link, a new tab,
 * a sign-in page) and the link's own href is followed instead, so a reader
 * never leaves the site by pressing it.
 *
 * The browser's Navigation API is what knows the entries before: it lists
 * only this origin's entries next to the current one. A browser without it
 * follows the href.
 */

/** The part of the Navigation API this reads (lib.dom has no types for it in every TypeScript version). */
export interface HistoryLike {
  currentEntry: { index: number } | null;
  entries(): { url: string | null }[];
}

/** Pages a back link never returns to: sign-in (a signed-in reader is sent on from it) and the API. */
const NOT_A_PLACE = /^\/(?:login|api)(?:\/|$)/;

/** A page as far as going back is concerned: its path in any language, its query, no anchor. Null for another site or no address. */
function pageOf(url: string | null | undefined, origin: string): { page: string; compose: boolean; place: boolean } | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== origin) return null;
  const path = stripLocale(parsed.pathname);
  return { page: `${path}${parsed.search}`, compose: parsed.searchParams.has('compose'), place: !NOT_A_PLACE.test(path) };
}

/**
 * How many entries back ← goes in `history` from `current`: the nearest
 * earlier entry that is another page of `origin`, passing over this page's
 * own entries and the post window's (`?compose=`, which would open again).
 * 0 when that entry is sign-in, the API, another site or none: then the
 * link's href.
 */
export function backSteps(history: HistoryLike | null | undefined, current: string, origin: string): number {
  const index = history?.currentEntry?.index ?? -1;
  const here = pageOf(current, origin);
  if (!history || index < 1 || !here) return 0;
  const entries = history.entries();
  for (let at = index - 1; at >= 0; at -= 1) {
    const entry = pageOf(entries[at]?.url, origin);
    if (!entry) return 0;
    if (entry.page === here.page || entry.compose) continue;
    return entry.place ? index - at : 0;
  }
  return 0;
}

type Click = { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean; preventDefault(): void };

/** A plain left click: one with a modifier, another button, or one a handler already took is the link's own (a new tab, a download). */
export function isPlainClick(event: Click): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.defaultPrevented;
}

/**
 * A back link's click: goes back `backSteps` entries in place of following
 * the link, one with `back` (the router's, so the page shows it is on its
 * way) and more with `go`. True when it did; otherwise the link is followed.
 */
export function followBack(event: Click, history: HistoryLike | null, location: { href: string; origin: string }, back: () => void, go: (delta: number) => void): boolean {
  if (!isPlainClick(event)) return false;
  const steps = backSteps(history, location.href, location.origin);
  if (steps < 1) return false;
  event.preventDefault();
  if (steps === 1) back();
  else go(-steps);
  return true;
}

/** This tab's Navigation API, where the browser has one. */
export function tabHistory(): HistoryLike | null {
  return typeof window === 'undefined' ? null : ((window as unknown as { navigation?: HistoryLike }).navigation ?? null);
}
