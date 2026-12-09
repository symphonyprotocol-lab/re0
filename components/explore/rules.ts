/*
 * Explore's decisions apart from how they look (components/explore).
 */

/** The top bar folds to one line past this, and only opens again much nearer the top: folding makes the page shorter, and one number would make it flicker. */
export const FOLD_BELOW = 160;
export const OPEN_ABOVE = 60;

/** Whether the top bar is folded, from whether it was and how far down the page is. */
export function nextFolded(folded: boolean, scrollY: number): boolean {
  return folded ? scrollY >= OPEN_ABOVE : scrollY > FOLD_BELOW;
}
