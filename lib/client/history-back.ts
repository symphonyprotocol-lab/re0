/**
 * Whether a page's "← 返回" may simply go back in this tab's history: only
 * when the entry before this one is a page of this site that is worth
 * returning to. Anything else (a search engine, a shared link, a new tab,
 * a sign-in page, the post window's own address) and the link's own href is
 * followed instead, so a visitor never leaves the site by pressing it.
 *
 * The browser's Navigation API is what knows the entry before: it lists
 * only this origin's entries next to the current one. A browser without it
 * follows the href.
 */

/** The part of the Navigation API this reads (lib.dom has no types for it in every TypeScript version). */
export interface HistoryLike {
  currentEntry: { index: number } | null;
  entries(): { url: string | null }[];
}

/** Pages a back link never returns to: sign-in (a signed-in reader is sent on from it) and the API. */
const NOT_A_PLACE = /^(?:\/(?:en|zh))?\/(?:login|api)(?:\/|$)/;

/** Whether `url` is a page of `origin` to go back to: not sign-in, and not the post window (`?compose=`), which would open again. */
export function isPlaceToReturnTo(url: string, origin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.origin === origin && !NOT_A_PLACE.test(parsed.pathname) && !parsed.searchParams.has('compose');
}

/** Whether going back in `history` lands on a page of `origin` (isPlaceToReturnTo); false without the Navigation API. */
export function canGoBackInSite(history: HistoryLike | null | undefined, origin: string): boolean {
  const index = history?.currentEntry?.index ?? -1;
  if (!history || index < 1) return false;
  const previous = history.entries()[index - 1]?.url;
  return typeof previous === 'string' && isPlaceToReturnTo(previous, origin);
}

/** A plain left click: one with a modifier, another button, or one a handler already took is the link's own (a new tab, a download). */
export function isPlainClick(event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.defaultPrevented;
}

/** This tab's Navigation API, where the browser has one. */
export function tabHistory(): HistoryLike | null {
  return typeof window === 'undefined' ? null : ((window as unknown as { navigation?: HistoryLike }).navigation ?? null);
}
