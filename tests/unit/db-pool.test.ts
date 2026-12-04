import pg from 'pg';
import { Pool as NeonPool } from '@neondatabase/serverless';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPool } from '@/lib/infra/db';
import { PG_CONNECT_TIMEOUT_MS, PG_POOL_MAX } from '@/lib/infra/db-driver';

const URL_NOWHERE = 'postgres://user:pw@127.0.0.1:1/none';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(['neon', 'pg'] as const)('database pool (%s)', (driver) => {
  it('survives an idle client being dropped instead of crashing the instance', async () => {
    const pool = createPool(URL_NOWHERE, driver);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    /* An EventEmitter with no `error` listener throws: that is the uncaught exception. */
    expect(() => pool.emit('error', new Error('terminating connection due to administrator command'))).not.toThrow();
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('idle client dropped'));
    await pool.end();
  });
});

describe('the driver of the pool', () => {
  it.each([undefined, 'neon'])('is Neon with DB_DRIVER=%s', async (value) => {
    vi.stubEnv('DB_DRIVER', value);
    const pool = createPool(URL_NOWHERE);
    expect(pool).toBeInstanceOf(NeonPool);
    expect(pool).not.toBeInstanceOf(pg.Pool);
    /* Nothing but the string, as before DB_DRIVER. */
    expect((pool as unknown as { options: { connectionString: string } }).options.connectionString).toBe(URL_NOWHERE);
    await pool.end();
  });

  it('is node-postgres with DB_DRIVER=pg, with a limit and a timeout', async () => {
    vi.stubEnv('DB_DRIVER', 'pg');
    const pool = createPool(URL_NOWHERE);
    expect(pool).toBeInstanceOf(pg.Pool);
    expect((pool as unknown as pg.Pool).options).toMatchObject({ host: '127.0.0.1', port: 1, max: PG_POOL_MAX, connectionTimeoutMillis: PG_CONNECT_TIMEOUT_MS, keepAlive: true, ssl: false });
    await pool.end();
  });

  /** A new copy of the module, as `next dev` makes after most compilations, and its pool. */
  async function load() {
    vi.resetModules();
    return (await import('@/lib/infra/db')).db().$client;
  }

  it.each([
    ['production', 'pg'],
    ['test', 'pg'],
    ['production', undefined],
    ['test', undefined],
  ])('in %s with DB_DRIVER=%s, each copy of the module has its own', async (environment, driver) => {
    vi.stubEnv('NODE_ENV', environment);
    vi.stubEnv('DB_DRIVER', driver);
    vi.stubEnv('DATABASE_URL', URL_NOWHERE);
    const [first, second] = [await load(), await load()];
    expect(second).not.toBe(first);
    await Promise.all([first.end(), second.end()]);
  });

  it.each(['', 'postgres'])('refuses DB_DRIVER=%j', (value) => {
    vi.stubEnv('DB_DRIVER', value);
    expect(() => createPool(URL_NOWHERE)).toThrow('DB_DRIVER must be "neon" or "pg"; leave it unset for Neon');
  });

  it('gives each node-postgres client an error listener of its own', async () => {
    const pool = createPool(URL_NOWHERE, 'pg');
    const client = new pg.Client();
    (pool as unknown as pg.Pool).emit('connect', client as unknown as pg.PoolClient);
    expect(() => client.emit('error', new Error('Connection terminated unexpectedly'))).not.toThrow();
    await pool.end();
  });
});
