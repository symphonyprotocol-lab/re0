/**
 * Keeps drizzle-kit on the driver DB_DRIVER names (lib/infra/db-driver.ts).
 *
 * drizzle-kit has no setting for it. It connects through the first package
 * it can import, in the order of DRIVERS below, so with `pg` installed it
 * would leave Neon's driver, and the local proxy with it, without a word.
 * Here every other one is hidden from this process before it looks. That
 * leaves the one named or an error, never a different driver: if hiding does
 * not work, this throws, and drizzle-kit stops before it connects.
 *
 * drizzle.config.ts calls it, so it covers every drizzle-kit command
 * however it is started.
 */
import * as nodeModule from 'node:module';
import { join } from 'node:path';
import type { DatabaseDriver } from '../lib/infra/db-driver';

/** Every Postgres driver drizzle-kit 0.31 can pick by itself, in its order. */
const DRIVERS = ['pg', 'postgres', '@vercel/postgres', '@neondatabase/serverless'] as const;
const PACKAGE: Record<DatabaseDriver, (typeof DRIVERS)[number]> = { neon: '@neondatabase/serverless', pg: 'pg' };

const HIDDEN = 'hidden from drizzle-kit by scripts/drizzle-kit-driver.ts';

export function keepDrizzleKitOn(driver: DatabaseDriver): void {
  const hidden = DRIVERS.filter((name) => name !== PACKAGE[driver]);
  /* Node 22.15 and later. */
  if (typeof nodeModule.registerHooks !== 'function') {
    throw new Error('drizzle-kit cannot be kept on one database driver here: use Node 22.15 or later');
  }
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (hidden.some((name) => specifier === name || specifier.startsWith(`${name}/`))) {
        throw Object.assign(new Error(`${specifier} is ${HIDDEN}`), { code: 'ERR_MODULE_NOT_FOUND' });
      }
      return nextResolve(specifier, context);
    },
  });

  /* Hidden because of the hook, whether or not the package is installed. */
  const load = nodeModule.createRequire(join(process.cwd(), 'package.json'));
  for (const name of hidden) {
    let problem: unknown;
    try {
      load(name);
    } catch (error) {
      problem = error;
    }
    if (!(problem instanceof Error && problem.message.includes(HIDDEN))) {
      throw new Error(`drizzle-kit could still pick ${name} instead of ${PACKAGE[driver]}; stopped before connecting`);
    }
  }
}
