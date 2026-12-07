/*
 * What local commands run with: the fixed local database, the variables that
 * may come from the shell, and the guard.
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

/* The account's own folder, whatever HOME says: every checkout must find the same files. */
export const HOME = os.userInfo().homedir;

/** What the npm commands always use. tests/fixtures/dev-launcher.mjs passes its own. */
export const LOCAL = Object.freeze({
  database: 're0',
  owner: null,
  url: 'postgres://postgres:pw@127.0.0.1:5432/re0',
  user: 'postgres',
  /* re0-dev-storage (docker-compose.yml): the app's bucket and account, as `npm run storage:env` gives them. */
  storage: Object.freeze({ endpoint: 'http://127.0.0.1:9000', bucket: 're0-files', account: 'APP' }),
  /* Where `npm run db:up` keeps the store's credentials (scripts/dev-storage.sh), whatever the shell says. */
  storageSecrets: path.join(HOME, '.config', 're0-dev', 'storage'),
  port: 3000,
  loginPort: 3001,
  /* Shared by every checkout, as the database is. */
  home: path.join(HOME, '.re0-dev'),
  backups: path.join(HOME, '.re0-dev', 'backups'),
  /* This checkout's own: the guard's log. */
  checkout: path.join(ROOT, '.re0-dev'),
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
export function guardedEnv({ fonts = false, online = false, log, ...variables } = {}) {
  return {
    ...shellEnv(),
    NEXT_TELEMETRY_DISABLED: '1',
    ...variables,
    NODE_OPTIONS: guardOption(),
    ...(fonts ? { RE0_DEV_FONTS: '1' } : {}),
    ...(online ? { RE0_DEV_ONLINE: '1' } : {}),
    ...(log ? { RE0_DEV_LOG: log } : {}),
  };
}

/** The database, straight to Postgres over TCP, as on the server (docs/development.md). */
export function databaseEnv(target) {
  return { DB_DRIVER: 'pg', DATABASE_URL: target.url, DATABASE_URL_UNPOOLED: target.url };
}

/*
 * A second layer behind the guard: nothing listens here, so a model call
 * fails at once. Entries saved in the console have their own address, which
 * is why the guard is the first. The keys are dummies.
 */
const NO_MODEL = 'http://127.0.0.1:9/v1';

/**
 * `keys`: what onlineEnv() (online.mjs) chose from `.env.local` for
 * `npm run dev`, or null for tests, which stay closed. Without a gateway key
 * the model addresses stay closed. Keys never hold the database, file store,
 * site address or local secrets, which are set here.
 */
export function appEnv(target, secrets, storage, keys = null) {
  const fixed = {
    ...databaseEnv(target),
    ...storage,
    APP_BASE_URL: `http://localhost:${target.port}`,
    ...secrets,
  };
  const closed = {
    LLM_BASE_URL: NO_MODEL,
    GENERATION_BASE_URL: NO_MODEL,
    EMBEDDING_BASE_URL: NO_MODEL,
    TRANSCRIPTION_BASE_URL: NO_MODEL,
    LLM_API_KEY: 'local-only',
    AI_GATEWAY_API_KEY: 'local-only',
  };
  if (!keys) return { ...fixed, ...closed };
  return { ...keys, ...(keys.AI_GATEWAY_API_KEY ? {} : closed), ...fixed };
}

/** A folder only this user can use. */
export function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid()) throw new StopError(`Stopped: ${dir} must be a folder that belongs to you.`);
  if (stat.mode & 0o077) fs.chmodSync(dir, 0o700);
  return dir;
}

/* ---- Guarded helpers ---- */

/** Runs a short program and collects what it prints. Only `code: 0` is a success. */
export function collect(file, args, { env, input = 'ignore', cwd = ROOT, timeout = 60_000, abort } = {}) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env, stdio: [input, 'pipe', 'pipe'], timeout, killSignal: 'SIGKILL', detached: true, ...(abort ? { signal: abort } : {}) });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (data) => (stdout += data));
    child.stderr?.on('data', (data) => (stderr += data));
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
      throw new StopError('Stopped: the check that keeps this command local did not pass (scripts/dev/guard-check.cjs). Run `npm ci` and try again.');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Asks the database as the app reaches it (read-only;
 * scripts/dev/database.mts): `state`, `sealed` or `unfinished`. `stopped`
 * starts the message when there is no answer.
 */
export async function queryDatabase(target, env, what, stopped) {
  const result = await collect(process.execPath, ['--import', 'tsx', path.join(SCRIPTS, 'database.mts'), what], { env: { ...env, ...databaseEnv(target) } });
  let answer;
  try {
    answer = JSON.parse(result.stdout);
  } catch {
    throw new StopError(`${stopped}: the database check did not finish. Run \`npm ci\` and try again.`);
  }
  if (answer.error) {
    throw new StopError(`${stopped}: the local database on 127.0.0.1:5432 did not answer (${answer.error}).\nIf re0-dev is not running, start it with:\n\n  npm run db:up`);
  }
  if (answer.database !== target.database || (target.owner && answer.owner !== target.owner)) {
    throw new StopError(`${stopped}: 127.0.0.1:5432 answered for a different database. Check what uses that port.`);
  }
  return answer;
}
