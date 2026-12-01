/**
 * What scripts/test-integration.sh runs: the test suite on a temporary
 * database of the local server (`npm run db:up`), dropped afterwards.
 *
 * It only ever uses the two running containers (`docker inspect`, `docker
 * exec`): it makes, starts and removes none. Everything runs as the role
 * re0_test, which may create databases and has no rights in `re0`, except
 * the two steps of `prepareServer`. It never connects to `re0`.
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
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';

const POSTGRES = 're0-dev-pg';
const WSPROXY = 're0-dev-wsproxy';
const PROXY_ADDRESS = '127.0.0.1:5433/v2';
const ROLE = 're0_test';
const MIGRATIONS = 'db/migrations';
const VITEST = 'node_modules/.bin/vitest';
/** The repo's config, reading no `.env` files. */
const CONFIG = 'scripts/test-database.vitest.mts';
/** pg_advisory_lock's two numbers, in the `postgres` database. Another script that runs the tests on this server has to take the same lock. */
export const LOCK = [7230, 1] as const;
const BUSY = 75;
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

export function oldVariables(env: NodeJS.ProcessEnv): string[] {
  return ['PG_CONTAINER', 'PG_PORT', 'WS_PORT'].filter((name) => env[name] !== undefined);
}

/**
 * All the tests get: none of the caller's keys or database addresses, and an
 * empty HOME, where no command-line tool's sign-in can be found. NODE_OPTIONS
 * is for the person running the tests (Node takes no --env-file there).
 */
export function testEnvironment(env: NodeJS.ProcessEnv, home: string, database: string): Record<string, string> {
  const kept = ['PATH', 'TMPDIR', 'TERM', 'LANG', 'LC_ALL', 'TZ', 'CI', 'NO_COLOR', 'FORCE_COLOR', 'NODE_OPTIONS'];
  return {
    ...Object.fromEntries(kept.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]]))),
    HOME: home,
    npm_config_offline: 'true',
    TEST_DATABASE_URL: urlOf(database),
    TEST_WS_PROXY: PROXY_ADDRESS,
  };
}

/** The caller's arguments, as they are. Their own `--config` is used instead of ours: vitest takes one. */
export function vitestArguments(args: readonly string[]): string[] {
  const theirs = args.some((arg) => /^(-c|--config)(=|$)/.test(arg));
  return ['run', ...(theirs ? [] : ['--config', CONFIG]), ...args];
}

/** own-database.ts, the migration tests and database-cutover.test.ts. */
const TEST_MADE = /^(own_[0-9a-f]{8}|m\d{4}_[0-9a-f]{8}|(cutover|fresh)_[a-z]+_[a-z]+)$/;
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

/* ------------------------------------------------------------------ docker */

interface Result {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** In a session of its own, so Ctrl+C reaches this script alone and not a step it is waiting for. */
function docker(command: 'inspect' | 'exec', args: string[], input = ''): Promise<Result> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', [command, ...args], { detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', (error: NodeJS.ErrnoException) => reject(error.code === 'ENOENT' ? new Refusal('docker is not installed, or not on PATH.') : error));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    /* A step that fails early stops reading; its exit code says so. */
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}

const psql = (role: string, database: string) => ['-i', POSTGRES, 'psql', '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-U', role, '-d', database];

async function asRole(sql: string, database = 'postgres'): Promise<string[][]> {
  const { code, stdout, stderr } = await docker('exec', psql(ROLE, database), sql);
  if (code !== 0) throw new Error(stderr.trim() || `psql ended with ${code}`);
  return stdout.split('\n').filter(Boolean).map((line) => line.split('\t'));
}

function urlOf(database: string): string {
  return `postgres://${ROLE}:${ROLE}@127.0.0.1:5432/${database}`;
}

async function assertRunning(): Promise<void> {
  for (const name of [POSTGRES, WSPROXY]) {
    const { code, stdout } = await docker('inspect', ['--type', 'container', '-f', '{{.State.Running}}', name]);
    if (code !== 0 || stdout.trim() !== 'true') throw new Refusal(`${name} is not running. Start the local database with \`npm run db:up\`, then try again.`);
  }
}

/* -------------------------------------------------- setting the server up */

/**
 * The only statement run as `postgres`, in its maintenance database, and only
 * when re0_test cannot connect. An existing role is never changed. The second
 * of two runs at once finds the first one's.
 */
