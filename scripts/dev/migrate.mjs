/*
 * `npm run db:migrate`: backs up the local database (re0-dev), checks the
 * backup, then applies this checkout's migrations with `npm run db:deploy`'s
 * own code, as the server does. The database is fixed; no variable or `.env*`
 * file is used.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkGuard, databaseEnv, guardedEnv, HOME, privateDir, ROOT, StopError } from './environment.mjs';
import { onSignals, runChild, signalGroup } from './processes.mjs';
import { checkServer, POSTGRES } from './server.mjs';
import { TOOLS } from './tools.mjs';

const HOUR = 3_600_000;
const STOPPED = 'Nothing was migrated';
const SPARE = 256 * 1024 * 1024;

const TABLES = `select n.nspname || ' ' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'
  and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e') order by 1`;

const pause = (ms) => new Promise((next) => setTimeout(next, ms));
const name = (file) => (file.startsWith(`${HOME}${path.sep}`) ? `~${file.slice(HOME.length)}` : file);

/* ---- Which migrations ---- */

/** Stops for anything `db:deploy` would get wrong, or do to the schema. It has no override: someone has to look. */
function checkPlan({ run, again, skipped, edited, repeated, unknown }, applied, deploy) {
  const problems = [];
  if ('refuse' in deploy) problems.push(`\`npm run db:deploy\` refuses this database: ${deploy.refuse}.`);
  else if (deploy.archive) problems.push(`\`npm run db:deploy\` would move the old app's tables out of public first (${deploy.reason}). That is the production switch-over, not a local migration.`);
  if (skipped.length > 0) {
    problems.push(`${skipped.join(', ')}: not applied, but something newer is, so \`db:deploy\` refuses it (drizzle-kit would skip it). Update this checkout first. Only a migration that has never run on any database may get a later \`when\`.`);
  }
  if (run.length > 0) {
    if (again.length > 0) problems.push(`${again.join(', ')}: already applied, but \`db:deploy\` would run it again. Check whether its \`when\` in db/migrations/meta/_journal.json was changed.`);
    if (unknown > 0) problems.push(`${unknown} applied migration(s) are not in this checkout, or are listed more than once. Check whether the database was migrated from a newer checkout or another branch.`);
    if (edited.length > 0) problems.push(`${edited.join(', ')}: applied with another text. Check whether the file was edited later, or whether another migration has the same \`when\`.`);
    if (repeated.length > 0) problems.push(`${repeated.join(', ')}: the same text or \`when\` as another file in this checkout.`);
    if (applied.some((row) => row.createdAt === null)) problems.push('An applied migration has no time: drizzle-kit would run every migration again. Check how it got there.');
  }
  if (problems.length > 0) throw new StopError(`${STOPPED}, and no backup was made. Check this first:\n\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
}

const rowKey = (row) => `${row.hash} ${row.createdAt}`;
const sameRows = (one, other) => JSON.stringify(one.map(rowKey).sort()) === JSON.stringify(other.map(rowKey).sort());
const sameRun = (one, other) => JSON.stringify(one) === JSON.stringify(other);

/* ---- The backup ---- */

/**
 * Ends this run's pg_dump in the container by its own name, until the docker
 * command that reads from it has ended. True once both are known to be over.
 */
async function endDump(docker, label, over) {
  const mine = `from pg_stat_activity where application_name = '${label}' and datname = current_database() and usename = current_user`;
  const end = Date.now() + 10_000;
  for (;;) {
    await docker.psql(`select pg_terminate_backend(pid) ${mine}`);
    if (over()) {
      const left = await docker.psql(`select count(*) ${mine}`);
      if (left.code === 0 && left.stdout.trim() === '0') return true;
    }
    if (Date.now() >= end) return false;
    await pause(250);
  }
}

/** A complete copy of the database, read back in full before it gets its name. */
async function backUp(target, docker, tools, stop) {
  const failed = (why) => new StopError(`${STOPPED}: the backup failed. ${why}`);
  const dir = privateDir(target.backups);
  /* Git ignores everything here, also when the home folder is a repository. */
  const ignore = path.join(dir, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n', { mode: 0o600 });
  const earlier = fs.readdirSync(dir).filter((file) => file.endsWith('.part'));
  if (earlier.length > 0) console.warn(`Note: earlier runs left unfinished backups, which were not removed:\n${earlier.map((file) => `  ${name(path.join(dir, file))}`).join('\n')}`);

  const size = await docker.psql('select pg_database_size(current_database())');
  const needed = Number(size.stdout.trim()) + SPARE;
  if (size.code !== 0 || !/^\d+$/.test(size.stdout.trim())) throw failed('The size of the database could not be read.');
  if (tools.freeBytes(dir) < needed) throw failed(`There may not be enough free disk space: it needs about ${Math.ceil(needed / 1024 / 1024)} MB in ${name(dir)}.`);

  const tables = await docker.psql(TABLES);
  if (tables.code !== 0) throw failed('The list of tables could not be read.');
  stop.check();

  const stamp = tools.now().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const label = `re0-backup-${randomBytes(8).toString('hex')}`;
  const base = path.join(dir, `${target.database}-${stamp}`);
  const part = `${base}.${label}.part`;
  const fd = fs.openSync(part, 'wx', 0o600);
  /* False while something may still write to the file. */
  let safe = true;
  let finished = false;
  try {
    safe = false;
    let over = false;
    let child;
    const dump = new Promise((resolve) => {
      child = spawn(
        tools.docker,
        docker.command(['exec', '-e', `PGAPPNAME=${label}`, POSTGRES, 'pg_dump', '-Fc', '-U', target.user, '-d', target.database]),
        { env: docker.env, stdio: ['ignore', fd, 'inherit'], detached: true },
      );
      const done = (code) => {
        over = true;
        resolve(code);
      };
      child.on('error', () => done(null));
      child.on('close', done);
    });
    const code = await Promise.race([dump, stop.stopped]);
    if (code !== 0) {
      safe = await endDump(docker, label, () => over);
      /* It is not known to be over: at least nothing here reads from it, and the file stays. */
      if (!safe) signalGroup(child, 'SIGKILL');
    } else {
      safe = true;
    }
    stop.check();
    if (code !== 0) throw failed('pg_dump did not finish. The disk may be full.');
    try {
      tools.flush(fd);
    } catch (error) {
      throw failed(error.code === 'ENOSPC' ? 'The disk is full.' : 'It could not be written to disk.');
    }

    /* Reads back with a descriptor of its own: the dump's is at the end of the file. */
    const readBack = async (args) => {
      const input = fs.openSync(part, 'r');
      try {
        return await docker.exec(['pg_restore', ...args], { input, timeout: HOUR, abort: stop.signal });
      } finally {
        fs.closeSync(input);
      }
    };
    const list = await readBack(['--list']);
    stop.check();
    const saved = new Set([...list.stdout.matchAll(/^\d+; \d+ \d+ TABLE DATA (\S+) (\S+) /gm)].map(([, schema, table]) => `${schema} ${table}`));
    const absent = tables.stdout.split('\n').filter((table) => table && !saved.has(table));
    if (list.code !== 0) throw failed('Its list of contents could not be read.');
    if (absent.length > 0) throw failed(`${absent.length} table(s) are not in it.`);
    const whole = await readBack(['-f', '/dev/null']);
    stop.check();
    if (whole.code !== 0) throw failed('It could not be read back in full.');

    for (let copy = 1; ; copy += 1) {
      const file = `${base}${copy === 1 ? '' : `-${copy}`}.dump`;
      try {
        /* link() never replaces another backup. */
        fs.linkSync(part, file);
        finished = true;
        return file;
      } catch (error) {
        if (error.code !== 'EEXIST' || copy >= 100) throw failed('It could not be given a name.');
      }
    }
  } finally {
    const mine = fs.fstatSync(fd);
    const now = fs.lstatSync(part, { throwIfNoEntry: false });
    fs.closeSync(fd);
    /* Only this run's own file, and only once nothing writes to it. */
    if (safe && now?.ino === mine.ino && now.dev === mine.dev) {
      fs.unlinkSync(part);
      if (!finished) console.error('The unfinished backup was removed.');
    } else if (now) {
      console.error(`The unfinished backup was NOT removed, because something may still write to it: ${name(part)}`);
    }
  }
}

/* ---- The command ---- */

/** What a signal or a lost lock does: ends the running step, then the next check throws. */
function stopper() {
  const controller = new AbortController();
  let reason = null;
  const stopped = new Promise((resolve) => controller.signal.addEventListener('abort', () => resolve(null)));
  const stop = (next) => {
    reason ??= next;
    controller.abort();
  };
  return {
    signal: controller.signal,
    stopped,
    stop,
    reason: () => reason,
    check: () => {
      if (reason) throw new StopError(`${STOPPED}: ${reason.text}.`, reason.code);
    },
  };
}

export async function migrate(target, argv, tools = TOOLS) {
  if (argv.length > 0) throw new StopError(`${STOPPED}: this command takes no options.`, 2);
  const env = guardedEnv();
  await checkGuard(env);

  const stop = stopper();
  const off = onSignals((code) => stop.stop({ text: 'it was stopped', code }));
  let lock = null;
  try {
    try {
      lock = await tools.takeLock(target, env, () => stop.stop({ text: 'its lock was lost', code: 1 }));
    } catch {
      throw new StopError(`${STOPPED}: the local database on 127.0.0.1:5432 did not answer, so its lock could not be taken.\nIf re0-dev is not running, start it with:\n\n  npm run db:up`);
    }
    if (lock === null) throw new StopError(`${STOPPED}: another \`npm run db:migrate\` is running.`);
    stop.check();
    return await locked(target, env, tools, stop, lock);
  } finally {
    await lock?.release();
    off();
  }
}

