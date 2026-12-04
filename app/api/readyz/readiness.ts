import { db } from '@/lib/infra/db';

/** A check that resolves when the dependency answers. `signal` aborts when nobody waits for it any more. */
export type Probe = (signal: AbortSignal) => Promise<void>;

/** How long one check may take before the answer is "not ready". */
export const READY_TIMEOUT_MS = 2_000;
/** How long an answer is reused, good or bad. */
export const READY_KEEP_MS = 5_000;

/**
 * The readiness answer, cheap however often it is asked for: an answer is
 * reused for a few seconds, everyone asking meanwhile shares one check, and
 * no check starts until the last one has really ended. One that timed out
 * but still holds on keeps the answer at "not ready" rather than being
 * joined by another. A connection that never opens can only be ended by the
 * driver's own connection timeout, which must be set.
 */
export function createReadiness(probe: Probe, { timeoutMs = READY_TIMEOUT_MS, keepMs = READY_KEEP_MS } = {}): () => Promise<boolean> {
  let last: { ok: boolean; at: number } | undefined;
  let running: Promise<boolean> | undefined;

  function check(): Promise<boolean> {
    const abort = new AbortController();
    const work = (async () => probe(abort.signal))().then(() => true, () => false);
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const answer = Promise.race([work, timeout]).then((ok) => {
      clearTimeout(timer);
      if (!ok) abort.abort();
      /* Only when it changes, and without the error, which can name the host. */
      if (!ok && last?.ok !== false) console.error('api/readyz: the database check failed');
      if (ok && last?.ok === false) console.log('api/readyz: the database answers again');
      last = { ok, at: performance.now() };
      return ok;
    });
    void Promise.all([work, answer]).then(() => {
      running = undefined;
    });
    return answer;
  }

  return () => {
    if (last && performance.now() - last.at < keepMs) return Promise.resolve(last.ok);
    return (running ??= check());
  };
}

/** How often a full pool is looked at again. */
const ROOM_POLL_MS = 25;

/** Resolves after a moment, or as soon as nobody waits any more. */
function pause(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ROOM_POLL_MS);
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * One read-only query on the app's own pool, so a pool with nothing free
 * counts as not ready. When the wait is over the connection is closed, which
 * also ends a query that hangs.
 *
 * It never waits in the pool's queue. A place there has a time limit of its
 * own, and when that ends, the pool may already be opening a connection for
 * it. That connection would still hold a place while the next check took
 * another. So it asks only when the pool can answer at once, with nothing
 * queued and either an idle connection or room for a new one. Nothing may be
 * awaited between that look and `connect()`. A new connection that never
 * opens is then this check's only one, and the check ends when the driver's
 * own limit ends it.
 */
export const databaseAnswers: Probe = async (signal) => {
  const pool = db().$client;
  for (;;) {
    if (signal.aborted) throw new Error('no connection was free in time');
    if (pool.waitingCount === 0 && (pool.idleCount > 0 || pool.totalCount < (pool.options.max ?? 0))) break;
    await pause(signal);
  }
  const client = await pool.connect();
  /* A connection cut while in use emits this besides failing its query; unheard, it would end the process. */
  const ignore = () => undefined;
  client.on('error', ignore);
  let held = true;
  const release = (close: boolean) => {
    if (!held) return;
    held = false;
    /* One being closed can still emit; one going back has the pool's own listener. */
    if (!close) client.off('error', ignore);
    client.release(close);
  };
  const giveUp = () => release(true);
  signal.addEventListener('abort', giveUp, { once: true });
  try {
    if (!signal.aborted) await client.query('select 1');
    release(false);
  } catch (error) {
    release(true);
    throw error;
  } finally {
    signal.removeEventListener('abort', giveUp);
  }
};
