/**
 * The console's SQL page (lib/services/admin-sql.ts): its limits and the
 * parts that need no database, shared with the page itself.
 */

/** `read` runs in a read-only transaction that is always rolled back; `write` commits, after a fresh TOTP code. */
export const SQL_MODES = ['read', 'write'] as const;
export type SqlMode = (typeof SQL_MODES)[number];

export const SQL_CONSOLE_LIMITS = {
  /** The statement's `statement_timeout`, and the whole run's budget for reading its rows. */
  timeoutMs: 10_000,
  /** How long it waits for a lock before giving up (`lock_timeout`). */
  lockTimeoutMs: 5_000,
  /** Rows shown at most; more are read only to know there were more. */
  maxRows: 1_000,
  /** Characters of cell text shown at most, all rows together (about 5 MB). */
  maxChars: 5_000_000,
  /** The longest statement accepted. */
  maxSqlChars: 50_000,
  /** Runs at once in one server process; more wait for none of them and are refused. */
  concurrent: 2,
  /** Wrong TOTP codes for writes per administrator in `windowSeconds`. */
  totpFailures: 5,
  totpWindowSeconds: 15 * 60,
} as const;

export function isSqlMode(value: unknown): value is SqlMode {
  return typeof value === 'string' && (SQL_MODES as readonly string[]).includes(value);
}

/**
 * The statement as it runs: trimmed, without the semicolons after it, so it
 * can follow `DECLARE … CURSOR FOR`. Empty if nothing is left. A second
 * statement is not looked for here: Postgres refuses one in a single
 * extended-protocol query.
 */
export function normaliseSql(text: string): string {
  return text.trim().replace(/[\s;]+$/u, '');
}

/** What a result shows of the rows it read; `truncated` says why it stopped short. */
export interface SqlRows {
  rows: (string | null)[][];
  truncated: 'rows' | 'size' | null;
}

/**
 * Rows as Postgres printed them (text format, so nothing is reinterpreted),
 * cut at `maxRows` and at `maxChars` of cell text. A row that would pass the
 * size limit is left out whole, so no cell is cut.
 */
export function capRows(read: readonly (readonly (string | null)[])[], limits: { maxRows: number; maxChars: number } = SQL_CONSOLE_LIMITS): SqlRows {
  const rows: (string | null)[][] = [];
  let chars = 0;
  for (const row of read) {
    if (rows.length >= limits.maxRows) return { rows, truncated: 'rows' };
    const size = row.reduce((sum, cell) => sum + (cell?.length ?? 0), 0);
    if (chars + size > limits.maxChars) return { rows, truncated: 'size' };
    chars += size;
    rows.push([...row]);
  }
  return { rows, truncated: null };
}

/** A failed statement's SQLSTATE that means it ran out of time, waiting for a lock included. */
export function isTimeout(code: string | null | undefined): boolean {
  return code === '57014' || code === '55P03';
}
