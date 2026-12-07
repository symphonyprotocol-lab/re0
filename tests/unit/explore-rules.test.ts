import { describe, expect, it } from 'vitest';
import { FOLD_BELOW, nextFolded, OPEN_ABOVE } from '@/components/explore/rules';
import { withMore, type Paged } from '@/components/content/use-more';

describe('Explore’s top bar', () => {
  const scroll = (...positions: number[]) => positions.reduce<boolean[]>((seen, y) => [...seen, nextFolded(seen.at(-1) ?? false, y)], []);

  it('folds past one point and opens only well above it', () => {
    expect(scroll(0, 100, FOLD_BELOW, FOLD_BELOW + 1, 120, OPEN_ABOVE, OPEN_ABOVE - 1, 100)).toEqual([false, false, false, true, true, true, false, false]);
  });

  it('does not flicker when folding itself moves the page', () => {
    /* The bar gets up to 90px shorter, so the page may jump back that far. */
    expect(scroll(FOLD_BELOW + 1, FOLD_BELOW + 1 - 90, FOLD_BELOW + 1)).toEqual([true, true, true]);
  });
});

describe('a list that loads more', () => {
  const list = (items: string[], next: string | null): Paged<string> => ({ items, next });
  const add = (current: Paged<string>, cursor: string, more: Paged<string>) => withMore(current, cursor, more, (item) => item);

  it('adds each page after the one it was asked for, to the end', () => {
    const second = add(list(['a', 'b'], '1'), '1', list(['c'], '2'));
    expect(second).toEqual(list(['a', 'b', 'c'], '2'));
    expect(add(second, '2', list(['d'], null))).toEqual(list(['a', 'b', 'c', 'd'], null));
  });

  it('shows an entry that moved between pages once', () => {
    expect(add(list(['a', 'b'], '1'), '1', list(['b', 'c'], null))).toEqual(list(['a', 'b', 'c'], null));
  });

  it('ignores a page that comes late, or twice', () => {
    const moved = list(['a', 'b', 'c'], '2');
    expect(add(moved, '1', list(['b', 'c'], '2'))).toBe(moved);
  });
});
