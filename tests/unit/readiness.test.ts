import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { Pool as NeonPool } from '@neondatabase/serverless';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createReadiness, databaseAnswers, READY_KEEP_MS, READY_TIMEOUT_MS } from '@/app/api/readyz/readiness';

const { connect, database } = vi.hoisted(() => {
  const connect = vi.fn();
  /* A pool with room, until a test puts another in its place. */
  return { connect, database: { $client: { connect, waitingCount: 0, idleCount: 1, totalCount: 1, options: { max: 10 } } as unknown } };
});
vi.mock('@/lib/infra/db', () => ({ db: () => database }));

describe('readiness answers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shares one check between everyone asking, then reuses its answer', async () => {
    const probe = vi.fn(async () => undefined);
    const ready = createReadiness(probe);
    expect(await Promise.all(Array.from({ length: 50 }, () => ready()))).toEqual(Array(50).fill(true));
    await vi.advanceTimersByTimeAsync(READY_KEEP_MS - 1);
    expect(await ready()).toBe(true);
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await ready()).toBe(true);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('reuses a failure too, recovers, and logs each change once without the error', async () => {
    let up = false;
    const probe = vi.fn(async () => {
      if (!up) throw new Error('connect ECONNREFUSED db.internal:5432');
    });
    const ready = createReadiness(probe);
    expect(await ready()).toBe(false);
    expect(await ready()).toBe(false);
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(READY_KEEP_MS);
    expect(await ready()).toBe(false);
    expect(vi.mocked(console.error).mock.calls).toEqual([['api/readyz: the database check failed']]);
    up = true;
    await vi.advanceTimersByTimeAsync(READY_KEEP_MS);
    expect(await ready()).toBe(true);
    expect(vi.mocked(console.log).mock.calls).toEqual([['api/readyz: the database answers again']]);
  });

  it('counts a probe that throws at once as not ready', async () => {
    const ready = createReadiness(() => {
      throw new Error('DATABASE_URL is not set');
    });
    expect(await ready()).toBe(false);
  });

  it('gives up in time, and starts no other check while one still hangs', async () => {
    let letGo = () => {};
    const signals: AbortSignal[] = [];
    const probe = vi.fn((signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<void>((resolve) => {
        letGo = resolve;
      });
    });
    const ready = createReadiness(probe);
    const first = ready();
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS);
    expect(await first).toBe(false);
    expect(signals[0]!.aborted).toBe(true);
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(READY_KEEP_MS);
      expect(await ready()).toBe(false);
    }
    expect(probe).toHaveBeenCalledTimes(1);
    letGo();
    await vi.advanceTimersByTimeAsync(READY_KEEP_MS);
    const next = ready();
    expect(probe).toHaveBeenCalledTimes(2);
    letGo();
    expect(await next).toBe(true);
  });
});

describe('a connection that never opens', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    connect.mockReset();
  });

  it('is waited for once, however often and long it is asked about, until the driver gives up', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    let driverGivesUp = (_: Error) => {};
    connect.mockImplementation(() => new Promise((_, reject) => {
      driverGivesUp = reject;
    }));
    const ready = createReadiness(databaseAnswers);
    for (let i = 0; i < 100; i++) {
      const answers = Promise.all(Array.from({ length: 20 }, () => ready()));
      await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS + READY_KEEP_MS);
      expect(new Set(await answers)).toEqual(new Set([false]));
    }
    expect(connect).toHaveBeenCalledTimes(1);
    driverGivesUp(new Error('timeout'));
    await vi.advanceTimersByTimeAsync(READY_KEEP_MS);
    const next = ready();
    await vi.advanceTimersByTimeAsync(0);
    expect(connect).toHaveBeenCalledTimes(2);
    driverGivesUp(new Error('timeout'));
    expect(await next).toBe(false);
  });
});

