/**
 * What scripts/test-integration.sh runs: the test suite on a temporary
 * database of the local server (`npm run db:up`), dropped afterwards.
 *
 * It only ever uses the two running containers, on this computer (`docker
 * inspect`, `docker exec`): it makes, starts and removes none. Everything
 * runs as the role re0_test, except one step each of `createRoleIfMissing`
 * and `trustVectorIfUnset`. The role may create databases and has been given
 * no access to the tables in `re0`. Rights granted to PUBLIC still apply to
 * it, as to every role, and it is no protection against code that means
 * harm. This script never connects to `re0`.
 *
 * One run at a time, whichever checkout it is from: a run holds a Postgres
 * advisory lock on a connection of its own. Vitest holds that connection
 * open too, so the lock lasts until both have ended, however they end, and
 * the server then lets it go. There is no lock file or process id to go
 * stale.
 *
 * Cleaning up, a database is dropped only if re0_test owns it, it was not
 * there when the run started (by oid), and its name is this run's or one the
 * tests give theirs (`TEST_MADE`). Names starting `dev_` are for databases
 * people make by hand, and are left alone. Any other new one is named, left
 * alone, and the run fails.
 */
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { connect, createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';

const POSTGRES = 're0-dev-pg';
const STORAGE = 're0-dev-storage';
/** The Neon driver's tests reach Postgres through this, started on 127.0.0.1 for each run, on a free port. */
const PROXY = 'tests/fixtures/wsproxy.mjs';
/** Where the S3 tests are: the run needs re0-dev-storage, its bucket re0-test and that bucket's account (scripts/dev-storage.sh). */
const S3_TESTS = 'tests/integration/storage-s3.test.ts';
const ROLE = 're0_test';
const MIGRATIONS = 'db/migrations';
const VITEST = 'node_modules/.bin/vitest';
/** The configs for each driver; neither reads `.env` files. `pg` is production's, and the default. */
const CONFIGS = { pg: 'vitest.pg.config.mts', neon: 'scripts/test-database.vitest.mts' } as const;
export type Driver = keyof typeof CONFIGS;
/** pg_advisory_lock's two numbers, in the `postgres` database. Another script that runs the tests on this server has to take the same lock. */
export const LOCK = [7230, 1] as const;
const BUSY = 75;
/** For a question to the server or docker; nothing that changes anything is cut short. */
const CHECK_MS = 15_000;
const STOP_GRACE_MS = 10_000;
const LOCK_CHECK_MS = 3_000;
const PROTECTED = ['re0', 'postgres', 'template0', 'template1'];

/** A reason to stop that needs no stack. */
class Refusal extends Error {
  constructor(message: string, readonly status = 2) {
    super(message);
  }
}

const say = (message: string) => console.error(`test-integration: ${message}`);

/* --------------------------------------------------------------- decisions */

/** RE0_TEST_DRIVER, as re0-dev-db.sh takes it: pg unless it says neon. */
export function driverOf(env: NodeJS.ProcessEnv): Driver {
  const value = env.RE0_TEST_DRIVER;
  if (value === undefined || value === '' || value === 'pg') return 'pg';
  if (value === 'neon') return 'neon';
  throw new Refusal('RE0_TEST_DRIVER must be pg or neon.');
}

export interface S3Settings {
  accessKeyId: string;
  secretAccessKey: string;
}

export function oldVariables(env: NodeJS.ProcessEnv): string[] {
  return ['PG_CONTAINER', 'PG_PORT', 'WS_PORT'].filter((name) => env[name] !== undefined);
}

/**
 * All the tests get: none of the caller's keys or database addresses, and an
 * empty HOME, where no command-line tool's sign-in can be found. NODE_OPTIONS
 * is for the person running the tests (Node takes no --env-file there).
 */
export function testEnvironment(env: NodeJS.ProcessEnv, home: string, database: string, proxyPort: number, s3: S3Settings | null): Record<string, string> {
  const kept = ['PATH', 'TMPDIR', 'TERM', 'LANG', 'LC_ALL', 'TZ', 'CI', 'NO_COLOR', 'FORCE_COLOR', 'NODE_OPTIONS'];
  return {
    ...Object.fromEntries(kept.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]]))),
    HOME: home,
    npm_config_offline: 'true',
    TEST_DATABASE_URL: urlOf(database),
    TEST_WS_PROXY: `127.0.0.1:${proxyPort}/v2`,
    /* Only the tests' bucket, with the account that reaches nothing else. */
    ...(s3 ? { TEST_S3_ENDPOINT: 'http://127.0.0.1:9000', TEST_S3_BUCKET: 're0-test', TEST_S3_ACCESS_KEY_ID: s3.accessKeyId, TEST_S3_SECRET_ACCESS_KEY: s3.secretAccessKey } : {}),
  };
}

