/**
 * A database of its own for one integration file, for tests that run the
 * cron sweeps. A sweep takes every row that is due, whoever left it: in the
 * shared database it answers the posts other files left waiting (some 40 ms
 * each) and settles their holds. Here a file starts from the migrations
 * alone whichever files ran before it, and never touches their rows, even
 * when a test fails or the run is killed, so there is nothing to put back.
 *
 * Import it before './setup'. `beforeAll` hooks run in the order they are
 * registered, and setup's opens the app's one pool, on DATABASE_URL as it is
 * by then.
 *
 * A test that times out is only reported: its body runs on, into the tests
 * after it. Wrap each body in `tracked`, and one still running when its test
 * ends is waited for before the next test starts. (Not cut off: a connection
 * closed between two queries of a transaction can leave the driver waiting
 * for good, and a sweep takes no signal to stop.) One that has not ended
 * after WAIT_MS cannot be stopped from here, so every later test fails
 * without starting, rather than run beside it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPool, db } from '@/lib/infra/db';
import { dropDatabase } from './drop-database';
import { checkTestAddress } from './test-address';

checkTestAddress();

const SHARED_URL = process.env.TEST_DATABASE_URL;
const MIGRATIONS = join(process.cwd(), 'db/migrations');
const tag = Array.from(crypto.getRandomValues(new Uint8Array(4)), (byte) => byte.toString(16).padStart(2, '0')).join('');
const OWN = `own_${tag}`;
/** More than the longest body can take: release-review's S3, two sweeps of 60 s, each finishing an AI answer (60 s at most) past its budget. */
const WAIT_MS = 300_000;

const urlOf = (name: string) => {
  const url = new URL(SHARED_URL!);
  url.pathname = `/${name}`;
  return url.toString();
};

/** Runs one statement about databases, from the shared one; it reads and writes none of its tables. */
async function onServer(statement: string): Promise<{ rows: unknown[] }> {
  const pool = createPool(SHARED_URL!);
  try {
    return await pool.query(statement);
  } finally {
    await pool.end();
  }
}

/** The body still running, whether or not its test has ended. */
let running: { name: string; ended: Promise<void> } | null = null;
let waiting = false;

/** A test's body, known to the hooks below until it ends. */
export function tracked(run: () => Promise<void>): () => Promise<void> {
  return () => {
    const body = run();
    const ended = body.then(() => undefined, () => undefined).then(() => {
      running = null;
    });
    running = { name: expect.getState().currentTestName ?? 'a test', ended };
    return body;
  };
}

if (SHARED_URL) {
  beforeAll(async () => {
    process.env.DATABASE_URL = urlOf(OWN);
    await onServer(`create database ${OWN}`);
    const pool = createPool(urlOf(OWN));
    try {
      for (const file of readdirSync(MIGRATIONS).filter((name) => /^\d{4}_.*\.sql$/.test(name)).sort()) {
        for (const statement of readFileSync(join(MIGRATIONS, file), 'utf8').split('--> statement-breakpoint')) {
          if (statement.replace(/^\s*--.*$/gm, '').trim()) await pool.query(statement);
        }
      }
    } finally {
      await pool.end();
    }
  }, 120_000);

  beforeEach(() => {
    if (running) throw new Error(`"${running.name}" is still running: not starting another test beside it`);
  });

  /* Once at most: a body that outlasts this is not waited for again after each test it stops. */
  afterEach(async () => {
    if (!running || waiting) return;
    waiting = true;
    await running.ended;
    waiting = false;
  }, WAIT_MS);

  afterAll(async () => {
    /* A connection a stuck body holds would keep the pool from ending. */
    if (!running) await db().$client.end();
    await dropDatabase(onServer, OWN);
  });
}
