/**
 * Reads what the local commands need to know about the database, as the app
 * reaches it (DB_DRIVER=pg, straight to Postgres), in a read-only transaction
 * that is rolled back. Run as a program (`database.mts state|sealed|unfinished`)
 * it prints one line of JSON; environment.mjs starts it with the guard and the
 * fixed address. It never changes anything, and never reads a value that is
 * encrypted: it only counts them.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { directPgConnection, PG_CONNECT_TIMEOUT_MS } from '../../lib/infra/db-driver.js';
import { inspect, planDeploy, type DeployPlan } from '../database-cutover.mjs';
import { localMigrations, type LocalMigration } from '../migration-journal.mjs';
import { KNOWN_HISTORY, type KnownHistory } from './known-history.mjs';

export interface AppliedRow {
  hash: string;
  /** Null when the row has none, which the migrator reads as 0. */
  createdAt: number | null;
}

export interface MigrationPlan {
  /** What `npm run db:deploy` would run, in order. */
  run: LocalMigration[];
  /** Of those, the ones whose text is already applied: they would run again. */
  again: string[];
  /** Not applied. */
  missing: string[];
  /** Not applied, and below something newer that is: `db:deploy` refuses them, drizzle-kit skips them. */
  skipped: string[];
  /** Applied at the same time with another text: edited since, or another migration. */
  edited: string[];
  /** The same text applied at another time. */
  moved: string[];
  /** Two of this checkout's migrations have the same text or time. */
  repeated: string[];
  /** Applied rows that match none of this checkout's migrations, repeated rows included. */
  unknown: number;
}

/**
 * `npm run db:deploy` (scripts/database-cutover.mts, `applyMigrations`) runs
 * every file whose `when` is later than the newest applied `created_at`. It
 * never looks at hashes, and reads a row without a time as 0. A test compares
 * this with that function.
 */
export function newestApplied(applied: readonly AppliedRow[]): number | null {
  if (applied.length === 0) return null;
  return Math.max(...applied.map((row) => row.createdAt ?? 0));
}

/**
 * `known`: rows production recorded with an earlier text (known-history.mts).
 * Only an exact tag, `when` and hash pairs; it then counts as that file.
 */
export function planMigrations(applied: readonly AppliedRow[], local: readonly LocalMigration[], known: readonly KnownHistory[] = KNOWN_HISTORY): MigrationPlan {
  const newest = newestApplied(applied);
  const run = local.filter((migration) => newest === null || newest < migration.when);

  /* Each row goes with at most one migration: the exact ones first. */
  const rows = [...applied];
  let open = [...local];
  const pair = (same: (row: AppliedRow, migration: LocalMigration) => boolean): string[] => {
    const found: string[] = [];
    open = open.filter((migration) => {
      const at = rows.findIndex((row) => same(row, migration));
      if (at < 0) return true;
      rows.splice(at, 1);
      found.push(migration.tag);
      return false;
    });
    return found;
  };
  pair((row, migration) => row.hash === migration.hash && row.createdAt === migration.when);
  pair((row, migration) => known.some((entry) => entry.tag === migration.tag && entry.when === migration.when && entry.when === row.createdAt && entry.hash === row.hash));
  const moved = pair((row, migration) => row.hash === migration.hash);
  const edited = pair((row, migration) => row.createdAt === migration.when);

  const hashes = new Set(applied.map((row) => row.hash));
  const running = new Set(run);
  return {
    run,
    again: run.filter((migration) => hashes.has(migration.hash)).map((migration) => migration.tag),
    missing: open.map((migration) => migration.tag),
    skipped: open.filter((migration) => !running.has(migration)).map((migration) => migration.tag),
    edited,
    moved,
    repeated: local.filter((one) => local.some((other) => other !== one && (other.hash === one.hash || other.when === one.when))).map((migration) => migration.tag),
    unknown: rows.length,
  };
}

/** Which database answered, on which running server; the same however it is reached. */
export interface Answered {
  database: string;
  owner: string;
  identity: string;
}

export interface DatabaseState extends Answered {
  applied: AppliedRow[];
  plan: MigrationPlan;
  /** What `db:deploy` would do with the schema itself: only `archive: false` leaves it as it is. */
  deploy: DeployPlan;
}

/**
 * Every column whose values are made with ADMIN_SECRET_KEY. A test compares
 * this with the schema and with the code that uses the key.
 */
