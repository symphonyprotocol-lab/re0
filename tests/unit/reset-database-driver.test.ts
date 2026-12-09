/**
 * scripts/reset-dev-database.mts and DB_DRIVER: it works only with Neon's
 * driver, so any other setting must stop it before it connects to or clears
 * anything.
 *
 * The real script runs, in a temporary folder with made-up settings and
 * nothing real within reach: Neon's driver is a stub that writes down each
 * call, every network connection is refused and written down, and the only
 * `npx` is a stub.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const ENDPOINT = 'ep-made-up-000000';
const SECRET = 'made-up-secret';
const REFUSAL = 'refused: DB_DRIVER must be unset or "neon"; this script works only with Neon\n';
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** Answers the script's questions as a database it would clear. Clearing can also rewrite `.env.local`, as if someone edited it just then. */
const STUB_DRIVER = `
  import { appendFileSync, writeFileSync } from 'node:fs';
  const note = (line) => appendFileSync(process.env.TEST_LOG, line + '\\n');
  export function neon() {
    note('connect');
    return async (parts) => {
      const text = parts.join('?').trim().replace(/\\s+/g, ' ');
      note('sql ' + text);
      if (text.startsWith('drop schema public') && process.env.TEST_REWRITE) writeFileSync('.env.local', process.env.TEST_REWRITE);
      if (text.includes('as legacy')) return [{ legacy: true, rebuilt: false }];
      return [{ ok: true }];
    };
  }`;

const PRELOAD = `
  import { appendFileSync } from 'node:fs';
  import { registerHooks } from 'node:module';
  import net from 'node:net';
  const stub = 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(STUB_DRIVER)});
  registerHooks({ resolve: (specifier, context, next) => specifier === '@neondatabase/serverless' ? { url: stub, format: 'module', shortCircuit: true } : next(specifier, context) });
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    /* tsx talks to itself over a local socket file. */
    if (options && typeof options === 'object' && options.path) return connect.apply(this, args);
    appendFileSync(process.env.TEST_LOG, 'network\\n');
    throw new Error('refused by the test');
  };`;

/** Says which driver drizzle.config.ts would be told: what it was handed, then `.env*` as Next's loader reads them. */
const STUB_NPX = `
  const { appendFileSync } = require('node:fs');
  const handed = process.env.DB_DRIVER;
  require(${JSON.stringify(join(ROOT, 'node_modules/@next/env'))}).loadEnvConfig(process.cwd(), undefined, { info() {}, error() {} });
  appendFileSync(process.env.TEST_LOG, 'npx ' + process.argv.slice(2).join(' ') + ' handed=' + handed + ' used=' + process.env.DB_DRIVER + '\\n');`;

interface Setting {
  /** DB_DRIVER in the environment; undefined is unset. */
  env?: string;
  /** `.env.local`, line by line. */
  file?: string[];
  /** What `.env.local` becomes while the database is being cleared. */
  rewrite?: string;
}

function reset(mode: 'local' | 'preview', { env, file, rewrite }: Setting) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'reset-driver-')));
  folders.push(folder);
  const bin = join(folder, 'bin');
  mkdirSync(bin);
  writeFileSync(join(folder, 'preload.mjs'), PRELOAD);
  writeFileSync(join(folder, 'npx.cjs'), STUB_NPX);
  writeFileSync(join(bin, 'npx'), `#!/bin/sh\nexec "${process.execPath}" "${join(folder, 'npx.cjs')}" "$@"\n`);
  chmodSync(join(bin, 'npx'), 0o755);
  if (file) writeFileSync(join(folder, '.env.local'), `${file.join('\n')}\n`);
  const log = join(folder, 'calls.log');
  const result = spawnSync(
    process.execPath,
    [
      '--import', pathToFileURL(join(folder, 'preload.mjs')).href,
      '--import', pathToFileURL(join(ROOT, 'node_modules/tsx/dist/loader.mjs')).href,
      join(ROOT, 'scripts/reset-dev-database.mts'),
      ...(mode === 'preview' ? ['--preview'] : [`--confirm=${ENDPOINT}`]),
    ],
    {
      cwd: folder,
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        /* Not the real PATH: the only npx is the stub. NODE_ENV is unset, as when the command is run (with "test", .env.local is not read). */
        PATH: bin,
        HOME: folder,
        TMPDIR: folder,
        TEST_LOG: log,
        /* Keeps the run's own Node options, if any. */
        ...(process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {}),
        DATABASE_URL: `postgres://user:${SECRET}@${ENDPOINT}.region.aws.neon.tech/made_up`,
        ...(mode === 'preview' ? { VERCEL_ENV: 'preview', ALLOW_PREVIEW_DATABASE_RESET: '1', PRODUCTION_DATABASE_ENDPOINTS: 'ep-other-000000' } : {}),
        ...(env === undefined ? {} : { DB_DRIVER: env }),
        ...(rewrite === undefined ? {} : { TEST_REWRITE: rewrite }),
      } as unknown as NodeJS.ProcessEnv,
    },
  );
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] };
}

