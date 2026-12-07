/**
 * `db()` in development (lib/infra/db.ts): one pool for the process, whose
 * driver, address and proxy stay what they were first. A change is refused
 * until a restart, never answered from another pool. Every other mode is
 * here too, as it was: each copy of the module keeps the first pool it made.
 *
 * Both real drivers run, against a Postgres in memory
 * (tests/fixtures/fake-postgres.ts): nothing goes to a network.
 *
 * "Same copy" calls `db()` again without loading the module again. "Loaded
 * again" is a new copy, as `next dev` makes after most compilations. Each
 * finds what the other cannot.
 */
import { neonConfig, Pool as NeonPool } from '@neondatabase/serverless';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakePostgres } from '../fixtures/fake-postgres';

type Module = typeof import('@/lib/infra/db');
type Pool = ReturnType<Module['createPool']>;

const RESTART = 'the database settings changed since this development server started; restart it';
const STATE = Symbol.for('re0.development-database');
const SECRET = 's3cret';
const ONE = `postgres://u:${SECRET}@127.0.0.1:4001/one`;
const TWO = `postgres://u:${SECRET}@127.0.0.1:4002/two`;
const A = '127.0.0.1:5001/a';
const B = '127.0.0.1:5002/b';

interface Setting {
  driver?: string;
  url?: string;
  proxy?: string;
}
/** Sets all three at once; one left out is unset. */
function use({ driver, url, proxy }: Setting): void {
  vi.stubEnv('DB_DRIVER', driver);
  vi.stubEnv('DATABASE_URL', url);
  vi.stubEnv('DATABASE_WS_PROXY', proxy);
}

/** How Neon's driver comes, whatever the run set up (tests/fixtures/local-postgres.ts), and a copy of that to put back. */
const DEFAULTS = { wsProxy: (host: string) => `${host}/v2`, useSecureWebSocket: true, pipelineTLS: false, pipelineConnect: 'password' as const };
const driverSettings = () => ({ wsProxy: neonConfig.wsProxy, useSecureWebSocket: neonConfig.useSecureWebSocket, pipelineTLS: neonConfig.pipelineTLS, pipelineConnect: neonConfig.pipelineConnect });
const before = driverSettings();
/** Where the driver would connect now. */
const proxyOf = () => (neonConfig.wsProxy as (host: string) => string)('direct.example');

let server: FakePostgres;
let pools: Set<Pool>;

beforeEach(() => {
  Object.assign(neonConfig, DEFAULTS);
  vi.stubEnv('NODE_ENV', 'development');
  use({ url: ONE });
  server = new FakePostgres();
  server.install();
  /* Every pool gets one `error` listener as it is made, so this sees each pool. */
  pools = new Set();
  for (const Class of [NeonPool, pg.Pool]) {
    const on = Class.prototype.on as (this: unknown, ...args: unknown[]) => unknown;
    vi.spyOn(Class.prototype as unknown as { on: typeof on }, 'on').mockImplementation(function (this: unknown, ...args) {
      if (args[0] === 'error') pools.add(this as Pool);
      return on.apply(this, args);
    });
  }
});

afterEach(async () => {
  await Promise.all([...pools].map((pool) => (pool.ending ? undefined : pool.end())));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  Object.assign(neonConfig, before);
  delete (globalThis as Record<symbol, unknown>)[STATE];
});

/** A copy of the module of its own. */
async function load(): Promise<Module> {
  vi.resetModules();
  return import('@/lib/infra/db');
}
const clientOf = (module: Module): Pool => module.db().$client;

/**
 * An environment that answers the first time any of the three settings is
 * read, and something else after that, as if it changed within one call.
 */
async function changingWhenReadAgain<T>(then: Setting, work: () => T): Promise<{ result: T; reads: string[] }> {
  const real = process.env;
  const after: Record<string, string | undefined> = { DB_DRIVER: then.driver, DATABASE_URL: then.url, DATABASE_WS_PROXY: then.proxy };
  const reads: string[] = [];
  process.env = new Proxy(real, {
    get(target, name: string) {
      if (!(name in after)) return Reflect.get(target, name) as unknown;
      const again = reads.includes(name);
      reads.push(name);
      return again ? after[name] : Reflect.get(target, name);
    },
  });
  try {
    return { result: work(), reads: [...reads] };
  } finally {
    process.env = real;
  }
}
const ALL_THREE = ['DATABASE_URL', 'DATABASE_WS_PROXY', 'DB_DRIVER'];