/** The caller's arguments, as they are. Their own `--config` is used instead of ours: vitest takes one. It should extend ours (see the README). */
export function vitestArguments(args: readonly string[], driver: Driver): string[] {
  const theirs = args.some((arg) => /^(-c|--config)(=|$)/.test(arg));
  return ['run', ...(theirs ? [] : ['--config', CONFIGS[driver]]), ...args];
}

/** own-database.ts, local-dev-database.test.ts, the migration tests, database-cutover.test.ts, app-grants.test.ts and database-drivers.test.ts. */
const TEST_MADE = /^(own_([0-9a-f]{8}|[0-9a-f]{12})|m\d{4}_[0-9a-f]{8}|(cutover|fresh|grants)_[a-z]+_[a-z]+|drivers_[a-z]+_[a-z]+_(pg|neon)_\d+)$/;
const RUN_NAME = /^test_run_[0-9a-f]{8}$/;

export interface OwnedDatabase {
  oid: string;
  name: string;
}

/** Of the databases re0_test owns after a run: which to drop, and which new ones are not known to be the run's. */
export function leftBehind(before: readonly OwnedDatabase[], after: readonly OwnedDatabase[], run: string): { drop: OwnedDatabase[]; unknown: OwnedDatabase[] } {
  const there = new Set(before.map((entry) => entry.oid));
  const made = after.filter((entry) => !there.has(entry.oid) && !entry.name.startsWith('dev_'));
  const ours = (name: string) => !PROTECTED.includes(name) && ((RUN_NAME.test(run) && name === run) || TEST_MADE.test(name));
  return { drop: made.filter((entry) => ours(entry.name)), unknown: made.filter((entry) => !ours(entry.name)) };
}

interface Result {
  code: number | null;
  stdout: string;
  stderr: string;
}

/* ---------------------------------------------------------------- stopping */

const SIGNALS = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const;
type Stop = keyof typeof SIGNALS;

let stopped: Stop | null = null;
let lost = false;
let cleaning = false;
/** What a signal cuts short: only questions asked before anything is changed. */
const cutShort = new Set<() => void>();

/** Called between steps, and right before each that changes something. */
function stopping(): void {
  if (lost) throw new Refusal('nothing more is started.', 1);
  if (stopped) throw new Refusal(`stopped by ${stopped}`, SIGNALS[stopped]);
}