describe('database probe', () => {
  function fakeClient(query: () => Promise<unknown>) {
    return Object.assign(new EventEmitter(), { query: vi.fn(query), release: vi.fn() });
  }

  it('runs one read and gives the connection back as it was', async () => {
    const client = fakeClient(async () => undefined);
    connect.mockResolvedValueOnce(client);
    await databaseAnswers(new AbortController().signal);
    expect(client.query.mock.calls).toEqual([['select 1']]);
    expect(client.release.mock.calls).toEqual([[false]]);
    expect(client.listenerCount('error')).toBe(0);
  });

  it('closes a connection whose query fails, and survives its error event', async () => {
    const client = fakeClient(async () => {
      client.emit('error', new Error('terminated'));
      throw new Error('terminated');
    });
    connect.mockResolvedValueOnce(client);
    await expect(databaseAnswers(new AbortController().signal)).rejects.toThrow('terminated');
    expect(client.release.mock.calls).toEqual([[true]]);
    expect(() => client.emit('error', new Error('late'))).not.toThrow();
  });

  it('closes the connection of a query nobody waits for, once', async () => {
    let fail = (_: Error) => {};
    const client = fakeClient(() => new Promise((_, reject) => {
      fail = reject;
    }));
    client.release.mockImplementation(() => fail(new Error('Connection terminated')));
    connect.mockResolvedValueOnce(client);
    const abort = new AbortController();
    const result = databaseAnswers(abort.signal);
    const settled = expect(result).rejects.toThrow('Connection terminated');
    await vi.waitFor(() => expect(client.query).toHaveBeenCalled());
    abort.abort();
    await settled;
    expect(client.release.mock.calls).toEqual([[true]]);
  });

  it('gives back a connection that arrives too late, unused', async () => {
    const client = fakeClient(async () => undefined);
    let arrive = (_: unknown) => {};
    connect.mockImplementationOnce(() => new Promise((resolve) => {
      arrive = resolve;
    }));
    const abort = new AbortController();
    const result = databaseAnswers(abort.signal);
    abort.abort();
    arrive(client);
    await result;
    expect(client.query).not.toHaveBeenCalled();
    expect(client.release.mock.calls).toEqual([[false]]);
  });

  it('asks for nothing once nobody waits', async () => {
    connect.mockClear();
    await expect(databaseAnswers(AbortSignal.abort())).rejects.toThrow('in time');
    expect(connect).not.toHaveBeenCalled();
  });
});

/*
 * The drivers' real pools, with connections that are only in memory. `pg` is
 * there once DB_DRIVER=pg is; until then only Neon's, the same pool in its
 * own bundle.
 */
type Pool = InstanceType<typeof NeonPool>;
type PoolClass = new (config: { max: number; connectionTimeoutMillis: number; idleTimeoutMillis: number }) => Pool;
const require = createRequire(import.meta.url);
const POOLS: [string, PoolClass][] = [['Neon', NeonPool as unknown as PoolClass]];
try {
  POOLS.push(['pg', (require('pg') as { Pool: PoolClass }).Pool]);
} catch (error) {
  if ((error as { code?: string }).code !== 'MODULE_NOT_FOUND') throw error;
}

