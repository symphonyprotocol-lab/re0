/**
 * The console's SQL page: one statement at a time, on a connection of its
 * own that is closed afterwards, so nothing the statement sets (a role, a
 * search path, a session setting) outlives it.
 *
 * - `read` runs in a READ ONLY transaction that is always rolled back:
 *   Postgres itself refuses any write. A savepoint around the statement
 *   keeps it in a subtransaction, where the transaction cannot be switched
 *   to read-write either.
 * - `write` needs a TOTP code from the administrator's authenticator, spent
 *   on use like a sign-in's (at most five wrong codes in 15 minutes), and
 *   commits together with its audit row: a write that cannot be audited is
 *   rolled back.
 *
 * The statement is sent as one extended-protocol query, which Postgres
 * refuses if it holds more than one. `statement_timeout` and `lock_timeout`
 * bound it. A query is read through a cursor, so at most `maxRows` + 1 rows
 * and about `maxChars` of text are ever fetched; any other statement (a
 * write, EXPLAIN, SHOW) runs as itself and its rows are cut afterwards.
 * Every run, and every refused write, leaves an audit row with the SQL.
 */
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { capRows, isTimeout, normaliseSql, SQL_CONSOLE_LIMITS, isSqlMode, type SqlMode } from '@/lib/domain/sql-console';
import { verifyTotpCounter } from '@/lib/domain/totp';
import { openCredential } from '@/lib/infra/crypto/credentials';
import { currentPool, db, schema } from '@/lib/infra/db';
import { assertConsole, audit, type Administrator } from '@/lib/services/admin';
import { takeRateSlots } from '@/lib/services/rate-limit';

export interface SqlColumn {
  name: string;
  /** Postgres's name for the column's type, such as `uuid` or `timestamp with time zone`. */
  type: string;
}

export interface SqlSuccess {
  ok: true;
  mode: SqlMode;
  /** The command tag's verb (SELECT, UPDATE, EXPLAIN…), or null for an empty statement. */
  command: string | null;
  columns: SqlColumn[];
  /** Every value as Postgres printed it; null is SQL NULL. */
  rows: (string | null)[][];
  /** Rows returned or affected, as Postgres counted them; for a query read through the cursor, the rows read. */
  rowCount: number | null;
  truncated: 'rows' | 'size' | null;
  durationMs: number;
}

export interface SqlFailure {
  ok: false;
  mode: SqlMode;
  error: {
    /** SQLSTATE. */
    code: string | null;
    message: string;
    detail: string | null;
    hint: string | null;
    /** 1-based character in the text as it was sent to the page, when Postgres gives one. */
    position: number | null;
    timeout: boolean;
  };
  durationMs: number;
}

export type SqlOutcome = SqlSuccess | SqlFailure;

/** A run refused before it reached the database. */
export class SqlConsoleError extends Error {
  constructor(
    readonly code: 'invalid_mode' | 'invalid_sql' | 'too_long' | 'totp' | 'too_many_attempts' | 'busy',
    readonly retryAfter?: number,
  ) {
    super(code);
    this.name = 'SqlConsoleError';
  }
}

/** Every value as the text Postgres sent: no dates, numbers or JSON reinterpreted. */
const RAW_TYPES = { getTypeParser: () => (value: string) => value };
const FETCH_BATCH = 250;
const CURSOR = 're0_sql_console';

let running = 0;

/** Only for tests: how many runs this process has in flight. */
export function sqlRunsInFlight(): number {
  return running;
}

interface PgError {
  code?: unknown;
  message?: unknown;
  detail?: unknown;
  hint?: unknown;
  position?: unknown;
}

/** An error Postgres sent (it has a SQLSTATE), not one of the driver or the network. */
function postgresError(error: unknown): error is Error & PgError {
  return error instanceof Error && typeof (error as PgError).code === 'string' && /^[0-9A-Z]{5}$/.test((error as PgError).code as string);
}

interface QueryClient {
  query(config: unknown, values?: unknown[]): Promise<{ command: string | null; rowCount: number | null; rows: unknown[]; fields?: { name: string; dataTypeID: number }[] }>;
  release(destroy?: boolean | Error): void;
}

