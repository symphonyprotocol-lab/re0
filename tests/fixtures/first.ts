/**
 * From here on, the tests use only their own database address and proxy.
 *
 * Whatever the tests start with imports this first: local-postgres.ts,
 * setup.ts, own-database.ts and kyc-submissions.ts. It acts as it loads,
 * before anything after it can, so it imports none of the app. Every
 * database test imports setup.ts (or own-database.ts, then setup.ts) before
 * any of the app; tests/unit/test-address.test.ts checks both.
 *
 *   1. Refuses an address that is not a test database's.
 *   2. Forgets the addresses and proxy the app would use. setup.ts then sets
 *      DATABASE_URL to the tests' own; a test may set a made-up one.
 *   3. Sets the driver's proxy, for good: setting it again does nothing.
 *
 * Loaded again (`vi.resetModules`), it leaves the DATABASE_URL the tests
 * have set since alone.
 */
import { neonConfig } from '@neondatabase/serverless';
import { checkTestAddress } from './test-address';

checkTestAddress();

if (process.env.TEST_DATABASE_URL === undefined) delete process.env.TEST_WS_PROXY;
const proxy = process.env.TEST_WS_PROXY;

delete process.env.DATABASE_WS_PROXY;
delete process.env.DATABASE_URL_UNPOOLED;

const KEY = Symbol.for('re0.tests.proxy');
const shared = globalThis as { [KEY]?: { proxy: string | undefined } };

if (shared[KEY] && shared[KEY].proxy !== proxy) throw new Error('The tests\' proxy cannot change during a run.');
if (!shared[KEY]) {
  shared[KEY] = { proxy };
  delete process.env.DATABASE_URL;
  if (proxy) {
    /* A test server's proxy has no certificate, and none of this leaves the machine. */
    const settings = { wsProxy: () => proxy, useSecureWebSocket: false, pipelineTLS: false, pipelineConnect: false, poolQueryViaFetch: false };
    for (const [name, value] of Object.entries(settings)) {
      /* The driver's, and each connection's own. */
      for (const target of [neonConfig, (neonConfig as unknown as { prototype: object }).prototype]) {
        Object.defineProperty(target, name, { get: () => value, set: () => undefined, configurable: false });
      }
    }
  }
}