/** A question: given up after CHECK_MS, and at once on a signal (`early`). `end` ends what is being waited for. */
async function bounded<T>(what: string, early: boolean, answer: Promise<T>, end: () => void): Promise<T> {
  if (early) stopping();
  let timer: NodeJS.Timeout | undefined;
  let onSignal: () => void = () => undefined;
  const given = new Promise<never>((_, reject) => {
    const giveUp = (reason: Refusal) => {
      end();
      reject(reason);
    };
    timer = setTimeout(() => giveUp(new Refusal(`${what} did not answer within ${CHECK_MS / 1_000} s.`)), CHECK_MS);
    onSignal = () => giveUp(new Refusal(`stopped by ${stopped}`, stopped ? SIGNALS[stopped] : 1));
    if (early) cutShort.add(onSignal);
  });
  try {
    return await Promise.race([answer, given]);
  } finally {
    clearTimeout(timer);
    cutShort.delete(onSignal);
    answer.catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ docker */

/** Every call is given this by name, so nothing in the environment or docker's settings can point it elsewhere. */
let endpoint: string | null = null;

/** Without what could choose another docker, or how to reach it. */
export function dockerEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const chosen = ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH'];
  return Object.fromEntries(Object.entries(env).filter(([name]) => !chosen.includes(name))) as NodeJS.ProcessEnv;
}

/** In a session of its own, so Ctrl+C reaches this script alone and not a step it is waiting for. */
function start(args: string[], env: NodeJS.ProcessEnv): { child: ChildProcessWithoutNullStreams; result: Promise<Result> } {
  const child = spawn('docker', args, { detached: true, stdio: ['pipe', 'pipe', 'pipe'], env });
  const result = new Promise<Result>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', (error: NodeJS.ErrnoException) => reject(error.code === 'ENOENT' ? new Refusal('docker is not installed, or not on PATH.') : error));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
  /* A step that fails early stops reading; its exit code says so. */
  child.stdin.on('error', () => undefined);
  return { child, result };
}

/** `change`: waited for however long it takes. `check`: a question. `early`: one asked before anything is changed. */
type Kind = 'change' | 'check' | 'early';

function onEndpoint(args: string[]): string[] {
  if (!endpoint) throw new Error('docker was called before its endpoint was checked');
  return ['--host', endpoint, ...args];
}

async function docker(kind: Kind, command: 'inspect' | 'exec', args: string[], input = ''): Promise<Result> {
  if (kind === 'early') stopping();
  const { child, result } = start(onEndpoint([command, ...args]), dockerEnvironment(process.env));
  child.stdin.end(input);
  return kind === 'change' ? result : bounded('docker', kind === 'early', result, () => child.kill('SIGKILL'));
}

/**
 * The address of the docker the caller's command line would use, if it is a
 * socket on this computer. Its own rules: DOCKER_HOST, or else
 * DOCKER_CONTEXT, or else the current context. Both set is refused, as which
 * one is meant is not clear. This reads docker's settings, and reaches none.
 */
async function localEndpoint(): Promise<string> {
  const host = process.env.DOCKER_HOST;
  if (host && process.env.DOCKER_CONTEXT) throw new Refusal('DOCKER_HOST and DOCKER_CONTEXT are both set. Unset one and try again.');
  let found = host;
  if (!found) {
    const name = process.env.DOCKER_CONTEXT;
    if (name && !/^[a-zA-Z0-9][\w.+-]*$/.test(name)) throw new Refusal('DOCKER_CONTEXT is not the name of a context.');
    const { child, result } = start(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}', ...(name ? [name] : [])], dockerEnvironment(process.env));
    child.stdin.end();
    const { code, stdout } = await bounded('docker', true, result, () => child.kill('SIGKILL'));
    if (code !== 0) throw new Refusal('could not tell which docker is in use (docker context inspect failed).');
    found = stdout.replace(/\n$/, '');
  }
  if (!/^unix:\/\/\/[^\s]+$/.test(found)) throw new Refusal('docker is not set to a socket on this computer, so nothing was done. The tests only run on the local database server.');
  return found;
}

const psql = (role: string, database: string) => ['-i', POSTGRES, 'psql', '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-U', role, '-d', database];

async function asRole(kind: Kind, sql: string, database = 'postgres'): Promise<string[][]> {
  const { code, stdout, stderr } = await docker(kind, 'exec', psql(ROLE, database), sql);
  if (code !== 0) throw new Error(stderr.trim() || `psql ended with ${code}`);
  return stdout.split('\n').filter(Boolean).map((line) => line.split('\t'));
}

function urlOf(database: string): string {
  return `postgres://${ROLE}:${ROLE}@127.0.0.1:5432/${database}`;
}

/** Running, and publishing the one port the tests use, to this computer only. The store only for a run with the S3 tests, and healthy. */
async function assertContainers(s3: boolean): Promise<void> {
  for (const [name, port] of [[POSTGRES, '5432'], ...(s3 ? [[STORAGE, '9000']] : [])] as const) {
    const { code, stdout } = await docker('early', 'inspect', ['--type', 'container', '-f', '{{.State.Running}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{json .NetworkSettings.Ports}}', name]);
    const [, running, health, ports] = /^(\S+) (\S+) (.*)$/.exec(stdout.trim()) ?? [];
    if (code !== 0 || running !== 'true') throw new Refusal(`${name} is not running. Start the local servers with \`npm run db:up\`, then try again.`);
    if (name === STORAGE && health !== 'healthy') throw new Refusal(`${name} is not healthy yet. Wait for it, or run \`npm run db:up\` again.`);
    if (!publishesOnly(ports!, port)) throw new Refusal(`${name} does not publish exactly 127.0.0.1:${port}, as docker-compose.yml has it, so nothing was done.`);
  }
}

/** `ports`: docker's JSON, each of the container's ports and where it is published (null: it is not). */
export function publishesOnly(ports: string, port: string): boolean {
  let all: Record<string, { HostIp: string; HostPort: string }[] | null>;
  try {
    all = JSON.parse(ports);
  } catch {
    return false;
  }
  const published = Object.entries(all ?? {}).flatMap(([inside, to]) => (to ?? []).map((entry) => `${entry.HostIp}:${entry.HostPort}->${inside}`));
  return published.length === 1 && published[0] === `127.0.0.1:${port}->${port}/tcp`;
}

const STARTED = 'select extract(epoch from pg_postmaster_start_time())::text as at';

/** The server's start time, asked as the tests ask it: over TCP with `pg`, or through `proxy` with Neon's driver. */
async function startedThere(database: string, proxy: string | null): Promise<string | undefined> {
  let client: { connect(): Promise<unknown>; query(sql: string): Promise<{ rows: { at?: string }[] }>; end(): Promise<unknown>; on(event: 'error', listener: () => void): unknown };
  if (proxy) {
    const { Client, neonConfig } = await import('@neondatabase/serverless');
    Object.assign(neonConfig, { wsProxy: () => proxy, useSecureWebSocket: false, pipelineTLS: false, pipelineConnect: false });
    client = new Client({ connectionString: urlOf(database) });
  } else {
    const { default: pg } = await import('pg');
    client = new pg.Client({ connectionString: urlOf(database) });
  }
  client.on('error', () => undefined);
  const close = () => void client.end().catch(() => undefined);
  try {
    const asked = async () => {
      await client.connect();
      return (await client.query(STARTED)).rows[0]?.at;
    };
    return await bounded(proxy ? 'the proxy' : POSTGRES, true, asked(), close);
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`${ROLE} cannot connect ${proxy ? 'through the proxy' : 'to 127.0.0.1:5432'}: ${error instanceof Error ? error.message : 'unknown'}. The role's password may have been changed.`);
  } finally {
    close();
  }
}