export async function runConsoleSql(administrator: Administrator, input: { sql?: unknown; mode?: unknown; code?: unknown }, now = new Date()): Promise<SqlOutcome> {
  assertConsole(administrator);
  if (!isSqlMode(input.mode)) throw new SqlConsoleError('invalid_mode');
  const mode = input.mode;
  const typed = typeof input.sql === 'string' ? input.sql : '';
  if (typed.length > SQL_CONSOLE_LIMITS.maxSqlChars) throw new SqlConsoleError('too_long');
  const text = normaliseSql(typed);
  if (!text) throw new SqlConsoleError('invalid_sql');
  const action = mode === 'write' ? 'sql.write' : 'sql.read';

  if (running >= SQL_CONSOLE_LIMITS.concurrent) throw new SqlConsoleError('busy');
  running += 1;
  try {
    if (mode === 'write') await spendCode(administrator, typeof input.code === 'string' ? input.code : '', text, now);
    const leading = typed.length - typed.trimStart().length;
    return await execute(administrator.id, action, mode, text, leading);
  } finally {
    running -= 1;
  }
}

/** A write's TOTP code: throttled per administrator, and spent so it cannot be used again (for a sign-in either). */
async function spendCode(administrator: Administrator, code: string, sql: string, now: Date): Promise<void> {
  const slots = await takeRateSlots([{ key: `sql-console-totp:${administrator.id}`, limit: SQL_CONSOLE_LIMITS.totpFailures, windowSeconds: SQL_CONSOLE_LIMITS.totpWindowSeconds }], now);
  if (!slots.ok) {
    await audit(db(), { administratorId: administrator.id, action: 'sql.write', after: { sql, refused: 'too_many_attempts' } });
    throw new SqlConsoleError('too_many_attempts', slots.retryAfter);
  }
  const database = db();
  const [account] = await database
    .select({ secret: schema.administrator.totpSecretCipher, last: schema.administrator.totpLastCounter })
    .from(schema.administrator)
    .where(and(eq(schema.administrator.id, administrator.id), isNull(schema.administrator.disabledAt)))
    .limit(1);
  const secret = account ? await openCredential(account.secret, 'totp') : null;
  const counter = secret ? await verifyTotpCounter(secret, code, now, { minCounter: account!.last }) : null;
  const [spent] =
    counter === null
      ? []
      : await database
          .update(schema.administrator)
          .set({ totpLastCounter: counter })
          .where(
            and(
              eq(schema.administrator.id, administrator.id),
              eq(schema.administrator.totpSecretCipher, account!.secret),
              isNull(schema.administrator.disabledAt),
              or(isNull(schema.administrator.totpLastCounter), lt(schema.administrator.totpLastCounter, counter)),
            ),
          )
          .returning({ id: schema.administrator.id });
  if (!spent) {
    await audit(database, { administratorId: administrator.id, action: 'sql.write', after: { sql, refused: 'totp' } });
    throw new SqlConsoleError('totp');
  }
  /* Not a failure: give back the slot this attempt held. */
  await slots.release();
}

