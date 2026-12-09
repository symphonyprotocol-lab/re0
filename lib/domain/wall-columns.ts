/** How many columns the wall has and how many bubbles are in each. */
export const WALL_COLUMNS = 6;
export const WALL_ROWS = 8;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The wall's columns. With any question at all they repeat until every
 * column is full, and the columns move; plain shapes (null) only when
 * there is none.
 *
 * Each column steps through the questions its own way (another stride,
 * another start), so the columns do not read as one list. Next to each
 * other, two columns try not to show the same one in the same row; in a
 * column, the same one is never twice in a row, nor at the seam where the
 * moving column starts over. With `WALL_ROWS` questions or more, none is
 * twice in a column.
 */
export function wallColumns<T>(items: readonly T[]): { moves: boolean; columns: (T | null)[][] } {
  const count = items.length;
  if (count === 0) return { moves: false, columns: Array.from({ length: WALL_COLUMNS }, () => Array<T | null>(WALL_ROWS).fill(null)) };
  const strides = Array.from({ length: count }, (_, stride) => stride).filter((stride) => stride > 0 && gcd(stride, count) === 1);
  if (strides.length === 0) strides.push(1);
  const order = (offset: number, stride: number) => {
    const at = Array.from({ length: WALL_ROWS }, (_, row) => (offset + row * stride) % count);
    /* The moving column starts over after its last row: not with the same one. */
    if (count > 1 && at[WALL_ROWS - 1] === at[0]) at[WALL_ROWS - 1] = (offset + WALL_ROWS * stride) % count;
    return at;
  };
  const picked: { at: number[]; stride: number }[] = [];
  for (let column = 0; column < WALL_COLUMNS; column++) {
    const left = picked[column - 1];
    let best: { at: number[]; stride: number } | null = null;
    let fewest = Infinity;
    /* This column's own stride first, then the others; a start a little further on each time. */
    for (let s = 0; s < strides.length; s++) {
      const stride = strides[(column + s) % strides.length]!;
      for (let o = 0; o < count; o++) {
        const at = order((column * 5 + o) % count, stride);
        /* Above all, not the same one beside the column on its left; then not a column already there; then not its order. */
        const beside = left ? at.filter((index, row) => index === left.at[row]).length : 0;
        const again = picked.some((earlier) => earlier.at.every((index, row) => index === at[row]));
        const score = beside * 4 + (again ? 2 : 0) + (left?.stride === stride ? 1 : 0);
        if (score < fewest) [best, fewest] = [{ at, stride }, score];
      }
    }
    picked.push(best!);
  }
  return { moves: true, columns: picked.map(({ at }) => at.map((index) => items[index]!)) };
}