/** Stopped before it looked at the address, let alone connected, cleared or started anything. */
function expectRefused(run: ReturnType<typeof reset>) {
  expect(run.calls).toEqual([]);
  expect(run).toMatchObject({ status: 1, stdout: '', stderr: REFUSAL });
}

const CLEARED = ['sql drop schema if exists drizzle cascade', 'sql drop schema public cascade', 'sql create schema public', 'sql grant all on schema public to public'];

function expectReset(mode: 'local' | 'preview', run: ReturnType<typeof reset>) {
  expect(run.stderr).toBe('');
  expect(run.status).toBe(0);
  if (mode === 'preview') {
    expect(run.calls).toEqual(['connect', expect.stringContaining('as legacy'), ...CLEARED]);
  } else {
    /* Neon's driver, both handed to the migration and still its choice after it reads `.env*`. */
    expect(run.calls).toEqual(['connect', ...CLEARED, 'npx drizzle-kit migrate handed=neon used=neon', expect.stringContaining("to_regclass('public.ree')")]);
  }
}

const REFUSED = ['pg', '', 'PG', 'Neon', 'NEON', ' neon', 'neon ', ' neon ', 'postgres'];

describe.each(['local', 'preview'] as const)('reset-dev-database and DB_DRIVER (%s mode)', (mode) => {
  it.each(REFUSED)('refuses %j from the environment', (value) => {
    expectRefused(reset(mode, { env: value }));
  }, 70_000);

  it.each(REFUSED)('refuses %j from .env.local', (value) => {
    /* Quoted, so that the spaces are part of the value. */
    expectRefused(reset(mode, { file: [`DB_DRIVER="${value}"`] }));
  }, 70_000);

  it('never prints the setting, even if it is a connection string', () => {
    for (const setting of [{ env: `postgres://u:${SECRET}@h/d` }, { file: [`DB_DRIVER="postgres://u:${SECRET}@h/d"`] }]) {
      const run = reset(mode, setting);
      expectRefused(run);
      expect(run.stdout + run.stderr).not.toContain(SECRET);
    }
  }, 70_000);

  it('the environment wins over .env.local, either way', () => {
    expectRefused(reset(mode, { env: 'pg', file: ['DB_DRIVER=neon'] }));
    expectRefused(reset(mode, { env: '', file: ['DB_DRIVER=neon'] }));
    expectReset(mode, reset(mode, { env: 'neon', file: ['DB_DRIVER=pg'] }));
  }, 70_000);

  it('goes on with Neon when it is unset, or says neon in either place', () => {
    expectReset(mode, reset(mode, {}));
    expectReset(mode, reset(mode, { env: 'neon' }));
    expectReset(mode, reset(mode, { file: ['DB_DRIVER=neon'] }));
  }, 70_000);
});

describe('the migration reset-dev-database starts', () => {
  it.each<[string, Setting]>([
    ['unset', {}],
    ['neon in the environment', { env: 'neon' }],
    ['neon in .env.local', { file: ['DB_DRIVER=neon'] }],
  ])('uses the driver that was checked (%s), even if .env.local says pg by then', (_, setting) => {
    expectReset('local', reset('local', { ...setting, rewrite: 'DB_DRIVER=pg\n' }));
  }, 70_000);
});
