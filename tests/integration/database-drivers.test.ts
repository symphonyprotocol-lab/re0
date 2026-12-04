/**
 * Both database drivers (DB_DRIVER, lib/infra/db-driver.ts) against the same
 * Postgres, through the same checks, whichever one the rest of the run uses.
 * Everything is in a schema of its own, and the migration checks in
 * databases of their own; all of it is dropped at the end.
 *
 * A connection is cut only by its backend's pid, read on that connection by
 * the test that opened it.
 */
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { asc, eq, sql } from 'drizzle-orm';
import { bigint, customType, date, integer, jsonb, numeric, pgSchema, text, timestamp, vector } from 'drizzle-orm/pg-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPool, databaseOn, type Database } from '@/lib/infra/db';
import type { DatabaseDriver } from '@/lib/infra/db-driver';

const DRIVERS = ['neon', 'pg'] as const;
const NAME = uniqueName('drivers').replace(/[^a-z0-9_]/g, '_');
const space = pgSchema(NAME);
const bit = customType<{ data: string }>({ dataType: () => 'bit(4)' });
const items = space.table('item', {
  id: integer('id').primaryKey(),
  label: text('label').notNull(),
  amount: numeric('amount', { precision: 30, scale: 10 }),
  big: bigint('big', { mode: 'number' }),
  bigger: bigint('bigger', { mode: 'bigint' }),
  at: timestamp('at', { withTimezone: true }),
  day: date('day'),
  data: jsonb('data').$type<unknown>(),
  embedding: vector('embedding', { dimensions: 3 }),
  bits: bit('bits'),
});

type Pool = ReturnType<typeof createPool>;
const open: Pool[] = [];
const databases: string[] = [];

function connected(driver: DatabaseDriver): { pool: Pool; database: Database } {
  const pool = createPool(TEST_DATABASE_URL!, driver);
  open.push(pool);
  return { pool, database: databaseOn(pool) };
}

const urlOf = (name: string) => {
  const url = new URL(TEST_DATABASE_URL!);
  url.pathname = `/${name}`;
  return url.toString();
};

async function onServer(statement: string): Promise<void> {
  const pool = createPool(TEST_DATABASE_URL!, 'pg');
  try {
    await pool.query(statement);
  } finally {
    await pool.end();
  }
}

/** The Postgres error under whatever Drizzle wrapped it in. */
function codeOf(error: unknown): string | undefined {
  for (let at = error as { code?: string; cause?: unknown } | undefined; at; at = at.cause as typeof at) if (at.code) return at.code;
  return undefined;
}
const failure = (work: Promise<unknown>): Promise<unknown> => work.then(() => null, (error: unknown) => error ?? new Error('rejected with nothing'));

/** A promise and what resolves it, to hold two transactions in a known order. */
function gate() {
  let pass!: () => void;
  const passed = new Promise<void>((resolve) => {
    pass = resolve;
  });
  return { pass, passed };
}

const pidOf = async (on: { execute: Database['execute'] }) => Number((await on.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0]!.pid);

/** Ends the one backend this test opened: that pid, still in this database, as this role, and tagged by this test. */
async function cut(by: Database, pid: number, tag: string): Promise<void> {
  const ended = await by.execute<{ ended: boolean }>(sql`
    select pg_terminate_backend(pid) as ended from pg_stat_activity
    where pid = ${pid} and datname = current_database() and usename = current_user and application_name = ${tag} and pid <> pg_backend_pid()`);
  expect(ended.rows).toEqual([{ ended: true }]);
}

const VALUES = sql`
  select 9007199254740993::int8 as int8, 42::int4 as int4, 1.50::numeric as numeric, 0.5::float8 as float8, true as bool, null::text as nothing,
    'né 中文'::text as text, '{"a":[1,null]}'::json as json, '{"b":2}'::jsonb as jsonb, '\\x00ff'::bytea as bytea,
    array[1,2]::int4[] as ints, array['x','y,z']::text[] as texts, '2026-01-02'::date as date,
    '2026-01-02 03:04:05.678+00'::timestamptz as timestamptz, '2026-01-02 03:04:05'::timestamp as timestamp, '1 day'::interval as interval,
    '00000000-0000-4000-8000-000000000001'::uuid as uuid, '[1,2,3]'::vector(3) as vector, b'1010'::bit(4) as bits`;

