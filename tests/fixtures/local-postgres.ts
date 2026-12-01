/**
 * Vitest loads this before every test file (vitest.config.mts).
 *
 * The integration tests exercise the same driver production uses
 * (`drizzle-orm/neon-serverless`), and that driver speaks the Postgres wire
 * protocol over a WebSocket rather than over TCP. A plain Postgres has no
 * proxy on the other end, so first.ts tells the driver where the test
 * server's is listening: `TEST_WS_PROXY`. It changes nothing about the
 * queries -- same driver, same SQL, same transactions.
 *
 * To run the tests with a database: ./scripts/test-integration.sh.
 */
import './first';
