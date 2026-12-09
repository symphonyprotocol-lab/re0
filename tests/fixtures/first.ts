/**
 * From here on, the tests use only their own database address.
 *
 * Every test file loads this first: the setup file (local-postgres.ts) does,
 * and so does first-database.ts, which setup.ts, own-database.ts and
 * kyc-submissions.ts import first. It acts as it loads, before anything
 * after it can, so it imports none of the app. Every database test imports
 * setup.ts (or own-database.ts, then setup.ts) before any of the app;
 * tests/unit/test-address.test.ts checks both.
 *
 *   1. Refuses an address that is not a test database's.
 *   2. Forgets the addresses, proxy and PG* settings the app would use.
 *      setup.ts then sets DATABASE_URL to the tests' own; a unit test may
 *      set a made-up one.
 *
 * The driver's proxy is set in first-database.ts, for the database tests:
 * a unit test may still set one of its own, for a stand-in server.
 *
 * Loaded again (`vi.resetModules`), it leaves the DATABASE_URL the tests
 * have set since alone.
 */
import { checkTestAddress } from './test-address';

checkTestAddress();

if (process.env.TEST_DATABASE_URL === undefined) delete process.env.TEST_WS_PROXY;

delete process.env.DATABASE_WS_PROXY;
delete process.env.DATABASE_URL_UNPOOLED;
/* `pg` fills in what an address leaves out from these, and some change the session. */
for (const name of Object.keys(process.env)) if (/^PG[A-Z]/.test(name)) delete process.env[name];

const KEY = Symbol.for('re0.tests.first');
const shared = globalThis as { [KEY]?: true };
if (!shared[KEY]) {
  shared[KEY] = true;
  delete process.env.DATABASE_URL;
}
