/**
 * The console's SQL page: one statement at a time, on a connection of its
 * own, opened for the run and closed after it, so nothing the statement sets
 * (a role, a search path, a session setting, a lock) outlives it, and the
 * site's pool is never used.
 *
 * - `read` runs in a READ ONLY transaction that is always rolled back:
 *   Postgres refuses any change to data or tables. A savepoint around the
 *   statement keeps it in a subtransaction, and a query has taken the
 *   snapshot first, so the transaction cannot be switched to read-write.
 * - `write` needs a TOTP code from the administrator's authenticator, spent
 *   on use like a sign-in's, with at most five wrong codes in 15 minutes and
 *   ten a day. It commits together with its audit row: a write that cannot
 *   be audited is rolled back.
 *
 * The statement is sent as one extended-protocol query, which Postgres
 * refuses if it holds more than one. `statement_timeout` and `lock_timeout`
 * bound it, and the client gives up a few seconds after them.
 *
 * A query is read through a cursor that Postgres cuts each cell of to
 * `maxCellChars` before sending it, in batches sized to what is left of
 * `maxChars`, so the server process never holds more than about that. In
 * `write` mode the rest of the query is then run (MOVE ALL), so a query with
 * side effects is never committed half done. Any other statement (a write,
 * EXPLAIN, SHOW) runs as itself, and at most `maxRows` + 1 of its rows are
 * read. Statements that open or end a transaction are refused.
 *
 * Every run, and every refused write, leaves an audit row with the SQL.
 */
import pg from 'pg';
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { PG_CONNECT_TIMEOUT_MS, pgConnection } from '@/lib/infra/db-driver';
import { capRows, cutCell, isSqlMode, isTimeout, normaliseSql, positionInTyped, SQL_CONSOLE_LIMITS, TRANSACTION_COMMANDS, type SqlMode } from '@/lib/domain/sql-console';
import { verifyTotpCounter } from '@/lib/domain/totp';
import { openCredential } from '@/lib/infra/crypto/credentials';
import { db, schema } from '@/lib/infra/db';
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
  /** The command tag's verb (SELECT, UPDATE, EXPLAIN…), or null when Postgres did not finish sending it. */
  command: string | null;
  columns: SqlColumn[];
  /** Every value as Postgres printed it; null is SQL NULL. */
  rows: (string | null)[][];
  /** Rows returned or affected, as Postgres counted them; for a read-only query, the rows read. Null if unknown. */
  rowCount: number | null;
  truncated: 'rows' | 'size' | null;
  /** Some cells were longer than `maxCellChars` and are shown cut. */
  cellsCut: boolean;
  durationMs: number;
}

