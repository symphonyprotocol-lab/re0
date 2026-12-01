/*
 * What local commands run with: the fixed local database, the variables that
 * may come from the shell, the secrets of this checkout, and the guard.
 * Nothing here reads a `.env*` file.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(SCRIPTS, '../..');
export const GUARD = path.join(SCRIPTS, 'guard.cjs');

/** What the npm commands always use. tests/fixtures/dev-launcher.mjs passes its own. */
export const LOCAL = Object.freeze({
  database: 're0',
  owner: null,
  url: 'postgres://postgres:pw@127.0.0.1:5432/re0',
  proxy: '127.0.0.1:5433/v2',
  user: 'postgres',
  port: 3000,
  loginPort: 3001,
  backups: path.join(os.homedir(), '.re0-dev', 'backups'),
});

/** A problem with a clear message: printed without a stack. */
export class StopError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

/** Runs a command's main function and reports its problems. */
export async function command(main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    if (!(error instanceof StopError)) throw error;
    console.error(`\n${error.message}\n`);
    process.exitCode = error.exitCode;
  }
}

/* Terminal and system settings only: nothing that names a service, proxy, key or Node option. */
const FROM_SHELL = ['HOME', 'PATH', 'TMPDIR', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'COLORTERM', 'NO_COLOR', 'FORCE_COLOR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ'];

export function shellEnv(source = process.env) {
  return Object.fromEntries(FROM_SHELL.filter((name) => source[name] !== undefined).map((name) => [name, source[name]]));
}

/** NODE_OPTIONS that loads the guard. Node and Next both read double quotes, but Next does not escape again what is inside. */
export function guardOption(guard = GUARD) {
  // eslint-disable-next-line no-control-regex -- control characters are what is refused
  if (!path.isAbsolute(guard) || /["\\\u0000-\u001f\u007f]/.test(guard)) {
    throw new StopError('Not started: the path of this checkout has a quote, backslash or control character in it, so the network guard could not be loaded. Move the checkout.');
  }
  if (!fs.statSync(guard, { throwIfNoEntry: false })?.isFile()) throw new StopError('Not started: the network guard (scripts/dev/guard.cjs) is missing.');
  return `--require "${guard}"`;
}

/** The environment of every process these commands start. */
export function guardedEnv({ fonts = false, log, ...variables } = {}) {
  return {
    ...shellEnv(),
    NEXT_TELEMETRY_DISABLED: '1',
    ...variables,
    NODE_OPTIONS: guardOption(),
    ...(fonts ? { RE0_DEV_FONTS: '1' } : {}),
    ...(log ? { RE0_DEV_LOG: log } : {}),
  };
}

export function databaseEnv(target) {
  return { DATABASE_URL: target.url, DATABASE_URL_UNPOOLED: target.url, DATABASE_WS_PROXY: target.proxy };
}

/*
 * A second layer behind the guard: nothing listens here, so a model call
 * fails at once. Entries saved in the console have their own address, which
 * is why the guard is the first. The keys are dummies.
 */
const NO_MODEL = 'http://127.0.0.1:9/v1';

export function appEnv(target, secrets) {
  return {
    ...databaseEnv(target),
    APP_BASE_URL: `http://localhost:${target.port}`,
    ...secrets,
    LLM_BASE_URL: NO_MODEL,
    GENERATION_BASE_URL: NO_MODEL,
    EMBEDDING_BASE_URL: NO_MODEL,
    TRANSCRIPTION_BASE_URL: NO_MODEL,
    LLM_API_KEY: 'local-only',
    AI_GATEWAY_API_KEY: 'local-only',
  };
}

/* ---- This checkout's local files ---- */

/** A folder only this user can use. */
export function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid()) throw new StopError(`Not started: ${dir} must be a folder that belongs to you.`);
  if (stat.mode & 0o077) fs.chmodSync(dir, 0o700);
  return dir;
}

const SECRETS = ['AUTH_SECRET', 'ADMIN_SECRET_KEY', 'E2E_LOGIN_SECRET'];

/**
 * Made the first time, then kept: what is encrypted with ADMIN_SECRET_KEY
 * opens only with the same one. A file that cannot be used stops the start
 * instead of being replaced.
 */
export function loadSecrets(dir) {
  const file = path.join(privateDir(dir), 'secrets.json');
  if (!fs.lstatSync(file, { throwIfNoEntry: false })) {
    const made = Object.fromEntries(SECRETS.map((name) => [name, randomBytes(32).toString('hex')]));
    /* Complete before it has its name; link() never replaces a file another start just made. */
    const part = `${file}.${process.pid}.part`;
    fs.writeFileSync(part, `${JSON.stringify(made, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    try {
      fs.linkSync(part, file);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    } finally {
      fs.unlinkSync(part);
    }
  }
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) {
    throw new StopError(`Not started: ${file} must be a normal file that only you can read (chmod 600).`);
  }
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    /* Not the parser's own message: it quotes the file. */
  }
  if (!saved || SECRETS.some((name) => typeof saved[name] !== 'string' || !/^[0-9a-f]{64}$/.test(saved[name]))) {
    throw new StopError(`Not started: ${file} is damaged. It was not changed, because data encrypted with its key would no longer open. Restore it, or move it away to make new secrets.`);
  }
  return Object.fromEntries(SECRETS.map((name) => [name, saved[name]]));
}

/* ---- Guarded helpers ---- */

/** Runs a short program and collects what it prints. */
export function collect(file, args, { env, input = 'ignore', cwd = ROOT, timeout = 60_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env, stdio: [input, 'pipe', 'pipe'], timeout, killSignal: 'SIGKILL' });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => (stdout += data));
    child.stderr.on('data', (data) => (stderr += data));
    child.on('error', (error) => resolve({ code: null, stdout, stderr: error.code ?? 'failed' }));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

/**
 * Shows that the guard works here, with the installed versions of Node and
 * Next, before anything is started with it. Anything but a clear yes stops.
 */
export async function checkGuard(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 're0-guard-check-'));
  try {
    for (const name of ['.env', '.env.local', '.env.development', '.env.development.local']) fs.writeFileSync(path.join(dir, name), 'RE0_GUARD_CHECK=loaded\n');
    const word = randomBytes(8).toString('hex');
    const result = await collect(process.execPath, [path.join(SCRIPTS, 'guard-check.cjs'), dir, word], { env });
    if (result.code !== 0 || result.stdout.trim() !== `guarded ${word}`) {
      throw new StopError('Not started: the check that keeps this start local did not pass (scripts/dev/guard-check.cjs). Run `npm ci` and try again.');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The database as the app will reach it (read-only; scripts/dev/database.mts). */
export async function readDatabase(target, env) {
  const result = await collect(process.execPath, ['--import', 'tsx', path.join(SCRIPTS, 'database.mts')], { env: { ...env, ...databaseEnv(target) } });
  let state;
  try {
    state = JSON.parse(result.stdout);
  } catch {
    throw new StopError('Not started: the database check failed. Run `npm ci` and try again.');
  }
  if (state.error) {
    throw new StopError(`Not started: the local database (re0-dev: Postgres on 127.0.0.1:5432 and its proxy on 127.0.0.1:5433) did not answer (${state.error}).\nStart it with:\n\n  npm run db:up`);
  }
  if (state.database !== target.database || (target.owner && state.owner !== target.owner)) {
    throw new StopError('Not started: 127.0.0.1:5433 answered with a different database. Stop what uses that port and run `npm run db:up`.');
  }
  return state;
}