const CREATE_ROLE = `do $$ begin
  create role re0_test login createdb nosuperuser nocreaterole noreplication nobypassrls password 're0_test';
exception when duplicate_object or unique_violation then null;
end $$;`;

async function createRoleIfMissing(): Promise<void> {
  const connects = async () => (await docker('exec', psql(ROLE, 'postgres'), 'select 1')).code === 0;
  if (await connects()) return;
  const made = await docker('exec', psql('postgres', 'postgres'), CREATE_ROLE);
  if (made.code !== 0) throw new Refusal(`could not create the role ${ROLE}: ${made.stderr.trim()}`);
  if (!(await connects())) throw new Refusal(`the role ${ROLE} exists but cannot connect. It was not changed: check it, or drop it to have it made again.`);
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
  const shell = async (user: 'postgres' | 'root', script: string) => {
    const result = await docker('exec', ['-u', user, POSTGRES, 'sh', '-c', script]);
    if (result.code !== 0) throw new Refusal(`could not check vector.control in ${POSTGRES}: ${result.stderr.trim()}`);
    return result.stdout;
  };
  if (needsTrustedLine(await shell('postgres', READ_TRUSTED))) {
    await shell('root', ADD_TRUSTED);
    if (needsTrustedLine(await shell('postgres', READ_TRUSTED))) throw new Refusal(`could not mark vector as trusted in ${POSTGRES}`);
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
const EXCESS_RIGHTS = `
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
  const excess = (await asRole(EXCESS_RIGHTS)).map(([line]) => line);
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
  const child = spawn('docker', ['exec', '-e', `PGAPPNAME=${who}`, ...psql(ROLE, 'postgres')], { detached: true, stdio: ['pipe', 'pipe', 'ignore'] });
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
  const answer = await Promise.race([ask(`select pg_try_advisory_lock(${LOCK.join(', ')})`), failed]);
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
  const [holder] = await asRole(`select a.application_name from pg_locks l join pg_stat_activity a using (pid)
    where l.locktype = 'advisory' and l.granted and l.classid = ${LOCK[0]} and l.objid = ${LOCK[1]} and l.objsubid = 2 limit 1`);
  throw new Refusal(`another test run is active (${holder?.[0] || 'it may be ending now'}). Nothing was changed; try again when it has ended.`, BUSY);
}

/* ------------------------------------------------------------------ the run */

const owned = async (): Promise<OwnedDatabase[]> =>
  (await asRole('select oid, datname from pg_database where datdba = current_user::regrole order by datname')).map(([oid, name]) => ({ oid: oid!, name: name! }));

async function migrate(database: string, stopping: () => void): Promise<void> {
  for (const file of readdirSync(MIGRATIONS).filter((name) => /^\d{4}_.*\.sql$/.test(name)).sort()) {
    stopping();
    /* psql runs and commits the statements one by one, as CI does. */
    await asRole(readFileSync(join(MIGRATIONS, file), 'utf8'), database).catch((error: Error) => {
      throw new Refusal(`migration ${file} failed: ${error.message}`, 1);
    });
  }
}

/** Connects as the tests will: through the proxy, with the role's password. */
async function assertReachable(database: string): Promise<void> {
  const { Client, neonConfig } = await import('@neondatabase/serverless');
  Object.assign(neonConfig, { wsProxy: () => PROXY_ADDRESS, useSecureWebSocket: false, pipelineTLS: false, pipelineConnect: false });
  const client = new Client({ connectionString: urlOf(database), connectionTimeoutMillis: 10_000 });
  client.on('error', () => undefined);
  try {
    await client.connect();
    await client.query('select 1');
  } catch (error) {
    throw new Refusal(`${ROLE} cannot connect through ${WSPROXY}: ${error instanceof Error ? error.message : 'unknown'}. The role's password may have been changed.`);
  } finally {
    await client.end().catch(() => undefined);
  }
}

