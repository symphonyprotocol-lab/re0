/**
 * What the database tests start with: first.ts, then the driver's proxy,
 * set for good to the tests' own. Setting it again does nothing, for the
 * driver and for each connection. setup.ts, own-database.ts and
 * kyc-submissions.ts import this first, and it imports only first.ts and
 * the driver. Loaded again, the proxy may not change; a separate copy of the
 * driver is set too.
 */
import './first';
import { neonConfig } from '@neondatabase/serverless';

const proxy = process.env.TEST_WS_PROXY;
const KEY = Symbol.for('re0.tests.proxy');
const shared = globalThis as { [KEY]?: { proxy: string | undefined } };
if (shared[KEY] && shared[KEY].proxy !== proxy) throw new Error('The tests\' proxy cannot change during a run.');
shared[KEY] = { proxy };

/* On the driver itself too: a copy of the driver loaded separately is set as well, once. */
const LOCKED = Symbol.for('re0.tests.proxy.locked');
const driver = neonConfig as unknown as { prototype: object; [LOCKED]?: true };
if (proxy && !driver[LOCKED]) {
  /* A test server's proxy has no certificate, and none of this leaves the machine. */
  const settings = { wsProxy: () => proxy, useSecureWebSocket: false, pipelineTLS: false, pipelineConnect: false, poolQueryViaFetch: false };
  for (const [name, value] of Object.entries(settings)) {
    /* The driver's, and each connection's own. */
    for (const target of [driver, driver.prototype]) {
      Object.defineProperty(target, name, { get: () => value, set: () => undefined, configurable: false });
    }
  }
  Object.defineProperty(driver, LOCKED, { value: true });
}