/**
 * Connects as the tests will, over TCP with the role's password, and checks
 * that the server there is the one `docker exec` reaches. It needs the role,
 * so it cannot come before that is made; it comes before everything else
 * that changes anything. What it connects to is the `postgres` database,
 * which holds no data. The proxy is checked the same way once it runs.
 */
async function assertSameServer(database: string, proxy: string | null): Promise<void> {
  const [[here] = []] = await asRole('early', STARTED);
  const there = await startedThere(database, proxy);
  if (!here || here !== there) throw new Refusal(`${proxy ? 'the proxy' : '127.0.0.1:5432'} leads to another server than ${POSTGRES}, so nothing more was done.`);
}

/** The tests' account for the store, from the files scripts/dev-storage.sh makes. Never printed. */
function s3Settings(env: NodeJS.ProcessEnv): S3Settings {
  const dir = env.RE0_DEV_STORAGE_SECRETS_DIR || join(env.HOME ?? '', '.config/re0-dev/storage');
  const read = (name: string) => {
    try {
      return readFileSync(join(dir, name), 'utf8').replace(/\r?\n$/, '');
    } catch {
      return '';
    }
  };
  const settings = { accessKeyId: read('TEST_ACCESS_KEY'), secretAccessKey: read('TEST_SECRET_KEY') };
  if (!settings.accessKeyId || !settings.secretAccessKey) throw new Refusal(`no account for the S3 tests: run \`scripts/dev-storage.sh secrets\` and \`npm run db:up\`, or set RE0_DEV_STORAGE_SECRETS_DIR.`);
  return settings;
}

/** A free port on 127.0.0.1, for the proxy. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

let proxyProcess: ChildProcess | null = null;
/** The proxy's input: open while this script or the tests run. When both have ended, however, it closes, and the proxy ends. */
let proxyKeep: Writable | null = null;

/** The proxy, and an end once its input closes: the tests hold it open too, so a hard kill of this script leaves no proxy behind them. */
const PROXY_RUNNER = `process.stdin.on('end', () => process.exit(0));
process.stdin.on('error', () => process.exit(0));
process.stdin.resume();
await import(${JSON.stringify(pathToFileURL(join(process.cwd(), PROXY)).href)});`;