const SIGNALS = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const;
type Stop = keyof typeof SIGNALS;

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    if (child.pid) process.kill(-child.pid, signal);
  } catch {
    /* It has ended. */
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
  await asRole(`alter database "${name}" with allow_connections false`);
  await asRole(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${name}' and usesysid = current_user::regrole and pid <> pg_backend_pid()`);
  await asRole(`drop database "${name}"`);
}

async function cleanUp(lock: Lock, before: readonly OwnedDatabase[], run: string): Promise<boolean> {
  let clean = true;
  try {
    const { drop, unknown } = leftBehind(before, await owned(), run);
    for (const entry of drop) {
      /* Each on its own: one that fails does not keep the others. */
      try {
        /* Without the lock another run may have started: only this run's own name is certain to be ours. */
        if (entry.name !== run && !(await lock.held())) throw new Error('the lock was lost, so it may be another run\'s');
        const still = await asRole(`select 1 from pg_database where oid = ${Number(entry.oid)} and datname = '${entry.name}' and datdba = current_user::regrole`);
        if (still.length > 0) await dropDatabase(entry.name);
      } catch (error) {
        clean = false;
        say(`did not drop ${entry.name}: ${error instanceof Error ? error.message : 'unknown'}`);
      }
    }
    if (unknown.length > 0) {
      clean = false;
      say(`left alone, since nothing says this run made them: ${unknown.map((entry) => entry.name).join(', ')}`);
    }
  } catch (error) {
    clean = false;
    say(`could not clean up (this run's database is ${run}): ${error instanceof Error ? error.message : 'unknown'}`);
  }
  return clean;
}

async function main(args: string[]): Promise<number> {
  const old = oldVariables(process.env);
  if (old.length > 0) throw new Refusal(`${old.join(', ')}: no longer used. The tests run on the local database server (\`npm run db:up\`), in a temporary database. Unset and try again.`);
  if (!existsSync(VITEST)) throw new Refusal('install the dependencies first (npm ci).');

  let stopped: Stop | null = null;
  let vitest: ChildProcess | null = null;
  const stopTests = (signal: NodeJS.Signals) => {
    if (!vitest) return;
    const child = vitest;
    signalGroup(child, signal);
    setTimeout(() => signalGroup(child, 'SIGKILL'), STOP_GRACE_MS).unref();
  };
  for (const signal of Object.keys(SIGNALS) as Stop[]) {
    process.on(signal, () => {
      if (stopped) return say('already stopping: cleaning up first.');
      stopped = signal;
      stopTests(signal);
    });
  }
  /* A closed terminal must not stop the clean-up. */
  for (const stream of [process.stdout, process.stderr]) stream.on('error', () => undefined);
  let lost = false;
  const stopping = () => {
    if (lost) throw new Refusal('nothing more is started.', 1);
    if (stopped) throw new Refusal(`stopped by ${stopped}`, SIGNALS[stopped]);
  };

  await assertRunning();
  await createRoleIfMissing();
  const lock = await takeLock();
  /* Without the lock another run may start, and take what this one makes for its own. */
  lock.onLost(() => {
    lost = true;
    say('the lock was lost (did the server restart?), so the run stops.');
    stopTests('SIGTERM');
  });
  try {
    await assertLimited();
    await trustVectorIfUnset();
    const before = await owned();
    const run = `test_run_${randomBytes(4).toString('hex')}`;
    const home = mkdtempSync(join(tmpdir(), 're0-test-home-'));
    let status = 1;
    try {
      stopping();
      await asRole(`create database "${run}" template template0`);
      await migrate(run, stopping);
      await assertReachable(run);
      stopping();
      say(`running in ${run}`);
      status = await new Promise<number>((resolve, reject) => {
        const child = spawn(VITEST, vitestArguments(args), {
          detached: true,
          stdio: ['ignore', 'inherit', 'inherit', lock.connection],
          env: testEnvironment(process.env, home, run) as NodeJS.ProcessEnv,
        });
        vitest = child;
        child.on('error', reject);
        child.on('close', (code, signal) => {
          /* Nothing it started may still be using the databases. */
          signalGroup(child, 'SIGKILL');
          resolve(code ?? (signal === 'SIGKILL' ? 137 : signal && signal in SIGNALS ? SIGNALS[signal as Stop] : 1));
        });
      });
      vitest = null;
    } catch (error) {
      if (!(error instanceof Refusal)) say(error instanceof Error ? error.message : 'unknown error');
      else say(error.message);
      status = error instanceof Refusal ? error.status : 1;
    }
    if (stopped) status = SIGNALS[stopped as Stop];
    else if (lost) status = 1;
    let clean = await cleanUp(lock, before, run);
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {
      clean = false;
      say(`could not remove the tests' empty home, ${home}`);
    }
    return clean ? status : status || 1;
  } finally {
    await lock.release();
  }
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