async function execute(administratorId: string, action: 'sql.read' | 'sql.write', mode: SqlMode, sql: string, leading: number): Promise<SqlOutcome> {
  const client = (await currentPool().connect()) as unknown as QueryClient;
  const { timeoutMs, lockTimeoutMs, maxRows, maxChars } = SQL_CONSOLE_LIMITS;
  let started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  let statement = 0;
  const named = (text: string) => ({ name: `re0_sql_${(statement += 1)}`, text, rowMode: 'array', types: RAW_TYPES });
  let viaCursor = false;
  try {
    await client.query(`begin isolation level read committed ${mode === 'read' ? 'read only' : 'read write'}`);
    /* A query, not SET: it takes the transaction's snapshot, after which it cannot become read-write. */
    await client.query(`select set_config('statement_timeout', $1, true), set_config('lock_timeout', $2, true), set_config('idle_in_transaction_session_timeout', $3, true), set_config('TimeZone', 'UTC', true)`, [
      String(timeoutMs),
      String(lockTimeoutMs),
      String(timeoutMs * 3),
    ]);
    await client.query(`savepoint ${CURSOR}`);
    started = performance.now();

    let command: string | null;
    let rowCount: number | null;
    let fields: { name: string; dataTypeID: number }[];
    let read: (string | null)[][];
    viaCursor = true;
    try {
      /* Only a query can follow DECLARE; anything else fails here, before it runs, and runs as itself below. */
      await client.query(named(`declare ${CURSOR} no scroll cursor for ${sql}`));
    } catch {
      viaCursor = false;
      await client.query(`rollback to savepoint ${CURSOR}`);
    }
    if (viaCursor) {
      read = [];
      fields = [];
      let chars = 0;
      for (;;) {
        const remaining = Math.max(1, Math.ceil(timeoutMs - (performance.now() - started)));
        await client.query(`select set_config('statement_timeout', $1, true)`, [String(remaining)]);
        const want = Math.min(FETCH_BATCH, maxRows + 1 - read.length);
        const batch = await client.query({ text: `fetch forward ${want} from ${CURSOR}`, rowMode: 'array', types: RAW_TYPES });
        if (!fields.length) fields = batch.fields ?? [];
        for (const row of batch.rows as (string | null)[][]) {
          read.push(row);
          chars += row.reduce((sum, cell) => sum + (cell?.length ?? 0), 0);
        }
        if (batch.rows.length < want || read.length > maxRows || chars > maxChars) break;
      }
      command = 'SELECT';
      rowCount = null;
    } else {
      const result = await client.query(named(sql));
      command = result.command || null;
      rowCount = typeof result.rowCount === 'number' ? result.rowCount : null;
      fields = result.fields ?? [];
      read = (result.rows ?? []) as (string | null)[][];
    }
    const durationMs = elapsed();
    const { rows, truncated } = capRows(read, { maxRows, maxChars });
    if (viaCursor) rowCount = rows.length;
    const outcome = { ok: true as const, mode, command, rowCount, truncated, durationMs };

    if (mode === 'write') {
      /* In the transaction, so the write and its record commit together. Qualified, whatever search_path the statement set. */
      await client.query('insert into public.admin_audit (administrator_id, action, target, after) values ($1, $2, $3, $4::jsonb)', [
        administratorId,
        action,
        command,
        JSON.stringify({ sql, command, rows: rowCount, truncated, durationMs }),
      ]);
      const commit = await client.query('commit');
      if (commit.command !== 'COMMIT') throw Object.assign(new Error('the transaction was rolled back at commit'), { code: '40000' });
    } else {
      await client.query('rollback');
      await audit(db(), { administratorId, action, target: command, after: { sql, command, rows: rowCount, truncated, durationMs } });
    }
    return { ...outcome, columns: await columnsOf(client, fields), rows };
  } catch (error) {
    const durationMs = elapsed();
    await client.query('rollback').catch(() => undefined);
    if (!postgresError(error)) {
      await audit(db(), { administratorId, action, after: { sql, error: { code: null, message: 'internal error' }, durationMs } });
      throw error;
    }
    const position = typeof error.position === 'string' && /^\d+$/.test(error.position) ? Number(error.position) : null;
    const failure: SqlFailure['error'] = {
      code: error.code as string,
      message: String(error.message ?? ''),
      detail: typeof error.detail === 'string' ? error.detail : null,
      hint: typeof error.hint === 'string' ? error.hint : null,
      /* Through the cursor the text had a prefix: positions are kept only for the statement run as itself. */
      position: position === null || viaCursor ? null : position + leading,
      timeout: isTimeout(error.code as string),
    };
    await audit(db(), { administratorId, action, after: { sql, error: { code: failure.code, message: failure.message }, durationMs } });
    return { ok: false, mode, error: failure, durationMs };
  } finally {
    /* Closed, not pooled: nothing the statement set reaches the site's own queries. */
    client.release(true);
  }
}

/** Column names with Postgres's names for their types, looked up after the transaction (a failure only loses the names). */
async function columnsOf(client: QueryClient, fields: { name: string; dataTypeID: number }[]): Promise<SqlColumn[]> {
  const names = new Map<number, string>();
  const oids = [...new Set(fields.map((field) => field.dataTypeID))];
  if (oids.length) {
    try {
      const result = await client.query('select oid::int8::text as oid, pg_catalog.format_type(oid, null) as name from pg_catalog.pg_type where oid = any($1::oid[])', [oids]);
      for (const row of result.rows as { oid: string; name: string }[]) names.set(Number(row.oid), row.name);
    } catch {
      /* The numbers will do. */
    }
  }
  return fields.map((field) => ({ name: field.name, type: names.get(field.dataTypeID) ?? String(field.dataTypeID) }));
}