describe.skipIf(!TEST_DATABASE_URL)('database drivers', () => {
  beforeAll(async () => {
    await onServer(`create schema ${NAME}`);
    await onServer(`create table ${NAME}.item (id int primary key, label text not null, amount numeric(30,10), big bigint, bigger bigint, at timestamptz, day date, data jsonb, embedding vector(3), bits bit(4))`);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(open.splice(0).map((pool) => pool.end()));
  });

  afterAll(async () => {
    await onServer(`drop schema if exists ${NAME} cascade`);
    /* A plain drop: `with (force)` would also try to end autovacuum, which needs more rights. */
    for (const name of databases.splice(0)) await onServer(`drop database if exists ${name}`);
  });

  it('read the same values, raw and through Drizzle', async () => {
    const results = [];
    for (const driver of DRIVERS) {
      const { pool, database } = connected(driver);
      /* One session setting decides how times are written out. */
      const rows = await database.transaction(async (tx) => {
        await tx.execute(sql`set local time zone 'UTC'`);
        return (await tx.execute(VALUES)).rows;
      });
      const raw = await pool.query("select 9007199254740993::int8 as big, '2026-01-02 03:04:05.678+00'::timestamptz as at, 1.50::numeric as amount, '\\x00ff'::bytea as bytes");
      results.push({ rows, raw: raw.rows, rowCount: raw.rowCount, fields: raw.fields.map((field: { name: string; dataTypeID: number }) => [field.name, field.dataTypeID]) });
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[1]!.rows[0]).toMatchObject({
      int8: '9007199254740993', int4: 42, numeric: '1.50', float8: 0.5, bool: true, nothing: null, text: 'né 中文',
      json: { a: [1, null] }, jsonb: { b: 2 }, ints: [1, 2], texts: ['x', 'y,z'], date: '2026-01-02', vector: '[1,2,3]', bits: '1010',
    });
    expect(results[1]!.raw[0]).toMatchObject({ big: '9007199254740993', at: new Date('2026-01-02T03:04:05.678Z'), amount: '1.50' });
  });

  describe.each(DRIVERS)('%s', (driver) => {
    it('writes and reads typed columns, with rows and rowCount', async () => {
      const { database } = connected(driver);
      const row = {
        id: 1, label: "it's 中文", amount: '12345678901234567890.0123456789', big: 9_007_199_254_740_991, bigger: 9_007_199_254_740_993n,
        at: new Date('2026-01-02T03:04:05.678Z'), day: '2026-01-02', data: { list: [1, null], text: '引号"' }, embedding: [0.5, -1, 2], bits: '1010',
      };
      expect(await database.insert(items).values(row).returning()).toEqual([row]);
      expect(await database.select().from(items).where(eq(items.id, 1))).toEqual([row]);
      expect((await database.insert(items).values([{ id: 2, label: 'b' }, { id: 3, label: 'c' }])).rowCount).toBe(2);
      expect((await database.update(items).set({ label: 'z' }).where(eq(items.id, 99))).rowCount).toBe(0);
      const read = await database.execute<{ id: number }>(sql`select id from ${items} order by id`);
      expect([read.rowCount, read.rows]).toEqual([3, [{ id: 1 }, { id: 2 }, { id: 3 }]]);
      expect((await database.delete(items)).rowCount).toBe(3);
      expect((await database.execute(sql`select id from ${items}`)).rows).toEqual([]);
    });

    it('reports a failed statement with its Postgres code, and carries on', async () => {
      const { database } = connected(driver);
      await database.insert(items).values({ id: 10, label: 'a' });
      expect(codeOf(await failure(database.insert(items).values({ id: 10, label: 'b' })))).toBe('23505');
      expect((await database.delete(items)).rowCount).toBe(1);
    });

    it('rolls back a whole transaction, or only the nested one', async () => {
      const { database } = connected(driver);
      await expect(database.transaction(async (tx) => {
        await tx.insert(items).values({ id: 20, label: 'gone' });
        throw new Error('stop');
      })).rejects.toThrow('stop');
      await database.transaction(async (tx) => {
        await tx.insert(items).values({ id: 21, label: 'outer' });
        await expect(tx.transaction(async (inner) => {
          await inner.insert(items).values({ id: 22, label: 'inner' });
          throw new Error('only this');
        })).rejects.toThrow('only this');
        await tx.transaction((inner) => inner.insert(items).values({ id: 23, label: 'kept' }));
      });
      expect(await database.select({ id: items.id }).from(items).orderBy(asc(items.id))).toEqual([{ id: 21 }, { id: 23 }]);
      await database.delete(items);
    });

    it('applies isolation and access mode', async () => {
      const { database } = connected(driver);
      const other = connected(driver).database;
      await database.transaction(async (tx) => {
        const count = async () => Number((await tx.execute<{ n: string }>(sql`select count(*) as n from ${items}`)).rows[0]!.n);
        expect((await tx.execute(sql`select current_setting('transaction_isolation') as level, current_setting('transaction_read_only') as readonly`)).rows).toEqual([{ level: 'repeatable read', readonly: 'on' }]);
        expect(await count()).toBe(0);
        await other.insert(items).values({ id: 30, label: 'later' });
        expect(await count()).toBe(0);
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
      const refused = await failure(database.transaction((tx) => tx.insert(items).values({ id: 31, label: 'no' }), { accessMode: 'read only' }));
      expect(codeOf(refused)).toBe('25006');
      expect((await other.delete(items)).rowCount).toBe(1);
    });

    it('times out waiting for a row, skips locked rows, and keeps settings to their transaction', async () => {
      const { database } = connected(driver);
      const other = connected(driver).database;
      await database.insert(items).values([{ id: 40, label: 'a' }, { id: 41, label: 'b' }]);
      await database.transaction(async (tx) => {
        await tx.select().from(items).where(eq(items.id, 40)).for('update');
        const blocked = await failure(other.transaction(async (waiting) => {
          await waiting.execute(sql`select set_config('lock_timeout', '200ms', true)`);
          await waiting.update(items).set({ label: 'x' }).where(eq(items.id, 40));
        }));
        expect(codeOf(blocked)).toBe('55P03');
        const free = await other.transaction((second) => second.select({ id: items.id }).from(items).for('update', { skipLocked: true }));
        expect(free).toEqual([{ id: 41 }]);
      });
      expect((await other.execute(sql`select current_setting('lock_timeout') as lock_timeout`)).rows).toEqual([{ lock_timeout: '0' }]);
      await database.delete(items);
    });

    it('holds transaction and session advisory locks for exactly as long as it should', async () => {
      const { database, pool } = connected(driver);
      const other = connected(driver).database;
      const key = sql`hashtext(${`${NAME}:${driver}`})`;
      const free = () => other.transaction(async (tx) => (await tx.execute<{ ok: boolean }>(sql`select pg_try_advisory_xact_lock(${key}) as ok`)).rows[0]!.ok);
      await database.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${key})`);
        expect(await free()).toBe(false);
      });
      expect(await free()).toBe(true);
      const session = await pool.connect();
      try {
        await session.query('select pg_advisory_lock(hashtext($1))', [`${NAME}:${driver}`]);
        expect(await free()).toBe(false);
        expect((await session.query('select pg_advisory_unlock(hashtext($1)) as ok', [`${NAME}:${driver}`])).rows).toEqual([{ ok: true }]);
      } finally {
        session.release();
      }
      expect(await free()).toBe(true);
    });

    it('ends a deadlock by failing one transaction, and the other commits', async () => {
      const { database } = connected(driver);
      await database.insert(items).values([{ id: 50, label: 'a' }, { id: 51, label: 'b' }]);
      const [firstHas, secondHas] = [gate(), gate()];
      const crossing = (mine: number, theirs: number, have: ReturnType<typeof gate>, wait: ReturnType<typeof gate>) =>
        failure(database.transaction(async (tx) => {
          await tx.update(items).set({ label: `by ${mine}` }).where(eq(items.id, mine));
          have.pass();
          await wait.passed;
          await tx.update(items).set({ label: `by ${mine}` }).where(eq(items.id, theirs));
        }));
      const outcomes = await Promise.all([crossing(50, 51, firstHas, secondHas), crossing(51, 50, secondHas, firstHas)]);
      expect(outcomes.filter((outcome) => outcome === null)).toHaveLength(1);
      expect(outcomes.filter(Boolean).map(codeOf)).toEqual(['40P01']);
      /* Both rows are the winner's. */
      expect(new Set((await database.select({ label: items.label }).from(items)).map((row) => row.label)).size).toBe(1);
      await database.delete(items);
    });

    it('drops an idle connection that was cut, and opens another', async () => {
      const { database, pool } = connected(driver);
      const by = connected(driver).database;
      const tag = `${NAME}_idle_${driver}`;
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const client = await pool.connect();
      await client.query(`set application_name = '${tag}'`);
      const pid = Number((await client.query('select pg_backend_pid() as pid')).rows[0].pid);
      client.release();
      expect(pool.idleCount).toBe(1);
      await cut(by, pid, tag);
      await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(expect.stringContaining('idle client dropped')), { timeout: 5_000 });
      expect(pool.totalCount).toBe(0);
      expect(await pidOf(database)).not.toBe(pid);
    });
  });

  it('pg: a connection cut during a query fails that transaction only, and leaves the pool usable', async () => {
    const { database, pool } = connected('pg');
    const by = connected('pg').database;
    const tag = `${NAME}_busy`;
    let pid = 0;
    const started = gate();
    const work = failure(database.transaction(async (tx) => {
      await tx.execute(sql.raw(`set local application_name = '${tag}'`));
      pid = await pidOf(tx);
      await tx.insert(items).values({ id: 60, label: 'lost' });
      started.pass();
      await tx.execute(sql`select pg_sleep(20)`);
    }));
    await started.passed;
    await cut(by, pid, tag);
    expect(await work).toBeInstanceOf(Error);
    expect(await pidOf(database)).not.toBe(pid);
    expect(await database.select().from(items)).toEqual([]);
    expect(pool.totalCount).toBe(1);
  });

  it('pg: a query waits for a free connection, not forever', async () => {
    const { pool } = connected('pg');
    /* Two, not the real limit, so this test opens few connections. */
    Object.assign((pool as unknown as { options: object }).options, { max: 2, connectionTimeoutMillis: 200 });
    const held = [await pool.connect(), await pool.connect()];
    try {
      await expect(pool.query('select 1')).rejects.toThrow('timeout exceeded when trying to connect');
    } finally {
      held.forEach((client) => client.release());
    }
    expect((await pool.query('select 1 as one')).rows).toEqual([{ one: 1 }]);
  });

  describe.each(DRIVERS)('migrations with %s', (driver) => {
    const total = JSON.parse(readFileSync(join(process.cwd(), 'db/migrations/meta/_journal.json'), 'utf8')).entries.length as number;

    /** A database of this test's own, and how to run a command on it. */
    async function fresh() {
      const name = `${NAME}_${driver}_${databases.length}`;
      databases.push(name);
      console.log(`migration database: ${name}`);
      await onServer(`create database ${name}`);
      const url = urlOf(name);
      /* For Neon's commands, a port nothing answers on: only its proxy, which goes to its own target, can reach the database. */
      const address = new URL(url);
      if (driver === 'neon') address.port = '9';
      const run = (...args: string[]) => {
        const result = spawnSync(process.execPath, args, {
          encoding: 'utf8',
          timeout: 110_000,
          /* The driver, addresses and proxy are set here; other settings can still come from the environment or env files. */
          env: {
            ...process.env, NODE_ENV: 'development', VERCEL: '', VERCEL_ENV: '', DB_DRIVER: driver,
            DATABASE_URL: address.toString(), DATABASE_URL_UNPOOLED: address.toString(),
            /* With pg, a proxy that answers nothing: it must not be used. */
            DATABASE_WS_PROXY: driver === 'neon' ? process.env.TEST_WS_PROXY ?? '' : '127.0.0.1:9/v2',
          },
        });
        return { status: result.status, output: result.stdout + result.stderr };
      };
      const query = async (text: string) => {
        const pool = createPool(url, driver);
        try {
          return (await pool.query(text)).rows;
        } finally {
          await pool.end();
        }
      };
      return { name, run, query };
    }

    it('drizzle-kit applies every migration, once', async () => {
      const { run, query } = await fresh();
      for (let time = 0; time < 2; time += 1) {
        const { status, output } = run('node_modules/drizzle-kit/bin.cjs', 'migrate');
        expect(output).toContain(driver === 'pg' ? "Using 'pg' driver" : "Using '@neondatabase/serverless' driver");
        expect(status).toBe(0);
        expect(await query('select count(*)::int as n from drizzle.__drizzle_migrations')).toEqual([{ n: total }]);
      }
    }, 240_000);

    it('db:deploy applies them, builds the search indexes, and finds nothing left', async () => {
      const { name, run, query } = await fresh();
      const deploy = () => run('--import', 'tsx', 'scripts/database-cutover-cli.mts', 'deploy');
      const first = deploy();
      expect(first.output).toContain(`database: ${new URL(TEST_DATABASE_URL!).hostname}/${name}`);
      expect(first.output).toContain('chunk_embedding_bit_idx=built');
      expect(first.status).toBe(0);
      const second = deploy();
      expect(second.output).toContain('applied: nothing pending');
      expect(second.output).toContain('chunk_embedding_bit_idx=valid');
      expect(second.status).toBe(0);
      expect(await query('select count(*)::int as n from drizzle.__drizzle_migrations')).toEqual([{ n: total }]);

      /* The guard on a wrong target still comes first. */
      const wrong = run('--import', 'tsx', 'scripts/database-cutover-cli.mts', 'drop-legacy', '--confirm=another');
      expect(wrong.output).toContain(`refused: pass --confirm=`);
      expect(wrong.status).toBe(1);
    }, 240_000);
  });

  it('the commands refuse an unknown driver', () => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/database-cutover-cli.mts', 'status'], {
      encoding: 'utf8',
      env: { ...process.env, DB_DRIVER: 'postgres', DATABASE_URL: 'postgres://u:p@127.0.0.1:9/none', DATABASE_URL_UNPOOLED: 'postgres://u:p@127.0.0.1:9/none' },
    });
    expect(result.stderr).toContain('refused: DB_DRIVER must be "neon" or "pg"');
    expect(result.status).toBe(1);
  }, 60_000);
});
