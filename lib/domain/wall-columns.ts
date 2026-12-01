/** With fewer than this the wall does not repeat them to fill itself; it adds plain bubbles instead. */
export const WALL_FULL = 12;

/** How many columns the wall has and how many bubbles are in each. */
export const WALL_COLUMNS = 6;
export const WALL_ROWS = 8;

/**
 * The wall's columns. With `WALL_FULL` questions or more they repeat in
 * different places until every column is full, and the columns move.
 * With fewer, each is shown once, and the rest is plain shapes (null).
 */
export function wallColumns<T>(items: readonly T[]): { moves: boolean; columns: (T | null)[][] } {
  const moves = items.length >= WALL_FULL;
  const columns = Array.from({ length: WALL_COLUMNS }, (_, column) =>
    Array.from({ length: WALL_ROWS }, (_, row) => (moves ? items[(column * 5 + row) % items.length]! : (items[row * WALL_COLUMNS + column] ?? null))),
  );
  return { moves, columns };
}
