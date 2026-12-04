/**
 * Vitest loads this before every test file (vitest.config.mts, and so
 * vitest.pg.config.mts): first.ts, before anything else.
 *
 * The database tests also set the Neon driver's proxy, to TEST_WS_PROXY
 * (first-database.ts, through setup.ts). The `pg` driver needs none. To run
 * the tests with a database: ./scripts/test-integration.sh.
 */
import './first';