async function locked(target, env, tools, stop, lock) {
  const checkPorts = async () => {
    for (const port of [target.port, target.loginPort]) {
      if (await tools.portBusy(port)) throw new StopError(`${STOPPED}: port ${port} is in use, maybe by \`npm run dev\`. Stop that first. Nothing was stopped.`);
    }
  };

  const before = await tools.query(target, env, 'state', STOPPED);
  const docker = await checkServer(target, before, tools, STOPPED);
  checkPlan(before.plan, before.applied, before.deploy);
  const { run } = before.plan;
  if (run.length === 0) {
    console.log(`The local database has all of this checkout's migrations. Nothing to do.`);
    return 0;
  }
  await checkPorts();
  stop.check();

  console.log(`Backing up ${target.database} before applying ${run.length} migration(s)...`);
  const backup = await backUp(target, docker, tools, stop);
  console.log(`Backup: ${name(backup)}\nIt has every table and was read in full, but it was not restored anywhere.`);

  /* Everything again: time has passed. */
  await checkPorts();
  const again = await tools.query(target, env, 'state', STOPPED);
  if (again.identity !== before.identity || !sameRows(again.applied, before.applied) || !sameRun(again.plan.run, run)) {
    throw new StopError(`${STOPPED}: the database or this checkout's migrations changed during the backup. Check why, then start again.`);
  }
  await checkServer(target, again, tools, STOPPED);
  if (!(await lock.check())) stop.stop({ text: 'its lock was lost', code: 1 });
  stop.check();

  const unknown = (why, code = 1) => new StopError(`The result is unknown: ${why}. Check the database before you use it.\nThe backup from before is ${name(backup)}`, code);
  const exit = await runChild(process.execPath, tools.migrator, {
    cwd: ROOT,
    env: { ...env, ...databaseEnv(target) },
    stdio: ['ignore', 'inherit', 'inherit'],
    abort: stop.signal,
  });
  const interrupted = () => {
    const reason = stop.reason();
    if (reason) throw unknown(`${reason.text} while the migrations ran or were being checked`, reason.code);
  };
  interrupted();
  if (exit !== 0) throw unknown('`db:deploy` did not finish');

  /* The database decides, not the exit code. */
  let after;
  try {
    after = await tools.query(target, env, 'state', 'The result is unknown');
    await checkServer(target, after, tools, 'The result is unknown');
  } catch {
    interrupted();
    throw unknown('the database could not be checked afterwards');
  }
  interrupted();
  if (after.identity !== before.identity) throw unknown('another database answered afterwards');
  if (!sameRows(after.applied, [...before.applied, ...run.map(({ hash, when }) => ({ hash, createdAt: when }))])) {
    throw unknown('the list of applied migrations is not exactly what it should be');
  }
  if (!(await lock.check())) throw unknown('its lock was lost while the result was being checked');
  interrupted();
  console.log('All migrations are applied.');
  return 0;
}