/** Refused, with the same words each time and none of the settings, and nothing made or opened. */
function expectRefused(work: () => unknown): void {
  const [made, opened, settings] = [pools.size, server.connections.length, driverSettings()];
  let message = '';
  try {
    work();
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toBe(RESTART);
  for (const setting of [SECRET, '4001', '4002', A, B]) expect(message).not.toContain(setting);
  expect([pools.size, server.connections.length]).toEqual([made, opened]);
  expect(driverSettings()).toEqual(settings);
}

const to = (url: string, via: string) => ({ to: via, database: new URL(url).pathname.slice(1) });

const COPIES: [string, (module: Module) => Promise<Module>][] = [
  ['same copy', async (module) => module],
  ['loaded again', load],
];

describe.each(COPIES)('development, %s', (_, next) => {
  it.each<[string, Setting, Setting]>([
    ['the driver, from pg to Neon', { driver: 'pg', url: ONE }, { url: ONE }],
    ['the driver, from Neon to pg', { url: ONE }, { driver: 'pg', url: ONE }],
    ['the address, with pg', { driver: 'pg', url: ONE }, { driver: 'pg', url: TWO }],
    ['the address, with Neon', { url: ONE }, { url: TWO }],
    ['the address, to one that differs only in its password', { driver: 'pg', url: ONE }, { driver: 'pg', url: ONE.replace(SECRET, 'other') }],
    ['the proxy, from one to another', { url: ONE, proxy: A }, { url: ONE, proxy: B }],
    ['the proxy, removed', { url: ONE, proxy: A }, { url: ONE }],
    ['the proxy, emptied', { url: ONE, proxy: A }, { url: ONE, proxy: '' }],
    ['the proxy, added', { url: ONE }, { url: ONE, proxy: A }],
    ['all three, from Neon', { url: ONE, proxy: A }, { driver: 'pg', url: TWO, proxy: B }],
    ['all three, from pg', { driver: 'pg', url: ONE, proxy: A }, { url: TWO, proxy: B }],
    ['the driver, to one that does not exist', { url: ONE }, { driver: 'postgres', url: ONE }],
    ['the driver, emptied', { url: ONE }, { driver: '', url: ONE }],
    ['the driver, from pg to one that does not exist', { driver: 'pg', url: ONE }, { driver: 'PG', url: ONE }],
    ['the driver, to one that does not exist, and the address', { url: ONE }, { driver: 'postgres', url: TWO }],
    ['the driver, to one that does not exist, with no address', { driver: 'pg', url: ONE }, { driver: 'postgres' }],
    ['the address, removed', { driver: 'pg', url: ONE }, { driver: 'pg' }],
  ])('refuses a change of %s, and takes the first settings back', async (_label, first, changed) => {
    use(first);
    let module = await load();
    const pool = clientOf(module);
    expect(clientOf(module)).toBe(pool);

    use(changed);
    module = await next(module);
    expectRefused(() => module.db());
    expectRefused(() => module.db());

    use(first);
    module = await next(module);
    expect(clientOf(module)).toBe(pool);
    expect(pools.size).toBe(1);
    expect(pool.listenerCount('error')).toBe(1);
  });

  it.each<[string, Setting, Setting]>([
    ['Neon with no proxy, unset and then empty', { url: ONE }, { url: ONE, proxy: '' }],
    ['Neon with no proxy, empty and then unset', { url: ONE, proxy: '' }, { url: ONE }],
    ['Neon, unset and then by name', { url: ONE }, { driver: 'neon', url: ONE }],
    ['pg, whose proxy does nothing: added', { driver: 'pg', url: ONE }, { driver: 'pg', url: ONE, proxy: A }],
    ['pg, whose proxy does nothing: changed', { driver: 'pg', url: ONE, proxy: A }, { driver: 'pg', url: ONE, proxy: B }],
    ['pg, whose proxy does nothing: removed', { driver: 'pg', url: ONE, proxy: A }, { driver: 'pg', url: ONE }],
  ])('keeps its pool when nothing it uses changed (%s)', async (_label, first, same) => {
    use(first);
    let module = await load();
    const pool = clientOf(module);
    expect(clientOf(module)).toBe(pool);
    use(same);
    module = await next(module);
    expect(clientOf(module)).toBe(pool);
    expect(clientOf(module)).toBe(pool);
    expect(pools.size).toBe(1);
    expect(pool.listenerCount('error')).toBe(1);
    expect(proxyOf()).toBe('direct.example/v2');
  });

  it.each<[string, Setting, string, Setting]>([
    ['no address', {}, 'DATABASE_URL is not set', { driver: 'pg', url: ONE }],
    ['an unknown driver and no address: the driver is checked first', { driver: 'postgres' }, 'DB_DRIVER must be "neon" or "pg"', { driver: 'pg', url: ONE }],
    ['an empty driver', { driver: '', url: ONE }, 'DB_DRIVER must be "neon" or "pg"', { url: ONE }],
    ['an unknown driver', { driver: 'postgres', url: ONE }, 'DB_DRIVER must be "neon" or "pg"', { driver: 'pg', url: ONE }],
    ['an address pg cannot use', { driver: 'pg', url: 'postgres://u:p@elsewhere.example/one' }, 'must say sslmode', { driver: 'pg', url: ONE }],
  ])('records nothing while the first settings cannot be used (%s), and then takes the fixed ones', async (_label, wrong, problem, fixed) => {
    use(wrong);
    let module = await load();
    expect(() => module.db()).toThrow(problem);
    expect(() => module.db()).toThrow(problem);
    expect(pools.size).toBe(0);
    use(fixed);
    module = await next(module);
    const pool = clientOf(module);
    expect(clientOf(module)).toBe(pool);
    use({ ...fixed, url: TWO });
    module = await next(module);
    expectRefused(() => module.db());
  });

  it('keeps the proxy Neon was set up with when its pool could not be made, and nothing else', async () => {
    use({ url: ONE, proxy: A });
    let module = await load();
    vi.mocked(NeonPool.prototype.on).mockImplementationOnce(() => {
      throw new Error('no pool this time');
    });
    expect(() => module.db()).toThrow('no pool this time');
    expect(proxyOf()).toBe(A);

    use({ url: TWO, proxy: B });
    module = await next(module);
    expectRefused(() => module.db());
    expectRefused(() => module.db());

    /* The address was never recorded; the proxy was. */
    use({ url: TWO, proxy: A });
    module = await next(module);
    const pool = clientOf(module);
    expect(clientOf(module)).toBe(pool);
    await module.db().execute(sql`select 1`);
    expect(server.connections).toEqual([to(TWO, `ws://${A}`)]);
  });

  it('started with pg, refuses Neon before its driver is set up', async () => {
    use({ driver: 'pg', url: ONE });
    let module = await load();
    const pool = clientOf(module);
    expect(clientOf(module)).toBe(pool);
    use({ url: ONE, proxy: A });
    module = await next(module);
    expectRefused(() => module.db());
    expectRefused(() => module.db());
    expect(proxyOf()).toBe('direct.example/v2');

    /* A Neon pool asked for by itself still works, and settles the proxy. */
    const own = module.createPool(TWO, 'neon');
    await own.query('select 1');
    expect(server.connections).toEqual([to(TWO, `ws://${A}`)]);
    vi.stubEnv('DATABASE_WS_PROXY', B);
    module = await next(module);
    expectRefused(() => module.createPool(TWO, 'neon'));
    expectRefused(() => module.db());
    use({ driver: 'pg', url: ONE });
    expect(clientOf(await next(module))).toBe(pool);
  });

  it('createPool first: it settles only the proxy, and db() has a pool of its own', async () => {
    use({ url: ONE, proxy: A });
    let module = await load();
    const own = module.createPool(TWO);
    const another = module.createPool(TWO);
    expect(another).not.toBe(own);
    expect(proxyOf()).toBe(A);

    vi.stubEnv('DATABASE_WS_PROXY', B);
    module = await next(module);
    expectRefused(() => module.db());
    expectRefused(() => module.createPool(ONE));
    vi.stubEnv('DATABASE_WS_PROXY', A);
    module = await next(module);
    const shared = clientOf(module);
    expect(clientOf(module)).toBe(shared);
    expect([own, another]).not.toContain(shared);
    expect(pools.size).toBe(3);
    for (const pool of pools) expect(pool.listenerCount('error')).toBe(1);
  });

  it('db() first: createPool may use another address or pg, never another proxy', async () => {
    use({ url: ONE, proxy: A });
    let module = await load();
    const shared = clientOf(module);
    expect(clientOf(module)).toBe(shared);
    module = await next(module);
    const elsewhere = module.createPool(TWO);
    const tcp = module.createPool(TWO, 'pg');
    await Promise.all([elsewhere.query('select 1'), tcp.query('select 1')]);
    expect(server.connections).toEqual(expect.arrayContaining([to(TWO, `ws://${A}`), to(TWO, 'tcp:127.0.0.1:4002')]));
    expect(new Set([shared, elsewhere, tcp]).size).toBe(3);
    expect(clientOf(module)).toBe(shared);

    for (const proxy of [B, '', undefined]) {
      vi.stubEnv('DATABASE_WS_PROXY', proxy);
      module = await next(module);
      expectRefused(() => module.createPool(TWO));
      expectRefused(() => module.db());
      /* pg does not use one. */
      const made = module.createPool(TWO, 'pg');
      expect(made).toBeInstanceOf(pg.Pool);
    }
    expect(proxyOf()).toBe(A);
  });

  it('no proxy first: the driver connects directly, and one added later is refused', async () => {
    const direct = 'postgres://u:p@direct.example/one';
    use({ url: direct });
    let module = await load();
    await module.db().execute(sql`select 1`);
    expect(server.connections).toEqual([to(direct, 'wss://direct.example/v2')]);
    use({ url: direct, proxy: A });
    module = await next(module);
    expectRefused(() => module.db());
    expectRefused(() => module.createPool(direct));
    expect(driverSettings()).toMatchObject({ useSecureWebSocket: true, pipelineConnect: 'password' });
    expect(proxyOf()).toBe('direct.example/v2');
  });

  it.each<[string, Setting, string]>([
    ['neon', { url: ONE, proxy: A }, `ws://${A}`],
    ['pg', { driver: 'pg', url: ONE }, 'tcp:127.0.0.1:4001'],
  ])('%s: what it handed out goes on as it was through a change, in a query and in a transaction', async (_label, first, via) => {
    use(first);
    let module = await load();
    const database = module.db();
    const pool = database.$client;
    expect(clientOf(module)).toBe(pool);

    const query = server.hold('during a query');
    /* Drizzle asks only once it is awaited. */
    const asked = database.execute(sql`select 1 /* during a query */`).then(() => undefined);
    await query.reached;
    use({ driver: first.driver === 'pg' ? undefined : 'pg', url: TWO, proxy: B });
    module = await next(module);
    expectRefused(() => module.db());
    /* Its next connection, opened while that one is busy, is to the same place. */
    await database.execute(sql`select 2`);
    expectRefused(() => module.db());
    query.release();
    await asked;

    const inside = server.hold('inside a transaction');
    const work = database.transaction(async (tx) => {
      await tx.execute(sql`select 3 /* inside a transaction */`);
      await tx.execute(sql`select 4`);
    });
    await inside.reached;
    expectRefused(() => module.db());
    use({ ...first, url: TWO });
    expectRefused(() => module.db());
    await Promise.all([database.execute(sql`select 5`), database.execute(sql`select 6`)]);
    inside.release();
    await work;

    expect(server.connections.length).toBeGreaterThanOrEqual(3);
    expect(new Set(server.connections.map((connection) => JSON.stringify(connection)))).toEqual(new Set([JSON.stringify(to(ONE, via))]));
    expect(server.queries.filter((text) => /^(begin|commit|rollback)/.test(text)).map((text) => text.trim())).toEqual(['begin', 'commit']);
    expect(pools.size).toBe(1);
    use(first);
    expect(clientOf(await next(module))).toBe(pool);
  });
});

describe('development', () => {
  it.each<[string, Setting, Setting, string]>([
    ['neon', { url: ONE, proxy: A }, { driver: 'pg', url: TWO, proxy: B }, `ws://${A}`],
    ['neon with no proxy', { url: 'postgres://u:p@direct.example/one' }, { url: TWO, proxy: B }, 'wss://direct.example/v2'],
    ['pg', { driver: 'pg', url: ONE }, { url: TWO, proxy: B }, 'tcp:127.0.0.1:4001'],
  ])('%s: a call reads each setting once and goes by what it read', async (_label, first, then, via) => {
    use(first);
    const module = await load();
    /* The first call makes the pool; the second only checks it. */
    for (let time = 0; time < 2; time += 1) {
      const { result, reads } = await changingWhenReadAgain(then, () => module.db());
      expect([...reads].sort()).toEqual(ALL_THREE);
      await result.execute(sql`select 1`);
    }
    expect(pools.size).toBe(1);
    expect([...pools][0]).toBeInstanceOf(first.driver === 'pg' ? pg.Pool : NeonPool);
    expect(server.connections).toEqual([to(first.url!, via)]);
    expect(proxyOf()).toBe(first.proxy ?? 'direct.example/v2');

    /* A refused call reads them once too. */
    use(then);
    const refused = await changingWhenReadAgain(first, () => {
      try {
        return module.db();
      } catch (error) {
        return (error as Error).message;
      }
    });
    expect(refused).toMatchObject({ result: RESTART });
    expect([...refused.reads].sort()).toEqual(ALL_THREE);
  });

  it('createPool reads the proxy once for Neon, and not at all for pg', async () => {
    use({ url: ONE, proxy: A });
    const module = await load();
    const neon = await changingWhenReadAgain({ url: TWO, proxy: B }, () => module.createPool(TWO, 'neon'));
    expect(neon.reads).toEqual(['DATABASE_WS_PROXY']);
    await neon.result.query('select 1');
    expect(server.connections).toEqual([to(TWO, `ws://${A}`)]);
    const again = await changingWhenReadAgain({ url: TWO, proxy: B }, () => module.createPool(ONE, 'neon'));
    expect(again.reads).toEqual(['DATABASE_WS_PROXY']);
    const tcp = await changingWhenReadAgain({ url: TWO, proxy: B }, () => module.createPool(TWO, 'pg'));
    expect(tcp.reads).toEqual([]);
  });

  it.each<[string, Setting, string]>([
    ['neon', { url: ONE, proxy: A }, `ws://${A}`],
    ['pg', { driver: 'pg', url: ONE }, 'tcp:127.0.0.1:4001'],
  ])('%s: of many calls at once, each gets the first pool or is refused, by its own settings', async (_label, first, via) => {
    use(first);
    const copies = [await load(), await load()];
    const other = first.driver === 'pg' ? undefined : 'pg';
    /* Each call with what the environment says just then, and whether that is what it was first. */
    const asked: [Setting, boolean][] = [
      [first, true],
      [{ ...first, driver: other }, false],
      [first, true],
      [{ ...first, url: TWO }, false],
      [{ ...first, driver: 'postgres' }, false],
      [{ driver: other, url: TWO, proxy: B }, false],
      [first, true],
      [{ ...first, proxy: B }, first.driver === 'pg'],
    ];
    const calls = [...asked, ...asked].map(async ([setting], at) => {
      await Promise.resolve();
      use(setting);
      let database: ReturnType<Module['db']>;
      try {
        database = copies[at % 2]!.db();
      } catch (error) {
        return (error as Error).message;
      }
      const pool = database.$client;
      await database.execute(sql`select 1`);
      return pool;
    });
    const results = await Promise.all(calls);
    const shared = results[0] as Pool;
    expect(shared).toBeInstanceOf(first.driver === 'pg' ? pg.Pool : NeonPool);
    expect(shared).not.toBeInstanceOf(first.driver === 'pg' ? NeonPool : pg.Pool);
    for (const [at, [, allowed]] of [...asked, ...asked].entries()) {
      if (allowed) expect(results[at], `call ${at}`).toBe(shared);
      else expect(results[at], `call ${at}`).toBe(RESTART);
    }
    expect(pools).toEqual(new Set([shared]));
    expect(new Set(server.connections.map((connection) => JSON.stringify(connection)))).toEqual(new Set([JSON.stringify(to(ONE, via))]));
  });

  it.each<[string, Setting]>([
    ['neon', { url: ONE, proxy: A }],
    ['pg', { driver: 'pg', url: ONE }],
  ])('%s: copies loaded together, and loaded again and again, share one pool with one listener', async (_label, setting) => {
    use(setting);
    const copies = [await load(), await load()];
    expect(copies[0]).not.toBe(copies[1]);
    const together = await Promise.all(copies.flatMap((module) => [0, 1].map(async () => clientOf(module))));
    expect(new Set(together).size).toBe(1);
    for (let time = 0; time < 8; time += 1) expect(clientOf(await load())).toBe(together[0]);
    expect(pools).toEqual(new Set([together[0]]));
    expect(together[0]!.listenerCount('error')).toBe(1);
    /* Either copy sees a change. */
    use({ ...setting, url: TWO });
    for (const module of copies) expectRefused(() => module.db());
  });

  it('uses what is set when db() is first called, not when the module was loaded', async () => {
    use({ driver: 'pg', url: TWO, proxy: A });
    const module = await load();
    expect(proxyOf()).toBe('direct.example/v2');
    use({ url: ONE, proxy: B });
    await module.db().execute(sql`select 1`);
    await module.db().execute(sql`select 2`);
    expect(server.connections).toEqual([to(ONE, `ws://${B}`)]);
    use({ driver: 'pg', url: TWO, proxy: A });
    expectRefused(() => module.db());
  });

  it('loading copies changes nothing in the driver', async () => {
    for (const proxy of [A, B, undefined, '']) {
      use({ url: ONE, proxy });
      const found = driverSettings();
      await load();
      expect(driverSettings()).toEqual(found);
    }
    expect((globalThis as Record<symbol, unknown>)[STATE]).toBeUndefined();

    use({ url: ONE, proxy: A });
    (await load()).db();
    const settled = driverSettings();
    for (const proxy of [B, undefined, A]) {
      use({ url: ONE, proxy });
      await load();
      expect(driverSettings()).toEqual(settled);
    }
  });
});

describe.each(['production', 'test', undefined, 'staging'])('NODE_ENV=%s is as it was', (environment) => {
  beforeEach(() => vi.stubEnv('NODE_ENV', environment));

  it.each<[string, Setting, Setting]>([
    ['Neon, to another address', { url: ONE }, { url: TWO }],
    ['pg, to another address', { driver: 'pg', url: ONE }, { driver: 'pg', url: TWO }],
    ['pg, to Neon', { driver: 'pg', url: ONE }, { url: ONE }],
    ['Neon, to pg', { url: ONE }, { driver: 'pg', url: ONE }],
    ['Neon, to another proxy', { url: ONE, proxy: A }, { url: ONE, proxy: B }],
    ['pg, to another proxy', { driver: 'pg', url: ONE, proxy: A }, { driver: 'pg', url: ONE, proxy: B }],
    ['Neon, to nothing that works', { url: ONE }, { driver: 'postgres', url: ONE }],
  ])('a copy keeps its first pool whatever changes, and the next copy has its own (%s)', async (_label, first, changed) => {
    const symbols = Object.getOwnPropertySymbols(globalThis);
    use(first);
    const module = await load();
    const pool = clientOf(module);
    expect(clientOf(module)).toBe(pool);
    use(changed);
    expect(clientOf(module)).toBe(pool);
    expect(clientOf(module)).toBe(pool);
    expect(pool).toBeInstanceOf(first.driver === 'pg' ? pg.Pool : NeonPool);

    use(changed.driver === 'postgres' ? first : changed);
    const again = await load();
    const other = clientOf(again);
    expect(other).not.toBe(pool);
    expect(clientOf(again)).toBe(other);
    expect(clientOf(module)).toBe(pool);
    expect(pools).toEqual(new Set([pool, other]));
    for (const made of pools) expect(made.listenerCount('error')).toBe(1);
    expect(Object.getOwnPropertySymbols(globalThis)).toEqual(symbols);
  });

  it('sets up the proxy as each copy is loaded, except in production, and createPool checks nothing', async () => {
    const symbols = Object.getOwnPropertySymbols(globalThis);
    const direct = 'direct.example/v2';
    const proxied = environment !== 'production';
    use({ url: ONE, proxy: A });
    const module = await load();
    expect(proxyOf()).toBe(proxied ? A : direct);
    expect(neonConfig.useSecureWebSocket).toBe(!proxied);
    use({ url: ONE, proxy: B });
    expect(module.createPool(ONE, 'neon')).toBeInstanceOf(NeonPool);
    module.db();
    expect(proxyOf()).toBe(proxied ? A : direct);
    await load();
    expect(proxyOf()).toBe(proxied ? B : direct);
    use({ url: ONE });
    await load();
    expect(proxyOf()).toBe(proxied ? B : direct);
    expect(Object.getOwnPropertySymbols(globalThis)).toEqual(symbols);
  });
});
