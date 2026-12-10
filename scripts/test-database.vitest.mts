/**
 * The repo's Vitest config without `.env` files: Vite otherwise puts the
 * `VITE_*` values in `.env`, `.env.local` and the like into the tests'
 * environment. Given to vitest by scripts/test-database.mts.
 */
import { mergeConfig } from 'vitest/config';
import config from '../vitest.config.mjs';

export default mergeConfig(config, { envDir: false });