/** The Neon driver's proxy, on 127.0.0.1 only, for this run only. Its own process group, stopped with the run. */
async function startProxy(port: number): Promise<void> {
  const child: ChildProcess = spawn(process.execPath, ['--input-type=module', '-e', PROXY_RUNNER], { detached: true, stdio: ['pipe', 'ignore', 'pipe'], env: { PATH: process.env.PATH ?? '', WSPROXY_PORT: String(port), WSPROXY_TARGET: '127.0.0.1:5432' } as unknown as NodeJS.ProcessEnv });
  proxyProcess = child;
  proxyKeep = child.stdin;
  child.stdin?.on('error', () => undefined);
  let errors = '';
  child.stderr?.on('data', (chunk) => (errors += chunk));
  const listening = async () => {
    for (;;) {
      if (child.exitCode !== null) throw new Refusal(`the proxy did not start: ${errors.trim().split('\n').at(-1) ?? 'no reason given'}`);
      const open = await new Promise<boolean>((resolve) => {
        const socket = connect({ host: '127.0.0.1', port }, () => {
          socket.destroy();
          resolve(true);
        });
        socket.on('error', () => resolve(false));
      });
      if (open) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  await bounded('the proxy', true, listening(), () => stopProxy());
}

function stopProxy(): void {
  if (proxyProcess) signalGroup(proxyProcess, 'SIGKILL');
  proxyKeep?.end();
  proxyProcess = null;
  proxyKeep = null;
}

/* -------------------------------------------------- setting the server up */

/**
 * The only statement run as `postgres`, in its maintenance database, and only
 * when the server says there is no re0_test. An existing role is never changed. The second
 * of two runs at once finds the first one's.
 */
const CREATE_ROLE = `do $$ begin
  create role re0_test login createdb nosuperuser nocreaterole noreplication nobypassrls password 're0_test';
exception when duplicate_object or unique_violation then null;
end $$;`;

async function createRoleIfMissing(): Promise<void> {
  const connect = async () => {
    const { code, stderr } = await docker('early', 'exec', psql(ROLE, 'postgres'), 'select 1');
    return { ok: code === 0, missing: stderr.includes(`role "${ROLE}" does not exist`), stderr: stderr.trim() };
  };
  const first = await connect();
  if (first.ok) return;
  if (!first.missing) throw new Refusal(`the role ${ROLE} cannot connect, and was not changed: ${first.stderr || 'no reason given'}`);
  stopping();
  const made = await docker('change', 'exec', psql('postgres', 'postgres'), CREATE_ROLE);
  if (made.code !== 0) throw new Refusal(`could not create the role ${ROLE}: ${made.stderr.trim()}`);
  const second = await connect();
  if (!second.ok) throw new Refusal(`the role ${ROLE} was made but cannot connect: ${second.stderr || 'no reason given'}`);
}

/**
 * The migrations install `vector`, which only a superuser may do unless its
 * control file marks it trusted. Trusted, a role can install it in databases
 * of its own and nowhere else; nothing is installed here. The one step run as
 * root, and only when the file has no such setting. It is a file of the
 * container, not data: a container made again gets the line again.
 */
const CONTROL_FILE = `file="$(pg_config --sharedir)/extension/vector.control"
[ -f "$file" ] || { echo "there is no vector.control" >&2; exit 1; }`;
const READ_TRUSTED = `${CONTROL_FILE}
grep -Ei '^[[:space:]]*trusted([[:space:]]|=)' "$file" || true`;
const ADD_TRUSTED = `${CONTROL_FILE}
grep -Eiq '^[[:space:]]*trusted([[:space:]]|=)' "$file" || printf '\\ntrusted = true\\n' >> "$file"`;

/** Whether `vector.control` still needs the line; a setting other than true is someone's decision. */
export function needsTrustedLine(settings: string): boolean {
  const lines = settings.split('\n').filter((line) => line.trim());
  const other = lines.find((line) => !/^\s*trusted\s*=\s*'?true'?\s*(#.*)?$/i.test(line));
  if (other !== undefined) throw new Refusal(`vector.control in ${POSTGRES} already says "${other.trim()}", which this script does not change. The tests need \`trusted = true\` there.`);
  return lines.length === 0;
}

async function trustVectorIfUnset(): Promise<void> {
  const shell = async (kind: Kind, user: 'postgres' | 'root', script: string) => {
    const result = await docker(kind, 'exec', ['-u', user, POSTGRES, 'sh', '-c', script]);
    if (result.code !== 0) throw new Refusal(`could not check vector.control in ${POSTGRES}: ${result.stderr.trim()}`);
    return result.stdout;
  };
  if (needsTrustedLine(await shell('early', 'postgres', READ_TRUSTED))) {
    stopping();
    await shell('change', 'root', ADD_TRUSTED);
    if (needsTrustedLine(await shell('early', 'postgres', READ_TRUSTED))) throw new Refusal(`could not mark vector as trusted in ${POSTGRES}`);
  }
}

const PROTECTED_LIST = PROTECTED.map((name) => `'${name}'`).join(', ');
/**
 * Every right re0_test should not have, one line each, read as re0_test.
 * Rights it gets through another role count, inherited or not, and so do
 * indirect ones. pg_shdepend is shared by all databases, so what it owns or
 * was granted in `re0` shows here without connecting to it. (A right granted
 * to PUBLIC is nobody's in particular and does not show.)
 */
export const EXCESS_RIGHTS = `
with me as (select * from pg_roles where rolname = current_user)
select 'it may do more than log in and create databases' from me where rolsuper or rolcreaterole or rolreplication or rolbypassrls
union all select 'it may not create databases' from me where not rolcreatedb
union all select 'it belongs to the role ' || r.rolname from pg_roles r, me
  where r.oid <> me.oid and (pg_has_role(me.oid, r.oid, 'member') or exists (select 1 from pg_auth_members m where m.member = me.oid and m.roleid = r.oid))
union all select 'it owns the database ' || d.datname from pg_database d, me where d.datdba = me.oid and d.datname in (${PROTECTED_LIST})
union all select 'it may create schemas in the database ' || d.datname from pg_database d where d.datname in (${PROTECTED_LIST}) and has_database_privilege(d.datname, 'CREATE')
union all select distinct 'it owns or was granted something in the database ' || d.datname from pg_shdepend s join pg_database d on d.oid = s.dbid, me
  where s.refclassid = 'pg_authid'::regclass and s.refobjid = me.oid and d.datname in (${PROTECTED_LIST})
union all select distinct 'it was granted rights on the database ' || d.datname from pg_shdepend s join pg_database d on d.oid = s.objid, me
  where s.refclassid = 'pg_authid'::regclass and s.refobjid = me.oid and s.classid = 'pg_database'::regclass and s.deptype = 'a' and d.datname in (${PROTECTED_LIST})
union all select distinct 'it owns or was granted something shared by all databases' from pg_shdepend s, me
  where s.refclassid = 'pg_authid'::regclass and s.refobjid = me.oid and s.dbid = 0 and s.classid <> 'pg_database'::regclass;`;

async function assertLimited(): Promise<void> {
  const excess = (await asRole('early', EXCESS_RIGHTS)).map(([line]) => line);
  if (excess.length > 0) throw new Refusal(`the role ${ROLE} is not the limited role the tests need: ${excess.join('; ')}. Nothing was changed.`);
}

/* -------------------------------------------------------------- one at a time */

interface Lock {
  /** Open for as long as the lock is held; vitest is given it too. */
  connection: Writable;
  /** Asks the server, over that connection. False too when there is no answer in time. */
  held: () => Promise<boolean>;
  /** Called once if the lock goes before `release`. */
  onLost: (call: () => void) => void;
  release: () => Promise<void>;
}

async function takeLock(): Promise<Lock> {
  const who = `re0 tests: ${basename(process.cwd())}`.replace(/[^\w :.-]/g, '_').slice(0, 60);
  const child = spawn('docker', onEndpoint(['exec', '-e', `PGAPPNAME=${who}`, ...psql(ROLE, 'postgres')]), { detached: true, stdio: ['pipe', 'pipe', 'ignore'], env: dockerEnvironment(process.env) });
  const ended = new Promise<void>((resolve) => child.on('close', () => resolve()));
  let over = false;
  let releasing = false;
  let whenLost: (() => void) | null = null;
  let toldLost = false;
  const lose = () => {
    if (releasing || toldLost || !whenLost) return;
    toldLost = true;
    whenLost();
  };
  child.on('close', () => {
    over = true;
    lose();
  });
  child.stdin.on('error', () => undefined);

  /* One answer, a line, to each question, in order. */
  const questions: ((line: string | null) => void)[] = [];
  let text = '';
  child.stdout.on('data', (chunk) => {
    const lines = (text += chunk).split('\n');
    text = lines.pop()!;
    for (const line of lines) questions.shift()?.(line);
  });
  child.on('close', () => {
    for (const answer of questions.splice(0)) answer(null);
  });
  const ask = (sql: string) =>
    new Promise<string | null>((resolve) => {
      if (over) return resolve(null);
      questions.push(resolve);
      child.stdin.write(`${sql};\n`);
    });

  const failed = new Promise<never>((_, reject) => child.on('error', reject));
  /* One after the answer is for nobody: `close` deals with the rest. */
  failed.catch(() => undefined);
  /* Cut short, its connection ends, and the server lets go of the lock if it had given it. */
  const answer = await bounded('the server', true, Promise.race([ask(`select pg_try_advisory_lock(${LOCK.join(', ')})`), failed]), () => child.kill('SIGKILL'));
  if (answer === null) throw new Error('the connection for the lock ended before it answered');

  /*
   * psql does not notice a connection the server has ended until it uses it,
   * so it is asked. Not answered yet is not lost: the server may be busy.
   */
  const holds = `select count(*) from pg_locks where pid = pg_backend_pid() and granted and locktype = 'advisory' and classid = ${LOCK[0]} and objid = ${LOCK[1]}`;
  let checking = false;
  const timer = setInterval(async () => {
    if (checking) return;
    checking = true;
    if ((await ask(holds)) !== '1') lose();
    checking = false;
  }, LOCK_CHECK_MS);
  const release = async () => {
    releasing = true;
    clearInterval(timer);
    child.stdin.end();
    const killer = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS);
    await ended;
    clearTimeout(killer);
  };
  if (answer === 't') {
    return {
      connection: child.stdin,
      held: () => Promise.race([ask(holds).then((count) => count === '1'), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), STOP_GRACE_MS).unref())]),
      onLost: (call) => {
        whenLost = call;
        if (over) lose();
      },
      release,
    };
  }
  await release();
  const [holder] = await asRole('early', `select a.application_name from pg_locks l join pg_stat_activity a using (pid)
    where l.locktype = 'advisory' and l.granted and l.classid = ${LOCK[0]} and l.objid = ${LOCK[1]} and l.objsubid = 2 limit 1`);
  throw new Refusal(`another test run is active (${holder?.[0] || 'it may be ending now'}). Nothing was changed; try again when it has ended.`, BUSY);
}

