/**
 * Points the Neon serverless driver at the test server's Postgres.
 *
 * The integration tests exercise the same driver production uses
 * (`drizzle-orm/neon-serverless`), and that driver speaks the Postgres wire
 * protocol over a WebSocket rather than over TCP. A plain Postgres has no
 * proxy on the other end, so this file tells the driver where one is
 * listening: `TEST_WS_PROXY`. It changes nothing about the queries -- same
 * driver, same SQL, same transactions.
 *
 * Vitest loads it before every test file (vitest.config.mts), so it is also
 * where an address that is not a test database's stops the file. To run the
 * tests with a database: ./scripts/test-integration.sh.
 */
import { neonConfig } from '@neondatabase/serverless';
import { checkTestAddress } from './test-address';

checkTestAddress();

const proxy = process.env.TEST_WS_PROXY;

if (proxy) {
  neonConfig.wsProxy = () => proxy;
  /* A local proxy has no certificate, and none of this leaves the machine. */
  neonConfig.useSecureWebSocket = false;
  neonConfig.pipelineTLS = false;
  neonConfig.pipelineConnect = false;
}
