import { TEST_DATABASE_URL } from './setup';
import { createServer, type AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '@/lib/infra/db';
import { countSealed, countUnfinished, KEY_COLUMNS, readState } from '../../scripts/dev/database.mjs';
import { localMigrations } from '../../scripts/migration-journal.mjs';

/*
 * What the local commands read, and their lock, on the test database, as the
 * app reaches it (DB_DRIVER=pg). A database that does not answer is tested
 * with a made-up address in tests/unit/local-dev-launch.test.ts, and below for
 * the lock, never with the test database's address.
 */
const migrations = resolve('db/migrations');

describe.skipIf(!TEST_DATABASE_URL)('the local database checks', () => {
  /* The suite's database has its tables but no list of migrations. */
  it('report every migration as missing without a list, and change nothing', async () => {
    const state = await readState(TEST_DATABASE_URL!, migrations);
    const local = localMigrations(migrations);
    expect(state.database).toBe(new URL(TEST_DATABASE_URL!).pathname.slice(1));
    expect(state.owner).not.toBe('');
    expect(state.identity).toMatch(/^\d+ \d+\.\d+$/);
    expect(state.applied).toEqual([]);
    expect(state.plan).toMatchObject({ missing: local.map((one) => one.tag), skipped: [], again: [], unknown: 0, repeated: [] });
    expect(state.plan.run).toEqual(local);
    /* The suite's database already has the rebuild's tables. */
    expect(state.deploy).toEqual({ archive: false, reason: 'public already holds the rebuild schema' });
    expect(await readState(TEST_DATABASE_URL!, migrations)).toEqual(state);
  });

  it('answer the same identity for every question', async () => {
    const { identity } = await readState(TEST_DATABASE_URL!, migrations);
    expect((await countSealed(TEST_DATABASE_URL!)).identity).toBe(identity);
    expect((await countUnfinished(TEST_DATABASE_URL!)).identity).toBe(identity);
  });
});

/* Tables with only what the counts look at, in a database of their own. */
describe.skipIf(!TEST_DATABASE_URL)('the counts', () => {
  const name = `own_${Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  const url = new URL(TEST_DATABASE_URL ?? 'postgres://unused/unused');
  url.pathname = `/${name}`;
  let pool: ReturnType<typeof createPool>;
  const onServer = async (statement: string) => {
    const server = createPool(TEST_DATABASE_URL!);
    try {
      await server.query(statement);
    } finally {
      await server.end();
    }
  };
  const sealed = async () => (await countSealed(url.toString())).sealed;
  const unfinished = async () => (await countUnfinished(url.toString())).unfinished;
  /** Every row's version in these tables: any write would change it. */
  const versions = async (tables: readonly string[]) =>
    Promise.all(tables.map(async (table) => (await pool.query(`select xmin::text, ctid::text, t::text as columns from ${table} t order by ctid`)).rows));

  beforeAll(async () => {
    await onServer(`create database ${name}`);
    pool = createPool(url.toString());
    for (const [table, column] of KEY_COLUMNS) await pool.query(`create table ${table} (${column} text)`);
    await pool.query('create table knowledge (status text)');
  }, 60_000);
  afterAll(async () => {
    await pool?.end();
    await onServer(`drop database if exists ${name}`);
  });

  it('find no encrypted value in empty tables, nulls and empty text', async () => {
    expect(await sealed()).toBe(0);
    for (const [table, column] of KEY_COLUMNS) await pool.query(`insert into ${table} (${column}) values (null), ('')`);
    expect(await sealed()).toBe(0);
  });

  it.each(KEY_COLUMNS.map(([table, column]) => [table, column] as const))('find one in %s.%s, and change nothing', async (table, column) => {
    await pool.query(`insert into ${table} (${column}) values ('FAKE_7d1c')`);
    const before = await versions([table]);
    const answer = await countSealed(url.toString());
    expect(answer.sealed).toBe(1);
    expect(JSON.stringify(answer)).not.toContain('FAKE_7d1c');
    expect(await versions([table])).toEqual(before);
    await pool.query(`delete from ${table} where ${column} = 'FAKE_7d1c'`);
  });

  it('find them in any other table whose column says so, in another schema too', async () => {
    await pool.query('create schema "odd ""schema"');
    await pool.query('create table "odd ""schema"."Old Table" ("Token_Encrypted" bytea, plain text)');
    await pool.query(`insert into "odd ""schema"."Old Table" values ('\\x01', 'x'), (null, 'y')`);
    expect(await sealed()).toBe(1);
    await pool.query('drop schema "odd ""schema" cascade');
    expect(await sealed()).toBe(0);
  });

  it('fail rather than answer when a column or table is not there', async () => {
    await pool.query('alter table redeem_code rename column code_sealed to code_elsewhere');
    await expect(sealed()).rejects.toThrow();
    await pool.query('alter table redeem_code rename column code_elsewhere to code_sealed');
    await pool.query('alter table knowledge rename to knowledge_elsewhere');
    await expect(unfinished()).rejects.toThrow();
    await pool.query('alter table knowledge_elsewhere rename to knowledge');
  });

  it.each([['pending', 1], ['processing', 1], ['ready', 0], ['failed', 0]] as const)('count a source that is %s as %i unfinished, and change nothing', async (status, count) => {
    await pool.query('insert into knowledge (status) values ($1)', [status]);
    const before = await versions(['knowledge']);
    expect(await unfinished()).toBe(count);
    expect(await versions(['knowledge'])).toEqual(before);
    await pool.query('delete from knowledge');
  });

  it('read the list of migrations, with rows that have no time', async () => {
    await pool.query('create schema drizzle');
    await pool.query('create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)');
    await pool.query("insert into drizzle.__drizzle_migrations (hash, created_at) values ('b', 1793606000000), ('a', null)");
    expect((await readState(url.toString(), migrations)).applied).toEqual([{ hash: 'b', createdAt: 1793606000000 }, { hash: 'a', createdAt: null }]);
    await pool.query('drop schema drizzle cascade');
  });

  describe('the lock', () => {
    type Lock = { check(): Promise<boolean>; release(): Promise<void> };
    type Take = (target: object, env: object, onLost: () => void) => Promise<Lock | null>;
    const take = async (onLost: () => void = () => {}) => {
      const load = (file: string) => import(/* @vite-ignore */ new URL(`../../scripts/dev/${file}`, import.meta.url).href);
      const { takeLock } = (await load('lock.mjs')) as { takeLock: Take };
      const { guardedEnv } = (await load('environment.mjs')) as { guardedEnv: () => object };
      return takeLock({ url: url.toString() }, guardedEnv(), onLost);
    };
    const holders = async () =>
      (await pool.query<{ pid: number; classid: number; objid: number }>("select pid, classid::int, objid::int from pg_locks where locktype = 'advisory' and granted and database = (select oid from pg_database where datname = current_database())")).rows;

    it('is held by one at a time, is not the tests\' own, and is free again once released', async () => {
      const first = (await take())!;
      expect(await first.check()).toBe(true);
      const [holder] = await holders();
      expect([holder!.classid, holder!.objid]).not.toEqual([7230, 1]);
      expect(await take()).toBeNull();
      expect(await first.check()).toBe(true);
      await first.release();
      const second = (await take())!;
      expect(await second.check()).toBe(true);
      await second.release();
    }, 30_000);

    it('says so when its connection is lost', async () => {
      let lost = 0;
      const lock = (await take(() => { lost += 1; }))!;
      const [holder] = await holders();
      await pool.query('select pg_terminate_backend($1)', [holder!.pid]);
      for (let i = 0; i < 100 && lost === 0; i += 1) await new Promise((next) => setTimeout(next, 50));
      expect([lost, await lock.check()]).toEqual([1, false]);
      await lock.release();
    }, 30_000);

    it('cannot be taken when nothing answers', async () => {
      const load = (file: string) => import(/* @vite-ignore */ new URL(`../../scripts/dev/${file}`, import.meta.url).href);
      const { takeLock } = (await load('lock.mjs')) as { takeLock: Take };
      const { guardedEnv } = (await load('environment.mjs')) as { guardedEnv: () => object };
      /* A made-up address, to a listener here that closes every connection. */
      let connections = 0;
      const server = createServer((socket) => {
        connections += 1;
        socket.destroy();
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      try {
        const { port } = server.address() as AddressInfo;
        await expect(takeLock({ url: `postgres://made-up:made-up@127.0.0.1:${port}/made_up` }, guardedEnv(), () => {})).rejects.toThrow();
        expect(connections).toBeGreaterThan(0);
      } finally {
        await new Promise((done) => server.close(done));
      }
    }, 30_000);
  });
});
