/**
 * Which driver reaches the database, and how `pg` connects. Used by the app
 * (db.ts), drizzle.config.ts and the database scripts, so it imports no
 * driver and nothing through the `@/` alias.
 *
 * `DB_DRIVER`:
 * - unset, or `neon`: Neon's serverless driver, over a WebSocket. Locally
 *   DATABASE_WS_PROXY puts a proxy in front of a plain Postgres.
 * - `pg`: node-postgres, straight to a plain Postgres over TCP.
 *   DATABASE_WS_PROXY is never used.
 * - anything else, an empty value too, is an error: a setting that did not
 *   come through must not choose a driver by itself.
 */
export type DatabaseDriver = 'neon' | 'pg';

export function databaseDriver(env: Record<string, string | undefined> = process.env): DatabaseDriver {
  const value = env.DB_DRIVER;
  if (value === undefined || value === 'neon') return 'neon';
  if (value === 'pg') return 'pg';
  /* Not repeated: it could be a connection string put in the wrong place. */
  throw new Error('DB_DRIVER must be "neon" or "pg"; leave it unset for Neon');
}

/**
 * Connections one pool keeps at most, as Neon's driver does by default.
 * Outside development each loaded copy of db.ts has a pool of its own, so a
 * process or a machine can hold more. Postgres allows 100 in all by default,
 * migrations, backups and people included.
 */
export const PG_POOL_MAX = 10;
/**
 * How long a query may wait for a connection, whether for a new one or for
 * one of the pool's to come free. Without a limit, an unreachable or
 * exhausted database leaves requests hanging.
 */
export const PG_CONNECT_TIMEOUT_MS = 15_000;
/** An unused connection is closed after this, as Neon's driver does by default. */
export const PG_IDLE_TIMEOUT_MS = 10_000;

/** What `pg` is given: every part spelled out. It still reads the variables in SESSION_VARIABLES by itself. */
export interface PgConnection {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: false | { rejectUnauthorized: true };
}

/**
 * Set, each would change the session or how it is opened, whatever the
 * string says: its settings, schema or role; a replication connection; its
 * name; how TLS starts; or another client altogether (libpq's).
 */
const SESSION_VARIABLES = ['PGOPTIONS', 'PGREPLICATION', 'PGAPPNAME', 'PGSSLNEGOTIATION', 'NODE_PG_FORCE_NATIVE'] as const;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);
/** Modes that encrypt. All of them check the certificate and its host name here, `require` too. */
const VERIFIED = new Set(['require', 'verify-ca', 'verify-full']);

/**
 * A connection string for `pg`, taken apart and checked.
 *
 * `pg` would fill gaps from PGHOST, PGDATABASE and the like, take a host or a
 * port from the query string, and let PGSSLMODE or `sslmode=no-verify` turn
 * certificate checks off. Here the string itself says everything, the
 * variables above must be unset or empty, and TLS is either on with checks or
 * off in so many words:
 * - `sslmode=require`, `verify-ca` or `verify-full`: TLS, with the
 *   certificate and its host name checked (a private CA goes in
 *   NODE_EXTRA_CA_CERTS);
 * - `sslmode=disable`: no TLS, for a private network;
 * - none: no TLS, and only to this computer; elsewhere it is refused.
 *
 * This is checked when a pool or a client is made, not for each connection a
 * pool opens later. No error repeats the string, which holds a password, or
 * a variable's value.
 */
export function pgConnection(connectionString: string, name = 'DATABASE_URL'): PgConnection {
  const refuse = (problem: string): never => {
    throw new Error(`DB_DRIVER=pg: ${name} ${problem}`);
  };
  for (const variable of SESSION_VARIABLES) {
    if (process.env[variable]) throw new Error(`DB_DRIVER=pg: unset ${variable}; it can change the connection`);
  }
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return refuse('is not a connection string (postgres://user:password@host:port/database)');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') return refuse('must start with postgres:// or postgresql://');

  const part = (value: string): string => {
    try {
      return decodeURIComponent(value);
    } catch {
      return refuse('has a "%" that is not an escape; write it as %25');
    }
  };
  const host = part(url.hostname).replace(/^\[|\]$/g, '');
  const user = part(url.username);
  const password = part(url.password);
  const database = part(url.pathname.replace(/^\//, ''));
  if (!host || !user || !password || !database) return refuse('must name the user, password, host and database');
  if (url.hash) return refuse('has a "#"; write it as %23');
  /* `pg` reads 0 as no port, and takes PGPORT. */
  if (url.port === '0') return refuse('has port 0');

  const seen = new Set<string>();
  for (const key of url.searchParams.keys()) {
    /* Not repeated: with "@", "/" and "?" unescaped in the password, the key is part of it. */
    if (key !== 'sslmode') return refuse('has a parameter that is not supported; only sslmode is. Percent-encode special characters in the password');
    if (seen.has(key)) return refuse('has sslmode more than once');
    seen.add(key);
  }
  const mode = url.searchParams.get('sslmode');
  let ssl: PgConnection['ssl'];
  if (mode === null) {
    if (!LOOPBACK.has(host)) return refuse('must say sslmode: verify-full for TLS, or disable on a private network');
    ssl = false;
  } else if (mode === 'disable') {
    ssl = false;
  } else if (VERIFIED.has(mode)) {
    ssl = { rejectUnauthorized: true };
  } else {
    return refuse('has an sslmode that is not supported: use verify-full (or require or verify-ca, which check the same), or disable');
  }

  return { host, port: url.port ? Number(url.port) : 5432, user, password, database, ssl };
}

/**
 * The same, for migrations and index builds. They hold session locks and
 * settings across statements, which a transaction pooler does not keep, so
 * the connection must reach Postgres itself. One kind of pooler shows in its
 * host name and is refused; any other is for DATABASE_URL_UNPOOLED to avoid.
 */
export function directPgConnection(connectionString: string, name = 'DATABASE_URL_UNPOOLED / DATABASE_URL'): PgConnection {
  const connection = pgConnection(connectionString, name);
  if (connection.host.split('.')[0]!.toLowerCase().endsWith('-pooler')) {
    throw new Error(`DB_DRIVER=pg: ${name} goes through a connection pooler; set DATABASE_URL_UNPOOLED to the direct address`);
  }
  return connection;
}
