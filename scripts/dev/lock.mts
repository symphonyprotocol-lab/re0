/**
 * Holds the lock that keeps a second `npm run db:migrate` out: an advisory
 * lock on a connection of its own, straight to Postgres. Started by lock.mjs,
 * which talks to it over IPC. It says `held` or `taken` first; then it looks
 * every half second whether this connection still holds the lock, and says
 * `lost` and ends when it does not or cannot tell. `check` asks at once.
 */
import pg from 'pg';
import { directPgConnection, PG_CONNECT_TIMEOUT_MS } from '../../lib/infra/db-driver.js';

/* Only this command's: the tests use another pair. */
const LOCK = [48213, 5] as const;

const tell = (message: string, then: () => void = () => {}) => (process.connected ? process.send!(message, then) : then());
const lost = () => tell('lost', () => process.exit(3));
process.on('disconnect', () => process.exit(0));

let client: pg.Client;
try {
  client = new pg.Client({ ...directPgConnection(process.env.DATABASE_URL!), connectionTimeoutMillis: PG_CONNECT_TIMEOUT_MS, keepAlive: true });
} catch {
  /* A connection string that is not allowed: nothing was opened. */
  lost();
  throw new Error('unreachable');
}
client.on('error', lost);
client.on('end', lost);

/** One query at a time, each with a time limit: no answer is not a held lock. */
let queue: Promise<unknown> = Promise.resolve();
function ask<Row>(text: string): Promise<Row> {
  const answer = queue.then(async () => {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), 5_000);
    });
    try {
      return (await Promise.race([client.query(text), limit])).rows[0] as Row;
    } finally {
      clearTimeout(timer);
    }
  });
  queue = answer.catch(() => {});
  return answer;
}

const holds = async () =>
  (await ask<{ held: boolean }>(
    `select exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted
       and classid = ${LOCK[0]} and objid = ${LOCK[1]} and objsubid = 2) as held`,
  )).held;

try {
  await client.connect();
  if (!(await ask<{ held: boolean }>(`select pg_try_advisory_lock(${LOCK[0]}, ${LOCK[1]}) as held`)).held) tell('taken', () => process.exit(0));
  else {
    const check = async (answer: boolean) => {
      if (!(await holds().catch(() => false))) lost();
      else if (answer) tell('held');
    };
    process.on('message', (message) => {
      if (message === 'check') void check(true);
    });
    setInterval(() => void check(false), 500);
    tell('held');
  }
} catch {
  lost();
}