/* ------------------------------------------------------------------ the run */

const owned = async (kind: Kind): Promise<OwnedDatabase[]> =>
  (await asRole(kind, 'select oid, datname from pg_database where datdba = current_user::regrole order by datname')).map(([oid, name]) => ({ oid: oid!, name: name! }));

async function migrate(database: string): Promise<void> {
  for (const file of readdirSync(MIGRATIONS).filter((name) => /^\d{4}_.*\.sql$/.test(name)).sort()) {
    stopping();
    /* psql runs and commits the statements one by one, as CI does. */
    await asRole('change', readFileSync(join(MIGRATIONS, file), 'utf8'), database).catch((error: Error) => {
      throw new Refusal(`migration ${file} failed: ${error.message}`, 1);
    });
  }
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    if (child.pid) process.kill(-child.pid, signal);
  } catch {
    /* It has ended. */
  }
}

let vitest: ChildProcess | null = null;
let killer: NodeJS.Timeout | undefined;

function stopTests(signal: NodeJS.Signals): void {
  const child = vitest;
  if (!child) return;
  signalGroup(child, signal);
  killer ??= setTimeout(() => signalGroup(child, 'SIGKILL'), STOP_GRACE_MS);
}

function runTests(args: string[], lock: Lock, home: string, database: string, driver: Driver, proxyPort: number, s3: S3Settings | null): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const child = spawn(VITEST, vitestArguments(args, driver), {
      detached: true,
      stdio: ['ignore', 'inherit', 'inherit', lock.connection, proxyKeep ?? 'ignore'],
      env: testEnvironment(process.env, home, database, proxyPort, s3) as NodeJS.ProcessEnv,
    });
    vitest = child;
    child.on('error', reject);
    child.on('close', (code, signal) => {
      vitest = null;
      clearTimeout(killer);
      /* Nothing it started may still be using the databases. */
      signalGroup(child, 'SIGKILL');
      resolve(code ?? (signal === 'SIGKILL' ? 137 : signal && signal in SIGNALS ? SIGNALS[signal as Stop] : 1));
    });
  });
}

