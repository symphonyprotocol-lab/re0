import { drizzle as neonDrizzle } from 'drizzle-orm/neon-serverless';
import { drizzle as pgDrizzle } from 'drizzle-orm/node-postgres';
import { neonConfig, Pool } from '@neondatabase/serverless';
import pg from 'pg';
import * as schema from '@/db/schema';
import { databaseDriver, PG_CONNECT_TIMEOUT_MS, PG_IDLE_TIMEOUT_MS, PG_POOL_MAX, pgConnection, type DatabaseDriver } from '@/lib/infra/db-driver';

/*
 * Local development against a plain Postgres (a Docker pgvector container
 * behind tests/fixtures/wsproxy.mjs) instead of Neon: set DATABASE_WS_PROXY
 * to the proxy's `host:port/v2`. Ignored in production builds, and never
 * used by DB_DRIVER=pg. In development it is set once, by `settleNeonProxy`.
 */
function useNeonProxy(proxy: string): void {
  neonConfig.wsProxy = () => proxy;
  neonConfig.useSecureWebSocket = false;
  neonConfig.pipelineTLS = false;
  neonConfig.pipelineConnect = false;
}

const wsProxy = process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'development' ? process.env.DATABASE_WS_PROXY : undefined;
if (wsProxy) useNeonProxy(wsProxy);

/**
 * The only place the app constructs a database driver, the one DB_DRIVER
 * names (db-driver.ts): by default Neon over WebSockets, so interactive
 * transactions work (the credit ledger needs them), or `pg` for a plain
 * Postgres. Locally the integration tests point Neon's at a container
 * through tests/fixtures/local-postgres.ts.
 *
 * Neon's driver is `pg` over another transport, with the same pool, results
 * and type parsers, so the rest of the app sees one type, Neon's.
 */
let pool: Pool | undefined;

/**
 * A pool whose idle clients may be cut off (a Neon compute scaling to zero,
 * a proxy restart). pg emits that as an `error` on the pool; with no listener
 * an EventEmitter `error` is an uncaught exception that takes the whole
 * instance down, every stream on it included. The broken client is already
 * discarded, so logging is all there is to do; the next query opens a new one.
 */
export function createPool(connectionString: string, driver: DatabaseDriver = databaseDriver()): Pool {
  if (driver === 'neon' && process.env.NODE_ENV === 'development') settleNeonProxy(process.env.DATABASE_WS_PROXY || null);
  return makePool(connectionString, driver);
}

function makePool(connectionString: string, driver: DatabaseDriver): Pool {
  const created = driver === 'pg' ? createPgPool(connectionString) : new Pool({ connectionString });
  created.on('error', (error: Error) => {
    console.error(`database pool: idle client dropped (${error.message})`);
  });
  return created;
}

/**
 * While a client is in use the pool does not listen for its `error`, and
 * `pg` emits one when the connection is cut, even with a query to fail. So
 * each client keeps a listener of its own; the query still fails, and the
 * pool drops the client when it is given back.
 */
function createPgPool(connectionString: string): Pool {
  const created = new pg.Pool({
    ...pgConnection(connectionString),
    max: PG_POOL_MAX,
    connectionTimeoutMillis: PG_CONNECT_TIMEOUT_MS,
    idleTimeoutMillis: PG_IDLE_TIMEOUT_MS,
    keepAlive: true,
  });
  created.on('connect', (client) => {
    client.on('error', () => undefined);
  });
  return created as unknown as Pool;
}

/**
 * `next dev` runs this module again after most compilations, so `pool` above
 * starts empty each time, and a new pool each time could open too many
 * connections. In development, and only there, the process has one pool for
 * `db()`, with the settings it was made for, where every copy of this module
 * finds it.
 *
 * Neon's proxy is the driver's own setting, read for each new connection of
 * every pool. So it is set once and never changed, or a pool made earlier
 * would connect through a proxy that is not its own.
 */
interface Development {
  /** What Neon's driver was set up with first; null is no proxy. */
  neonProxy?: { proxy: string | null };
  /** `db()`'s pool. */
  shared?: Settings & { pool: Pool };
}

interface Settings {
  driver: DatabaseDriver;
  url: string;
  /** Only Neon's driver uses one. */
  proxy: string | null;
}

const DEVELOPMENT = Symbol.for('re0.development-database');
/** Says nothing about the settings: an address holds a password. */
const RESTART = 'the database settings changed since this development server started; restart it';

function development(): Development {
  return ((globalThis as typeof globalThis & { [DEVELOPMENT]?: Development })[DEVELOPMENT] ??= {});
}

/** Before any Neon pool is made in development: the first proxy of the process is the only one. Null is none. */
function settleNeonProxy(proxy: string | null): void {
  const state = development();
  if (state.neonProxy) {
    if (state.neonProxy.proxy !== proxy) throw new Error(RESTART);
    return;
  }
  state.neonProxy = { proxy };
  if (proxy) useNeonProxy(proxy);
}

/** What the environment says, the driver checked first. An unset and an empty proxy are both none. */
function settingsFrom(given: Pick<NodeJS.ProcessEnv, 'DB_DRIVER' | 'DATABASE_URL' | 'DATABASE_WS_PROXY'>): Settings {
  const driver = databaseDriver(given);
  if (!given.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  return { driver, url: given.DATABASE_URL, proxy: driver === 'neon' ? given.DATABASE_WS_PROXY || null : null };
}

/**
 * The development pool. The first call that can make it decides its settings;
 * every later one, from any copy of this module, checks them and refuses if
 * one is different, rather than answer from another database. A call reads
 * each setting once and goes by that alone, so it never mixes two sets.
 * Pools, queries and transactions already handed out are not checked again:
 * they go on with what they were made for.
 */
function developmentPool(): Pool {
  const { DB_DRIVER, DATABASE_URL, DATABASE_WS_PROXY } = process.env;
  const given = { DB_DRIVER, DATABASE_URL, DATABASE_WS_PROXY };
  const state = development();
  if (!state.shared) {
    const settings = settingsFrom(given);
    if (settings.driver === 'neon') settleNeonProxy(settings.proxy);
    state.shared = { ...settings, pool: makePool(settings.url, settings.driver) };
    return state.shared.pool;
  }
  let now: Settings | undefined;
  try {
    now = settingsFrom(given);
  } catch {
    /* Missing or invalid now: different from what it was. */
  }
  const { driver, url, proxy, pool: shared } = state.shared;
  if (!now || now.driver !== driver || now.url !== url || now.proxy !== proxy) throw new Error(RESTART);
  return shared;
}

function overNeon(target: Pool) {
  return neonDrizzle(target, { schema });
}

/** Drizzle over a pool `createPool` made, on that pool's own driver. */
export function databaseOn(target: Pool): ReturnType<typeof overNeon> {
  const made: unknown = target;
  if (made instanceof pg.Pool) return pgDrizzle(made, { schema }) as unknown as ReturnType<typeof overNeon>;
  return overNeon(target);
}

/** The pool `db()` runs on. The console's SQL page takes a connection of its own from it (lib/services/admin-sql.ts). */
export function currentPool(): Pool {
  if (process.env.NODE_ENV === 'development') return developmentPool();
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  pool ??= createPool(url);
  return pool;
}

export function db() {
  return databaseOn(currentPool());
}

export type Database = ReturnType<typeof db>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Executor = Database | Tx;
export { schema };
