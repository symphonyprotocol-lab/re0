/*
 * What the commands use outside themselves. Only tests pass anything else, as
 * an argument: no option, variable or file can change these.
 */
import fs from 'node:fs';
import path from 'node:path';
import { queryDatabase, ROOT } from './environment.mjs';
import { takeLock } from './lock.mjs';
import { portBusy } from './ports.mjs';
import { runTogether } from './processes.mjs';

export const TOOLS = Object.freeze({
  docker: 'docker',
  /* The PATH docker is run with; null: the shell's. */
  dockerPath: null,
  migrator: path.join(ROOT, 'node_modules', 'drizzle-kit', 'bin.cjs'),
  query: queryDatabase,
  takeLock,
  portBusy,
  runTogether,
  flush: fs.fsyncSync,
  freeBytes: (dir) => {
    const { bavail, bsize } = fs.statfsSync(dir);
    return bavail * bsize;
  },
  now: () => new Date(),
});
