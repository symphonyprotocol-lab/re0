/**
 * Reads what a local start needs to know about the database, through the
 * proxy the app uses, in a read-only transaction. Run as a program it prints
 * one line of JSON; environment.mjs starts it with the guard and the fixed
 * local address. It never changes anything.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client, neonConfig } from '@neondatabase/serverless';
import { localMigrations, type AppliedMigration, type LocalMigration } from '../migration-journal.mjs';

export interface DatabaseState {
  database: string;
  owner: string;
  /** This database on this running server; the same however it is reached. */
  identity: string;
  /** Migrations of this checkout that are not applied. */
  missing: string[];
  /** Missing ones the migrator would skip, because a newer one is applied. */
  skipped: string[];
  /** Applied migrations this checkout does not have. */
  unknown: number;
}

/**
 * A migration counts as applied by its text's hash or by its `when`: the
 * migrator itself compares only `when`, and never applies one again whose
 * text was edited later.
 */
export function compareMigrations(applied: readonly AppliedMigration[], local: readonly LocalMigration[]): Pick<DatabaseState, 'missing' | 'skipped' | 'unknown'> {
  const matches = (a: AppliedMigration, l: LocalMigration) => a.hash === l.hash || a.createdAt === l.when;
  const missing = local.filter((migration) => !applied.some((one) => matches(one, migration)));
  const newest = Math.max(-Infinity, ...applied.map((one) => one.createdAt));
  return {
    missing: missing.map((migration) => migration.tag),
    skipped: missing.filter((migration) => migration.when <= newest).map((migration) => migration.tag),
    unknown: applied.filter((one) => !local.some((migration) => matches(one, migration))).length,
  };
}

export async function readState(url: string, proxy: string, migrations: string): Promise<DatabaseState> {
  neonConfig.wsProxy = () => proxy;
  neonConfig.useSecureWebSocket = false;
  neonConfig.pipelineTLS = false;
  neonConfig.pipelineConnect = false;
  const client = new Client({ connectionString: url });
  client.on('error', () => {});
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { code: 'timed out' })), 8_000);
  });
  const read = async () => {
    await client.connect();
    await client.query('begin transaction read only');
    const { rows: [about] } = await client.query<{ database: string; owner: string; identity: string; journal: boolean }>(
      `select current_database() as database, pg_get_userbyid(datdba) as owner,
              oid::text || ' ' || extract(epoch from pg_postmaster_start_time())::text as identity,
              to_regclass('drizzle.__drizzle_migrations') is not null as journal
         from pg_database where datname = current_database()`,
    );
    const applied = about!.journal
      ? (await client.query<{ hash: string; created_at: string }>('select hash, created_at from drizzle.__drizzle_migrations')).rows
      : [];
    await client.query('rollback');
    const { database, owner, identity } = about!;
    return { database, owner, identity, ...compareMigrations(applied.map((row) => ({ hash: row.hash, createdAt: Number(row.created_at) })), localMigrations(migrations)) };
  };
  const reading = read();
  try {
    return await Promise.race([reading, timeout]);
  } finally {
    clearTimeout(timer);
    reading.catch(() => {});
    void client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let answer: DatabaseState | { error: string };
  try {
    answer = await readState(process.env.DATABASE_URL!, process.env.DATABASE_WS_PROXY!, join(process.cwd(), 'db', 'migrations'));
  } catch (error) {
    /* A code only: a driver's message can hold connection details. */
    const code = (error as { code?: unknown }).code;
    answer = { error: typeof code === 'string' ? code : 'no connection' };
  }
  process.stdout.write(JSON.stringify(answer), () => process.exit(0));
}