export interface SqlFailure {
  ok: false;
  mode: SqlMode;
  error: {
    /** SQLSTATE, or null for a statement the page refused itself. */
    code: string | null;
    message: string;
    detail: string | null;
    hint: string | null;
    /** 1-based character in the text as it was sent to the page, when Postgres gives one. */
    position: number | null;
    timeout: boolean;
    /** Set when the page refused the statement: it opens or ends a transaction. */
    refused: 'transaction_control' | null;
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
const PROBE = 're0_sql_probe';
const VIEW = 're0_sql_view';
/** How long after the server's own timeout the client stops waiting for an answer. */
const CLIENT_GRACE_MS = 5_000;
/** Wrong codes for writes per administrator per day, on top of the 15-minute limit. */
const TOTP_FAILURES_PER_DAY = 10;

let running = 0;

/** Only for tests: how many runs this process has in flight. */
export function sqlRunsInFlight(): number {
  return running;
}

type Field = { name: string; dataTypeID: number };
type Result = { command: string | null; rowCount: number | null; rows: unknown[]; fields: Field[] };

type Connection = { sync(): void };
type PgQuery = { handlePortalSuspended(connection: Connection): void; handleError(error: Error, connection: Connection): void };

/**
 * A statement whose rows are read through one Execute of at most `rows`:
 * where pg would ask for the next batch, the portal is closed instead.
 * Postgres still runs the statement to the end (a write with RETURNING
 * completes); only the rows sent are limited. pg sends no Sync after an
 * error when `rows` is set, so this does, or the connection would wait for
 * ever.
 */
class LimitedQuery extends (pg.Query as unknown as new (config: object, values: undefined, callback: (error: Error | null, result: Result) => void) => PgQuery) {
  suspended = false;
  private synced = false;
  override handlePortalSuspended(connection: Connection) {
    this.suspended = true;
    this.synced = true;
    connection.sync();
  }
  override handleError(error: Error, connection: Connection) {
    if (!this.synced) {
      this.synced = true;
      connection.sync();
    }
    super.handleError(error, connection);
  }
}

/** A statement refused by the page, raised inside the run so the transaction is rolled back. */
class Refused extends Error {
  constructor(readonly reason: 'transaction_control') {
    super(reason);
  }
}

function refusedAudit(administratorId: string, sql: string, refused: string): Promise<void> {
  return audit(db(), { administratorId, action: 'sql.write', after: { sql: sql.slice(0, SQL_CONSOLE_LIMITS.maxSqlChars), refused } });
}

export async function runConsoleSql(administrator: Administrator, input: { sql?: unknown; mode?: unknown; code?: unknown }, now = new Date()): Promise<SqlOutcome> {
  assertConsole(administrator);
  if (!isSqlMode(input.mode)) throw new SqlConsoleError('invalid_mode');
  const mode = input.mode;
  const typed = typeof input.sql === 'string' ? input.sql : '';
  const text = normaliseSql(typed);
  /* A refused write is recorded too; a refused read never reached the database. */
  const refuse = async (code: 'invalid_sql' | 'too_long' | 'busy' | 'totp') => {
    if (mode === 'write') await refusedAudit(administrator.id, typed, code);
    throw new SqlConsoleError(code);
  };
  if (typed.length > SQL_CONSOLE_LIMITS.maxSqlChars) return refuse('too_long');
  if (!text) return refuse('invalid_sql');
  if (running >= SQL_CONSOLE_LIMITS.concurrent) return refuse('busy');
  running += 1;
  try {
    const code = typeof input.code === 'string' ? input.code.trim() : '';
    /* A code that cannot be one is refused before it takes one of the wrong-code tries. */
    if (mode === 'write' && !/^\d{6}$/.test(code)) return await refuse('totp');
    const action = mode === 'write' ? 'sql.write' : 'sql.read';
    let client: pg.Client;
    try {
      client = await connect();
    } catch (error) {
      await audit(db(), { administratorId: administrator.id, action, after: { sql: text, error: { code: null, message: 'could not connect' } } });
      throw error;
    }
    try {
      /* Connected first, so a code is never spent on a run that cannot start. */
      if (mode === 'write') await spendCode(administrator, code, text, now);
      const leading = Array.from(typed.slice(0, typed.length - typed.trimStart().length)).length;
      const { outcome, audited } = await execute(client, administrator.id, mode, text, leading);
      if (!audited) {
        const after = outcome.ok
          ? { sql: text, command: outcome.command, rows: outcome.rowCount, truncated: outcome.truncated, durationMs: outcome.durationMs }
          : { sql: text, error: { code: outcome.error.code ?? outcome.error.refused, message: outcome.error.message }, durationMs: outcome.durationMs };
        await audit(db(), { administratorId: administrator.id, action, target: outcome.ok ? outcome.command : null, after });
      }
      return outcome;
    } finally {
      await close(client);
    }
  } finally {
    running -= 1;
  }
}

/** A connection for this run only, from the same settings as the site's, that gives up a little after the statement's own limits. */
async function connect(): Promise<pg.Client> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const client = new pg.Client({
    ...pgConnection(url),
    connectionTimeoutMillis: PG_CONNECT_TIMEOUT_MS,
    query_timeout: SQL_CONSOLE_LIMITS.timeoutMs + CLIENT_GRACE_MS,
    application_name: 're0-sql-console',
  });
  client.on('error', () => undefined);
  await client.connect();
  return client;
}

/** Closed, never pooled; a server that does not answer the goodbye is cut off. */
async function close(client: pg.Client): Promise<void> {
  const ended = client.end().catch(() => undefined);
  const late = new Promise<'late'>((resolve) => setTimeout(() => resolve('late'), 2_000).unref());
  if ((await Promise.race([ended, late])) === 'late') (client as unknown as { connection?: { stream?: { destroy(): void } } }).connection?.stream?.destroy();
}

/** A write's TOTP code: throttled per administrator, and spent so it cannot be used again (for a sign-in either). */
async function spendCode(administrator: Administrator, code: string, sql: string, now: Date): Promise<void> {
  const slots = await takeRateSlots(
    [
      { key: `sql-console-totp:${administrator.id}`, limit: SQL_CONSOLE_LIMITS.totpFailures, windowSeconds: SQL_CONSOLE_LIMITS.totpWindowSeconds },
      { key: `sql-console-totp-day:${administrator.id}`, limit: TOTP_FAILURES_PER_DAY, windowSeconds: 24 * 60 * 60 },
    ],
    now,
  );
  if (!slots.ok) {
    await refusedAudit(administrator.id, sql, 'too_many_attempts');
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
    await refusedAudit(administrator.id, sql, 'totp');
    throw new SqlConsoleError('totp');
  }
  /* Not a failure: give back the slots this attempt held. */
  await slots.release();
}

/**
 * The run itself. A successful write is audited inside its transaction
 * (`audited: true`); everything else is left for the caller to audit, so a
 * failure to write that record is never taken for the statement's.
 */
async function execute(client: pg.Client, administratorId: string, mode: SqlMode, sql: string, leading: number): Promise<{ outcome: SqlOutcome; audited: boolean }> {
  const { timeoutMs, lockTimeoutMs, maxRows, maxChars, maxCellChars } = SQL_CONSOLE_LIMITS;
  const q = (config: unknown, values?: unknown[]) => client.query(config as string, values) as unknown as Promise<Result>;
  let started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const remaining = () => String(Math.max(1, Math.ceil(timeoutMs - (performance.now() - started))));
  const budget = () => q(`select set_config('statement_timeout', $1, true)`, [remaining()]);
  let statement = 0;
  const named = (text: string) => ({ name: `re0_sql_${(statement += 1)}`, text, rowMode: 'array', types: RAW_TYPES });
  /* Characters before the statement in what was last sent, for Postgres's error positions. */
  let prefix: number | null = null;
  try {
    await q(`begin isolation level read committed ${mode === 'read' ? 'read only' : 'read write'}`);
    /* A query, not SET: it takes the transaction's snapshot, after which it cannot become read-write. */
    await q(`select set_config('statement_timeout', $1, true), set_config('lock_timeout', $2, true), set_config('idle_in_transaction_session_timeout', $3, true), set_config('TimeZone', 'UTC', true)`, [
      String(timeoutMs),
      String(lockTimeoutMs),
      String(timeoutMs * 3),
    ]);
    await q('savepoint re0_sql');
    started = performance.now();

    let query = true;
    const probe = `declare ${PROBE} no scroll cursor for `;
    prefix = probe.length;
    try {
      /* Only a query can follow DECLARE. It is planned here, not run. */
      await q(named(probe + sql));
    } catch (error) {
      /* Not a query (a write, EXPLAIN, SHOW): it runs as itself below. Any other failure is the statement's own. */
      if (!(error instanceof pg.DatabaseError) || (error.code !== '42601' && error.code !== '0A000')) throw error;
      query = false;
      await q('rollback to savepoint re0_sql');
    }

    let command: string | null;
    let rowCount: number | null;
    let fields: Field[];
    let read: (string | null)[][];
    let cellsCut = false;
    const cut = (row: (string | null)[]) =>
      row.map((value) => {
        const { cell, cut: shortened } = cutCell(value, maxCellChars);
        cellsCut ||= shortened;
        return cell;
      });

    if (query) {
      /* What the query returns, before any of it runs. */
      fields = (await q({ text: `fetch forward 0 from ${PROBE}`, rowMode: 'array', types: RAW_TYPES })).fields ?? [];
      let cursor = PROBE;
      let perCell = Infinity;
      if (fields.length) {
        /* The same query again, each cell cut by Postgres: `left` of its text. The newline ends a trailing comment. */
        const head = `declare ${VIEW} no scroll cursor for select ${fields.map((_, index) => `left(re0_q.c${index}::text, ${maxCellChars + 1})`).join(', ')} from (\n`;
        await q('savepoint re0_sql_view');
        try {
          await q(`close ${PROBE}`);
          prefix = head.length;
          await q(named(`${head}${sql}\n) as re0_q(${fields.map((_, index) => `c${index}`).join(', ')})`));
          cursor = VIEW;
          perCell = maxCellChars + 1;
        } catch {
          /* A query that cannot sit in a subquery is read as it is, a few rows at a time. */
          await q('rollback to savepoint re0_sql_view');
          prefix = probe.length;
        }
      }
      read = [];
      let chars = 0;
      for (;;) {
        const room = Math.max(1, Math.floor((maxChars - chars) / (Math.max(1, fields.length) * perCell)));
        const want = Math.min(FETCH_BATCH, maxRows + 1 - read.length, perCell === Infinity ? 10 : room);
        await budget();
        const batch = await q({ text: `fetch forward ${want} from ${cursor}`, rowMode: 'array', types: RAW_TYPES });
        for (const row of batch.rows as (string | null)[][]) {
          const shown = cut(row);
          read.push(shown);
          chars += shown.reduce((sum, cell) => sum + (cell?.length ?? 0), 0);
        }
        if (batch.rows.length < want || read.length > maxRows || chars > maxChars) break;
      }
      command = 'SELECT';
      rowCount = read.length;
      if (mode === 'write') {
        /* The rest of it runs too, so what is committed is the whole query, not the rows that were shown. */
        await budget();
        const moved = await q(`move forward all in ${cursor}`);
        rowCount = read.length + (moved.rowCount ?? 0);
      }
    } else {
      prefix = 0;
      await budget();
      const result = await new Promise<Result & { suspended: boolean }>((resolve, reject) => {
        const limited = new LimitedQuery({ ...named(sql), rows: maxRows + 1 }, undefined, (error, done) => (error ? reject(error) : resolve({ ...done, suspended: limited.suspended })));
        client.query(limited as never);
      });
      const tag = result.command || (result.suspended ? (sql.match(/^[a-z]+/i)?.[0].toUpperCase() ?? null) : null);
      if (tag && TRANSACTION_COMMANDS.includes(tag)) throw new Refused('transaction_control');
      command = tag;
      rowCount = result.suspended ? null : typeof result.rowCount === 'number' ? result.rowCount : null;
      fields = result.fields ?? [];
      read = ((result.rows ?? []) as (string | null)[][]).map(cut);
    }
    const durationMs = elapsed();
    const { rows, truncated } = capRows(read, { maxRows, maxChars });
    if (mode === 'read' && query) rowCount = rows.length;
    prefix = null;

    if (mode === 'write') {
      /* In the transaction, so the write and its record commit together. Qualified, whatever search_path the statement set. */
      await q('insert into public.admin_audit (administrator_id, action, target, after) values ($1, $2, $3, $4::jsonb)', [
        administratorId,
        'sql.write',
        command,
        JSON.stringify({ sql, command, rows: rowCount, truncated, durationMs }),
      ]);
      const commit = await q('commit');
      if (commit.command !== 'COMMIT') throw Object.assign(new Error('the transaction was rolled back at commit'), { code: '40000' });
    } else {
      await q('rollback');
    }
    return { outcome: { ok: true, mode, command, columns: await columnsOf(client, fields), rows, rowCount, truncated, cellsCut, durationMs }, audited: mode === 'write' };
  } catch (error) {
    const durationMs = elapsed();
    await q('rollback').catch(() => undefined);
    if (error instanceof Refused) {
      return { outcome: { ok: false, mode, error: { code: null, message: error.reason, detail: null, hint: null, position: null, timeout: false, refused: error.reason }, durationMs }, audited: false };
    }
    if (!(error instanceof pg.DatabaseError)) {
      await audit(db(), { administratorId, action: mode === 'write' ? 'sql.write' : 'sql.read', after: { sql, error: { code: null, message: 'internal error' }, durationMs } });
      throw error;
    }
    const message = error.message;
    const position = error.position && /^\d+$/.test(error.position) && prefix !== null ? positionInTyped(Number(error.position), prefix, sql, leading) : null;
    return {
      outcome: {
        ok: false,
        mode,
        error: { code: error.code ?? null, message, detail: error.detail ?? null, hint: error.hint ?? null, position, timeout: isTimeout(error.code, message), refused: null },
        durationMs,
      },
      audited: false,
    };
  }
}

/** Column names with Postgres's names for their types, looked up after the transaction (a failure only loses the names). */
async function columnsOf(client: pg.Client, fields: Field[]): Promise<SqlColumn[]> {
  const names = new Map<number, string>();
  const oids = [...new Set(fields.map((field) => field.dataTypeID))];
  if (oids.length) {
    try {
      const result = await client.query<{ oid: string; name: string }>('select oid::int8::text as oid, pg_catalog.format_type(oid, null) as name from pg_catalog.pg_type where oid = any($1::oid[])', [oids]);
      for (const row of result.rows) names.set(Number(row.oid), row.name);
    } catch {
      /* The numbers will do. */
    }
  }
  return fields.map((field) => ({ name: field.name, type: names.get(field.dataTypeID) ?? String(field.dataTypeID) }));
}
