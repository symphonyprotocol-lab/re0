import { mergeConfig } from 'vitest/config';
import base from './vitest.config.mjs';

/**
 * The same suite with DB_DRIVER=pg: the app reaches the test database over
 * TCP instead of through Neon's driver and the proxy. It names no database:
 * database tests run only through the test script, which takes this as
 * `--config vitest.pg.config.mts` (docs/database-drivers.md).
 *
 * No `.env` files: Vite would put their `VITE_*` values in the tests'
 * environment, and a config given to the script is used instead of its own.
 */
export default mergeConfig(base, { envDir: false, test: { env: { DB_DRIVER: 'pg' } } });