/* ---------------------------------------------------------------- cleaning up */

/** In every query: this one database, this role's connections, and never the one asking. */
const connectionsTo = (name: string) => `from pg_stat_activity where datname = '${name}' and usesysid = current_user::regrole and pid <> pg_backend_pid()`;
export const endConnections = (name: string) => `select pg_terminate_backend(pid) ${connectionsTo(name)}`;
export const countConnections = (name: string) => `select count(*) ${connectionsTo(name)}`;
/** One row only while the database listed is still that one, under that name, and still re0_test's. */
export const stillOurs = (entry: OwnedDatabase) => `select 1 from pg_database where oid = ${Number(entry.oid)} and datname = '${entry.name}' and datdba = current_user::regrole`;

const isOurs = async (entry: OwnedDatabase) => (await asRole('check', stillOurs(entry))).length === 1;

/**
 * The tests are over, but the server may still be working on the last thing
 * they asked for -- making another database, say. Their connections are to
 * the run's database: closed to new ones, and waited for until they are
 * gone, nothing they asked for can still turn up after the list is made.
 */
async function closeOff(entry: OwnedDatabase): Promise<void> {
  if (!(await isOurs(entry))) return;
  await asRole('change', `alter database "${entry.name}" with allow_connections false`);
  for (const until = Date.now() + CHECK_MS; ; ) {
    await asRole('check', endConnections(entry.name));
    const [[open] = []] = await asRole('check', countConnections(entry.name));
    if (open === '0') return;
    if (Date.now() > until) throw new Error(`${open ?? 'some'} of the tests' connections to ${entry.name} have not ended`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * Not `with (force)`: that also ends the server's own processes in the
 * database, such as autovacuum, which re0_test may not do, so the drop
 * fails. A plain drop has the server stop autovacuum, and waits up to 5 s
 * for the rest. What the tests left connected is re0_test's: it is ended
 * first, once new connections are refused, so it cannot connect again.
 * One statement at a time: a drop cannot run in a transaction.
 */
async function dropDatabase(name: string): Promise<void> {
  await asRole('change', `alter database "${name}" with allow_connections false`);
  await asRole('check', endConnections(name));
  await asRole('change', `drop database "${name}"`);
}

async function cleanUp(lock: Lock, before: readonly OwnedDatabase[], run: string): Promise<boolean> {
  let clean = true;
  const failed = (what: string, error: unknown) => {
    clean = false;
    say(`${what}: ${error instanceof Error ? error.message : 'unknown'}`);
  };
  try {
    const own = leftBehind(before, await owned('check'), run).drop.find((entry) => entry.name === run);
    if (own) await closeOff(own).catch((error: unknown) => failed(`could not close ${run}`, error));
    const { drop, unknown } = leftBehind(before, await owned('check'), run);
    for (const entry of drop) {
      /* Each on its own: one that fails does not keep the others. */
      try {
        /* Without the lock another run may have started: only this run's own name is certain to be ours. */
        if (entry.name !== run && !(await lock.held())) throw new Error('the lock was lost, so it may be another run\'s');
        if (await isOurs(entry)) await dropDatabase(entry.name);
      } catch (error) {
        failed(`did not drop ${entry.name}`, error);
      }
    }
    if (unknown.length > 0) failed('left alone', new Error(`nothing says this run made ${unknown.map((entry) => entry.name).join(', ')}`));
    /* Once more, while the lock is still held. */
    const last = leftBehind(before, await owned('check'), run);
    const left = [...last.drop, ...last.unknown].map((entry) => entry.name);
    if (left.length > 0) failed('still there after cleaning up', new Error(left.join(', ')));
  } catch (error) {
    failed(`could not clean up (this run's database is ${run})`, error);
  }
  return clean;
}

async function main(args: string[]): Promise<number> {
  const old = oldVariables(process.env);
  if (old.length > 0) throw new Refusal(`${old.join(', ')}: no longer used. The tests run on the local database server (\`npm run db:up\`), in a temporary database. Unset and try again.`);
  if (!existsSync(VITEST)) throw new Refusal('install the dependencies first (npm ci).');

  for (const signal of Object.keys(SIGNALS) as Stop[]) {
    process.on(signal, () => {
      if (stopped) return say('already stopping: cleaning up first.');
      stopped = signal;
      if (cleaning) say('cleaning up first.');
      stopTests(signal);
      for (const end of [...cutShort]) end();
    });
  }
  /* A closed terminal must not stop the clean-up. */
  for (const stream of [process.stdout, process.stderr]) stream.on('error', () => undefined);

  const driver = driverOf(process.env);
  const s3 = existsSync(S3_TESTS) ? s3Settings(process.env) : null;
  endpoint = await localEndpoint();
  await assertContainers(s3 !== null);
  await createRoleIfMissing();
  await assertSameServer('postgres', null);
  const lock = await takeLock();
  /* Without the lock another run may start, and take what this one makes for its own. */
  lock.onLost(() => {
    lost = true;
    say('the lock was lost (did the server restart?), so the run stops.');
    stopTests('SIGTERM');
  });
  let result = 1;
  try {
    await assertLimited();
    await trustVectorIfUnset();
    const before = await owned('early');
    const run = `test_run_${randomBytes(4).toString('hex')}`;
    const home = mkdtempSync(join(tmpdir(), 're0-test-home-'));
    let status = 1;
    try {
      stopping();
      /* Named first: after a hard kill, this is how to know whose it is. */
      say(`this run's database is ${run}`);
      await asRole('change', `create database "${run}" template template0`);
      await migrate(run);
      stopping();
      const proxyPort = await freePort();
      await startProxy(proxyPort);
      await assertSameServer(run, `127.0.0.1:${proxyPort}/v2`);
      stopping();
      say(`driver ${driver}${args.some((arg) => /^(-c|--config)(=|$)/.test(arg)) ? ' (your --config)' : ''}, S3 tests ${s3 ? 'on re0-dev-storage, bucket re0-test' : 'not in this checkout'}`);
      status = await runTests(args, lock, home, run, driver, proxyPort, s3);
    } catch (error) {
      say(error instanceof Error ? error.message : 'unknown error');
      status = error instanceof Refusal ? error.status : 1;
    }
    if (lost) status = 1;
    cleaning = true;
    stopProxy();
    let clean = await cleanUp(lock, before, run);
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {
      clean = false;
      say(`could not remove the tests' empty home, ${home}`);
    }
    result = clean ? status : status || 1;
  } finally {
    await lock.release();
  }
  /* Whenever it came, even while cleaning up, which was still finished. */
  return stopped ? SIGNALS[stopped as Stop] : result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (status) => process.exit(status),
    (error: unknown) => {
      say(error instanceof Error ? error.message : 'unknown error');
      process.exit(error instanceof Refusal ? error.status : 1);
    },
  );
}
