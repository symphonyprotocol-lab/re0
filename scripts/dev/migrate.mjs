/*
 * `npm run db:migrate`: backs up the local database (re0-dev), checks the
 * backup, then applies this checkout's migrations. The database is fixed; no
 * variable or `.env*` file is used. Production migrates through `db:deploy`.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkGuard, collect, databaseEnv, guardedEnv, privateDir, readDatabase, ROOT, shellEnv, StopError } from './environment.mjs';

const CONTAINER = 're0-dev-pg';
const HOUR = 3_600_000;
const NOT_BACKED_UP = 'Nothing was migrated: the backup failed';

/** Only a Docker on this computer, whatever DOCKER_HOST or the chosen context says. */
async function docker() {
  const env = shellEnv();
  const { code, stdout } = await collect('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], { env });
  const host = stdout.trim();
  if (code !== 0) throw new StopError(`${NOT_BACKED_UP}. Docker did not answer. Open Docker and try again.`);
  if (!/^unix:\/\/\/[^\s]+$/.test(host)) throw new StopError(`${NOT_BACKED_UP}. The current Docker context is not on this computer.`);
  return (args, options = {}) => collect('docker', ['--host', host, 'exec', ...(options.input ? ['-i'] : []), CONTAINER, ...args], { env, timeout: HOUR, ...options })
    .then((result) => ({ ...result, host }));
}

const TABLES = `select n.nspname || ' ' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'
  and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e') order by 1`;

/** A complete copy of the database, read back in full before it gets its name. */
async function backUp(target, state) {
  const dir = privateDir(target.backups);
  /* Git ignores everything here, also when the home folder is a repository. */
  fs.writeFileSync(path.join(dir, '.gitignore'), '*\n', { mode: 0o600 });

  const exec = await docker();
  const psql = (query) => exec(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-U', target.user, '-d', target.database, '-c', query]);

  /* The container to back up must hold the database that will be migrated. */
  const identity = await psql("select oid::text || ' ' || extract(epoch from pg_postmaster_start_time())::text from pg_database where datname = current_database()");
  if (identity.code !== 0 || identity.stdout.trim() !== state.identity) {
    throw new StopError(`${NOT_BACKED_UP}. The ${CONTAINER} container does not hold the database on 127.0.0.1:5432. Check it with \`npm run db:up\`.`);
  }
  const tables = await psql(TABLES);
  if (tables.code !== 0) throw new StopError(`${NOT_BACKED_UP}. The list of tables could not be read.`);

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const file = path.join(dir, `${target.database}-${stamp}.dump`);
  const part = `${file}.${process.pid}.part`;
  const fd = fs.openSync(part, 'wx', 0o600);
  let finished = false;
  try {
    const dump = spawn('docker', ['--host', identity.host, 'exec', CONTAINER, 'pg_dump', '-Fc', '-U', target.user, '-d', target.database], {
      env: shellEnv(),
      stdio: ['ignore', fd, 'inherit'],
    });
    const code = await new Promise((resolve) => {
      dump.on('error', () => resolve(null));
      dump.on('close', resolve);
    });
    fs.fsyncSync(fd);
    if (code !== 0) throw new StopError(`${NOT_BACKED_UP}. pg_dump did not finish.`);

    /* Reads back with a descriptor of its own: the dump's is at the end of the file. */
    const readBack = async (args) => {
      const input = fs.openSync(part, 'r');
      try {
        return await exec(['pg_restore', ...args], { input });
      } finally {
        fs.closeSync(input);
      }
    };
    const list = await readBack(['--list']);
    const saved = new Set([...list.stdout.matchAll(/^\d+; \d+ \d+ TABLE DATA (\S+) (\S+) /gm)].map(([, schema, name]) => `${schema} ${name}`));
    const absent = tables.stdout.split('\n').filter((name) => name && !saved.has(name));
    if (list.code !== 0 || absent.length > 0) throw new StopError(`${NOT_BACKED_UP} its check: ${absent.length} table(s) are not in it.`);
    if ((await readBack(['-f', '/dev/null'])).code !== 0) throw new StopError(`${NOT_BACKED_UP} its check: it could not be read back.`);

    /* link() never replaces another backup. */
    fs.linkSync(part, file);
    finished = true;
  } finally {
    fs.closeSync(fd);
    fs.rmSync(part, { force: true });
    if (!finished) console.error('The unfinished backup was removed.');
  }
  return file;
}

export async function migrate(target, argv) {
  if (argv.length > 0) throw new StopError('Nothing was migrated: this command takes no options.', 2);
  const env = guardedEnv();
  await checkGuard(env);
  const state = await readDatabase(target, env);
  if (state.skipped.length > 0) {
    throw new StopError(`Nothing was migrated: a newer migration is already applied, so ${state.skipped.join(', ')} would be skipped. Update this checkout; if that does not help, give the migration a later \`when\`.`);
  }
  if (state.missing.length === 0) {
    console.log(`The local database has all of this checkout's migrations. Nothing to do.`);
    return 0;
  }

  console.log(`Backing up ${target.database} before applying ${state.missing.length} migration(s)...`);
  const backup = await backUp(target, state);
  console.log(`Backup, checked: ${backup.replace(os.homedir(), '~')}`);

  const kit = path.join(ROOT, 'node_modules', 'drizzle-kit', 'bin.cjs');
  const run = spawn(process.execPath, [kit, 'migrate'], { cwd: ROOT, env: { ...env, ...databaseEnv(target) }, stdio: ['ignore', 'inherit', 'inherit'] });
  const [code] = await once(run, 'close').catch(() => [null]);

  /* drizzle-kit has been seen to exit 0 without applying anything: the database decides. */
  const after = code === 0 ? await readDatabase(target, env) : null;
  if (!after || after.missing.length > 0) throw new StopError(`The migrations did not finish. The backup from before them is ${backup}.`);
  console.log('All migrations are applied.');
  return 0;
}