describe.each(POOLS)("readiness on %s's own pool", (_, PoolOfDriver) => {
  const CONNECT_TIMEOUT_MS = 15_000;
  const MAX = 4;
  let pool: Pool;
  let opening: 'at once' | 'never' | number;
  let answering: boolean;
  let made: MemoryClient[];
  let others: { release(close?: boolean): void }[];
  const unhandled: unknown[] = [];
  const note = (error: unknown) => unhandled.push(error);

  /** What the pool needs from a client. Nothing is connected to anything. */
  class MemoryClient extends EventEmitter {
    _queryable = true;
    _ending = false;
    queries = 0;
    #opened?: (error?: Error) => void;
    #failing?: (error: Error) => void;
    #connected = false;
    connection = { stream: { destroy: () => this.#close() } };
    isConnected() {
      return this.#connected;
    }
    ref() {}
    unref() {}
    connect(done: (error?: Error) => void) {
      made.push(this);
      this.#opened = (error) => {
        this.#opened = undefined;
        this.#connected = !error;
        done(error);
      };
      if (opening === 'at once') this.#opened();
      else if (opening !== 'never') setTimeout(() => this.#opened?.(), opening);
    }
    query() {
      this.queries += 1;
      return answering ? Promise.resolve() : new Promise((_, reject) => {
        this.#failing = reject;
      });
    }
    end(done?: () => void) {
      this._ending = true;
      this.#close();
      done?.();
    }
    #close() {
      this._queryable = false;
      this.#opened?.(new Error('closed'));
      this.#failing?.(new Error('closed'));
    }
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    process.on('unhandledRejection', note);
    unhandled.length = 0;
    opening = 'at once';
    answering = true;
    made = [];
    others = [];
    pool = new PoolOfDriver({ max: MAX, connectionTimeoutMillis: CONNECT_TIMEOUT_MS, idleTimeoutMillis: 0 });
    Object.assign(pool, { Client: MemoryClient });
    pool.on('error', () => undefined);
    database.$client = pool;
  });
  afterEach(async () => {
    vi.useRealTimers();
    await new Promise((resolve) => setImmediate(resolve));
    process.off('unhandledRejection', note);
    vi.restoreAllMocks();
    expect(unhandled).toEqual([]);
  });

  async function fill(count = MAX) {
    for (let i = 0; i < count; i++) others.push(await pool.connect());
  }
  /** Places that readiness holds: every one that isn't someone else's or idle. */
  const held = () => pool.totalCount - pool.idleCount - others.length;
  /** Asks ten times at once, every 100 ms, and says the most places held and queued at any look. */
  async function ask(ready: () => Promise<boolean>, forMs: number) {
    const seen = { held: 0, queued: 0 };
    for (let past = 0; past < forMs; past += 100) {
      for (let i = 0; i < 10; i++) void ready();
      await vi.advanceTimersByTimeAsync(100);
      seen.held = Math.max(seen.held, held());
      seen.queued = Math.max(seen.queued, pool.waitingCount);
    }
    return seen;
  }
  async function answer(ready: () => Promise<boolean>) {
    const result = ready();
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS);
    return result;
  }

  it('never queues behind a full pool, and recovers when a place is free', async () => {
    await fill();
    const ready = createReadiness(databaseAnswers);
    expect(await answer(ready)).toBe(false);
    expect(await ask(ready, 40_000)).toEqual({ held: 0, queued: 0 });
    expect(made).toHaveLength(MAX);
    others.pop()!.release();
    await vi.advanceTimersByTimeAsync(READY_KEEP_MS);
    expect(await answer(ready)).toBe(true);
    expect([held(), made.length]).toEqual([0, MAX]);
  });

  it('never queues behind others who wait', async () => {
    await fill();
    let got = 0;
    for (let i = 0; i < 2; i++) void pool.connect().then((client) => {
      got += 1;
      others.push(client);
    });
    const ready = createReadiness(databaseAnswers);
    expect((await ask(ready, 3_000)).queued).toBe(2);
    others.shift()!.release();
    await vi.advanceTimersByTimeAsync(0);
    expect([got, pool.waitingCount, held()]).toEqual([1, 1, 0]);
  });

  it('leaves the last idle connection to someone who asked for it a moment ago', async () => {
    await fill();
    others.pop()!.release();
    /* The pool hands it over on the next tick, so for now it still counts as idle. */
    const other = pool.connect();
    const ready = createReadiness(databaseAnswers);
    void ready();
    expect([pool.idleCount, pool.waitingCount]).toEqual([1, 1]);
    others.push(await other);
    expect(await ask(ready, CONNECT_TIMEOUT_MS)).toEqual({ held: 0, queued: 0 });
  });

  it('holds one place at most when places come free just before the queue would give up and no connection opens', async () => {
    await fill();
    const ready = createReadiness(databaseAnswers);
    void ready();
    await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS - 100);
    opening = 'never';
    others.pop()!.release(true);
    others.pop()!.release(true);
    expect(await ask(ready, 4 * CONNECT_TIMEOUT_MS)).toEqual({ held: 1, queued: 0 });
    opening = 'at once';
    await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS + READY_KEEP_MS);
    expect(await answer(ready)).toBe(true);
    expect(held()).toBe(0);
  });

  it('gives back a connection that opens after the answer, and uses it for the next check', async () => {
    opening = 10_000;
    const ready = createReadiness(databaseAnswers);
    expect(await answer(ready)).toBe(false);
    expect(await ask(ready, 7_900)).toEqual({ held: 1, queued: 0 });
    await vi.advanceTimersByTimeAsync(READY_KEEP_MS);
    expect([held(), pool.idleCount, made.length, made[0]!.queries]).toEqual([0, 1, 1, 0]);
    expect(await answer(ready)).toBe(true);
    expect([pool.idleCount, made.length, made[0]!.queries]).toEqual([1, 1, 1]);
  });

  it('closes the connection of a query that says nothing, and recovers', async () => {
    answering = false;
    const ready = createReadiness(databaseAnswers);
    expect(await answer(ready)).toBe(false);
    expect([pool.totalCount, held()]).toEqual([0, 0]);
    expect(await ask(ready, 30_000)).toEqual({ held: 1, queued: 0 });
    answering = true;
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS + READY_KEEP_MS);
    expect(await answer(ready)).toBe(true);
    expect([pool.totalCount, pool.idleCount, held()]).toEqual([1, 1, 0]);
  });
});
