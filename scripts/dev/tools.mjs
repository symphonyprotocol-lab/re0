/*
 * What the commands use outside themselves. Only tests pass anything else, as
 * an argument: no option, variable or file can change these.
 */
import fs from 'node:fs';
import path from 'node:path';
import { queryDatabase, ROOT } from './environment.mjs';
import { takeLock } from './lock.mjs';
import { readEnvLocal } from './online.mjs';
import { portBusy } from './ports.mjs';
import { runTogether } from './processes.mjs';

export const TOOLS = Object.freeze({
  docker: 'docker',
  /* The PATH docker is run with; null: the shell's. */
  dockerPath: null,
  /* Runs docker for server.mjs's read-only checks; null: tools.docker as a program. */
  runDocker: null,
  /* `npm run db:deploy`, run with node and tsx instead of through npm: what the server's migrate container runs. */
  migrator: ['--import', 'tsx', path.join(ROOT, 'scripts', 'database-cutover-cli.mts'), 'deploy'],
  query: queryDatabase,
  takeLock,
  portBusy,
  runTogether,
  /* The listed names in this checkout's .env.local, read only when `npm run dev` itself starts online. */
  envLocal: () => readEnvLocal(),
  flush: fs.fsyncSync,
  freeBytes: (dir) => {
    const { bavail, bsize } = fs.statfsSync(dir);
    return bavail * bsize;
  },
  now: () => new Date(),
});
