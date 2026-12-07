/**
 * scripts/database-cutover-cli.mts with an address it cannot read. The error
 * Node gives for one holds the whole address, so none of it may be printed.
 *
 * The real script runs, in an empty folder with made-up settings. It must
 * stop before it connects; if it tried, the connection would be refused and
 * written down.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const PRELOAD = `
  import { appendFileSync } from 'node:fs';
  import net from 'node:net';
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    /* tsx talks to itself over a local socket file. */
    if (options && typeof options === 'object' && options.path) return connect.apply(this, args);
    appendFileSync(process.env.TEST_LOG, 'network\\n');
    throw new Error('refused by the test');
  };`;

function status(env: Record<string, string>) {
  const folder = mkdtempSync(join(tmpdir(), 'cutover-address-'));
  folders.push(folder);
  writeFileSync(join(folder, 'preload.mjs'), PRELOAD);
  const log = join(folder, 'calls.log');
  const result = spawnSync(
    process.execPath,
    [
      '--import', pathToFileURL(join(folder, 'preload.mjs')).href,
      '--import', pathToFileURL(join(ROOT, 'node_modules/tsx/dist/loader.mjs')).href,
      join(ROOT, 'scripts/database-cutover-cli.mts'),
      'status',
    ],
    {
      cwd: folder,
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        HOME: folder,
        TMPDIR: folder,
        TEST_LOG: log,
        PGPORT: '9',
        ...(process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {}),
        ...env,
      } as unknown as NodeJS.ProcessEnv,
    },
  );
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, connected: existsSync(log) ? readFileSync(log, 'utf8') : '' };
}

const BAD_ADDRESS = 'refused: DATABASE_URL_UNPOOLED / DATABASE_URL is not a valid address; percent-encode special characters in the password\n';
const BAD_DRIVER = 'refused: DB_DRIVER must be "neon" or "pg"; leave it unset for Neon\n';

describe.each<[string, Record<string, string>, string]>([
  ['unset', {}, BAD_ADDRESS],
  ['neon', { DB_DRIVER: 'neon' }, BAD_ADDRESS],
  ['pg', { DB_DRIVER: 'pg' }, BAD_ADDRESS],
  ['one that does not exist', { DB_DRIVER: 'postgres' }, BAD_DRIVER],
  ['empty', { DB_DRIVER: '' }, BAD_DRIVER],
])('db:cutover with DB_DRIVER %s', (_, driver, refusal) => {
  it.each([
    ['a "#" in the password', 'postgres://madeupuser:madeup#secret@madeup.example/madeupname'],
    ['a "/" in the password', 'postgres://madeupuser:madeup/secret@madeup.example/madeupname'],
    ['a port that is not a number', 'postgres://madeupuser:madeupsecret@madeup.example:madeup/madeupname'],
    ['no scheme', 'madeupuser:madeup secret@madeup.example/madeupname'.replace(':', ' ')],
  ])('prints none of an address with %s, and does not connect', (_label, address) => {
    for (const name of ['DATABASE_URL_UNPOOLED', 'DATABASE_URL']) {
      const run = status({ ...driver, [name]: address });
      expect(run).toEqual({ status: 1, stdout: '', stderr: refusal, connected: '' });
      expect(run.stdout + run.stderr).not.toContain('madeup');
    }
  }, 130_000);
});