export const KEY_COLUMNS = [
  ['model_config', 'api_key_cipher'],
  ['firecrawl_key', 'api_key_cipher'],
  ['administrator', 'totp_secret_cipher'],
  ['github_connection', 'encrypted_token'],
  ['redeem_code', 'code_sealed'],
  ['redeem_redemption', 'ip_hash'],
] as const;

type Query = <Row>(text: string, values?: unknown[]) => Promise<Row[]>;

async function reading<T>(url: string, read: (query: Query, client: pg.Client) => Promise<T>): Promise<T & Answered> {
  const client = new pg.Client({ ...directPgConnection(url), connectionTimeoutMillis: PG_CONNECT_TIMEOUT_MS });
  client.on('error', () => {});
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { code: 'timed out' })), 8_000);
  });
  const work = async () => {
    await client.connect();
    await client.query('begin transaction isolation level repeatable read read only');
    const query: Query = async <Row,>(text: string, values: unknown[] = []) => (await client.query(text, values)).rows as Row[];
    const [answered] = await query<Answered>(
      `select current_database() as database, pg_get_userbyid(datdba) as owner,
              oid::text || ' ' || extract(epoch from pg_postmaster_start_time())::text as identity
         from pg_database where datname = current_database()`,
    );
    const result = await read(query, client);
    await client.query('rollback');
    return { ...answered!, ...result };
  };
  const working = work();
  try {
    return await Promise.race([working, timeout]);
  } finally {
    clearTimeout(timer);
    working.catch(() => {});
    void client.end().catch(() => {});
  }
}

export function readState(url: string, migrations: string): Promise<DatabaseState> {
  return reading(url, async (query, client) => {
    const [journal] = await query<{ there: boolean }>("select to_regclass('drizzle.__drizzle_migrations') is not null as there");
    const rows = journal!.there ? await query<{ hash: string; created_at: string | null }>('select hash, created_at from drizzle.__drizzle_migrations order by id') : [];
    const applied = rows.map((row) => ({ hash: row.hash, createdAt: row.created_at === null ? null : Number(row.created_at) }));
    /* Its own reading of the schema: it only selects. */
    return { applied, plan: planMigrations(applied, localMigrations(migrations)), deploy: planDeploy(await inspect(client)) };
  });
}

/**
 * How many values were made with a key: in the columns above, and in any
 * other table (an archived one too) whose column name says it is sealed.
 */
export function countSealed(url: string): Promise<Answered & { sealed: number }> {
  return reading(url, async (query) => {
    const named = await query<{ schema: string; table: string; column: string }>(
      `select n.nspname as schema, c.relname as "table", a.attname as "column"
         from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
          and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'
          and (a.attname ~* '(cipher|encrypted|sealed)'
               or (n.nspname = 'public' and (c.relname::text, a.attname::text) in (select * from unnest($1::text[], $2::text[]))))`,
      [KEY_COLUMNS.map(([table]) => table), KEY_COLUMNS.map(([, column]) => column)],
    );
    for (const [table, column] of KEY_COLUMNS) {
      if (!named.some((one) => one.schema === 'public' && one.table === table && one.column === column)) throw new Error('a column is missing');
    }
    const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
    let sealed = 0;
    for (const { schema, table, column } of named) {
      const [row] = await query<{ count: string }>(`select count(*)::text as count from ${quote(schema)}.${quote(table)} where ${quote(column)} is not null and ${quote(column)}::text <> ''`);
      sealed += Number(row!.count);
    }
    return { sealed };
  });
}

/** How many sources opening a page could start again. */
export function countUnfinished(url: string): Promise<Answered & { unfinished: number }> {
  return reading(url, async (query) => {
    const [row] = await query<{ count: string }>("select count(*)::text as count from public.knowledge where status in ('pending', 'processing')");
    return { unfinished: Number(row!.count) };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL!;
  const reads: Record<string, () => Promise<Answered>> = {
    state: () => readState(url, join(process.cwd(), 'db', 'migrations')),
    sealed: () => countSealed(url),
    unfinished: () => countUnfinished(url),
  };
  let answer: Answered | { error: string };
  try {
    answer = await reads[process.argv[2] ?? '']!();
  } catch (error) {
    /* A code only: a driver's message can hold connection details. */
    const code = (error as { code?: unknown }).code;
    answer = { error: typeof code === 'string' ? code : 'no answer' };
  }
  process.stdout.write(JSON.stringify(answer), () => process.exit(0));
}
