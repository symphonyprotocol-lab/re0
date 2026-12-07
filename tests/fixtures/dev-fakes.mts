/**
 * Stand-ins for what scripts/dev uses outside itself: docker, drizzle-kit,
 * the database, the lock and the ports. All they do is read and write files
 * in a test's own folder. They are passed in as an argument, which the npm
 * commands never do. Run as a program, it runs `migrate` with them, for tests
 * that send signals:
 *
 *   node --import tsx tests/fixtures/dev-fakes.mts <folder>
 */
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { planMigrations, type AppliedRow } from '../../scripts/dev/database.mjs';
import type { LocalMigration } from '../../scripts/migration-journal.mjs';

export interface FakeConfig {
  /** What `.env.local` gives `npm run dev:online`: listed names only, as online.mjs reads them. */
  envLocal?: Record<string, string>;
  local: LocalMigration[];
  applied: AppliedRow[];
  /** What the nth `state` read answers instead (from 1), or `fail`. */
  reads?: Record<number, { identity?: string; applied?: AppliedRow[]; local?: LocalMigration[]; fail?: true }>;
  /** What `db:deploy` would do with the schema; by default, nothing. */
  deploy?: { archive: boolean; reason: string } | { refuse: string };
  /** The app account's key files; by default, made up and private. */
  storageFiles?: 'missing' | 'open' | 'bad';
  identity?: string;
  counts?: { sealed?: number | 'fail' | 'other'; unfinished?: number | 'fail' | 'other' };
  /** docker */
  dockerHost?: string;
  containers?: Record<string, { running: boolean; ports: Record<string, { HostIp: string; HostPort: string }[] | null> } | null>;
  /** What the nth identity query in the container answers instead. */
  containerIdentity?: Record<number, string>;
  size?: string;
  dump?: 'ok' | 'fails' | 'disk-full' | 'hangs' | 'ignores-end';
  list?: 'ok' | 'fails' | 'without-a-table';
  restore?: 'ok' | 'fails' | 'hangs';
  /** `db:deploy` */
  kit?: 'ok' | 'fails' | 'nothing' | 'partly' | 'twice' | 'hangs';
  lock?: 'held' | 'taken' | 'fails';
  /** What the nth look at the lock answers; true without one. */
  lockChecks?: Record<number, boolean>;
  /** Releasing the lock waits until the file `go` is in the folder, so the process cannot end before then. */
  holdRelease?: boolean;
  /** The lock is lost as soon as this file is in the folder. */
  loseLockAt?: string;
  /** The nth look at the ports that finds one busy. */
  busyAt?: number;
  freeBytes?: number;
  flush?: 'ok' | 'disk-full';
}

export const IDENTITY = '16384 1700000000.123456';
export const PORTS = {
  're0-dev-pg': { running: true, ports: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '5432' }] } },
  're0-dev-storage': { running: true, ports: { '9000/tcp': [{ HostIp: '127.0.0.1', HostPort: '9000' }] } },
};

const DOCKER = `
const fs = require('node:fs'), path = require('node:path');
const at = (name) => path.join(__dirname, '..', name);
const config = JSON.parse(fs.readFileSync(at('config.json'), 'utf8'));
let args = process.argv.slice(2);
fs.appendFileSync(at('calls.log'), 'docker ' + JSON.stringify(args) + '\\n');
fs.writeFileSync(at('docker-env.json'), JSON.stringify(process.env));
const answer = (text, code = 0) => { fs.writeSync(1, text + '\\n'); process.exit(code); };
const count = (name) => { const n = (fs.existsSync(at(name)) ? Number(fs.readFileSync(at(name), 'utf8')) : 0) + 1; fs.writeFileSync(at(name), String(n)); return n; };
const TABLES = ['public one', 'public two', 'drizzle __drizzle_migrations'];
if (args[0] === 'context') answer(config.dockerHost ?? 'unix:///made/up.sock');
if (args[0] !== '--host' || args[1] !== 'unix:///made/up.sock') process.exit(90);
args = args.slice(2);
if (args[0] === 'inspect') {
  const found = config.containers[args.at(-1)];
  if (!found) process.exit(1);
  answer(JSON.stringify(found));
}
if (args[0] !== 'exec' || !args.includes('re0-dev-pg')) process.exit(91);
const label = args.find((arg) => arg.startsWith('PGAPPNAME='));
const text = args.at(-1);
if (args.includes('psql')) {
  if (text.includes('pg_postmaster_start_time')) answer(config.containerIdentity?.[count('identities')] ?? config.containerReal);
  if (text.includes('pg_database_size')) answer(config.size ?? '1000');
  if (text.includes('pg_terminate_backend')) { if (config.dump !== 'ignores-end') fs.writeFileSync(at('ended'), text); answer('t'); }
  if (text.startsWith('select count(*) from pg_stat_activity')) answer(config.dump === 'ignores-end' ? '1' : '0');
  if (text.includes('pg_class')) answer(TABLES.join('\\n'));
  process.exit(92);
}
if (args.includes('pg_dump')) {
  if (!label) process.exit(93);
  fs.writeFileSync(at('dump-label'), label);
  fs.writeSync(1, 'made-up dump');
  if (config.dump === 'disk-full') { fs.writeSync(2, 'write error: no space left on device\\n'); process.exit(1); }
  if (config.dump === 'fails') process.exit(3);
  if (config.dump === 'hangs' || config.dump === 'ignores-end') {
    fs.writeFileSync(at('dump-started'), String(process.pid));
    process.on('SIGTERM', () => {});
    setInterval(() => { if (fs.existsSync(at('ended'))) process.exit(1); }, 20);
    setTimeout(() => process.exit(94), 60_000);
  } else process.exit(0);
} else if (args.includes('pg_restore')) {
  const input = fs.readFileSync(0, 'utf8');
  if (input !== 'made-up dump') process.exit(95);
  if (args.includes('--list')) {
    const listed = config.list === 'without-a-table' ? TABLES.slice(1) : TABLES;
    answer(listed.map((table, n) => (3000 + n) + '; 0 ' + (16000 + n) + ' TABLE DATA ' + table + ' postgres').join('\\n'), config.list === 'fails' ? 1 : 0);
  }
  if (config.restore === 'hangs') { fs.writeFileSync(at('restore-started'), ''); setTimeout(() => process.exit(96), 60_000); }
  else answer('', config.restore === 'fails' ? 1 : 0);
} else process.exit(97);
`;

const KIT = `
const fs = require('node:fs'), path = require('node:path');
const at = (name) => path.join(__dirname, name);
const config = JSON.parse(fs.readFileSync(at('config.json'), 'utf8'));
fs.appendFileSync(at('calls.log'), 'kit ' + JSON.stringify(process.argv.slice(2)) + '\\n');
fs.writeFileSync(at('kit-env.json'), JSON.stringify(process.env));
const run = JSON.parse(fs.readFileSync(at('run.json'), 'utf8')).map((one) => ({ hash: one.hash, createdAt: one.when }));
if (config.kit === 'hangs') {
  fs.writeFileSync(at('kit-started'), String(process.pid));
  setTimeout(() => {}, 60_000);
} else {
  const rows = { nothing: [], partly: run.slice(0, -1), twice: [...run, ...run.slice(-1)], fails: [] }[config.kit] ?? run;
  fs.writeFileSync(at('added.json'), JSON.stringify(rows));
  process.exit(config.kit === 'fails' ? 1 : 0);
}
`;

/** Writes the fakes into `dir` and answers the target and tools to pass. */
export function writeFakes(dir: string, config: FakeConfig) {
  mkdirSync(join(dir, 'bin'), { recursive: true });
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ containers: PORTS, containerReal: IDENTITY, ...config }));
  writeFileSync(join(dir, 'bin', 'docker.cjs'), DOCKER);
  /* The only program in the only folder on its PATH. */
  writeFileSync(join(dir, 'bin', 'docker'), `#!/bin/sh\nexec "${process.execPath}" "${join(dir, 'bin', 'docker.cjs')}" "$@"\n`, { mode: 0o755 });
  writeFileSync(join(dir, 'kit.cjs'), KIT);
  /* The store's credentials, as `npm run db:up` makes them, made up. */
  if (config.storageFiles !== 'missing') {
    mkdirSync(join(dir, 'storage'), { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, 'storage', 'APP_ACCESS_KEY'), config.storageFiles === 'bad' ? 'made up' : 'madeUpAccessKey0001', { mode: 0o600 });
    writeFileSync(join(dir, 'storage', 'APP_SECRET_KEY'), 'madeUpSecretKey000000000000000000001', { mode: 0o600 });
    if (config.storageFiles === 'open') chmodSync(join(dir, 'storage', 'APP_SECRET_KEY'), 0o644);
  }
}

export function fakes(dir: string) {
  const at = (name: string) => join(dir, name);
  const config = JSON.parse(readFileSync(at('config.json'), 'utf8')) as FakeConfig;
  const call = (text: string) => appendFileSync(at('calls.log'), `${text}\n`);
  let reads = 0;
  let checks = 0;
  let ports = 0;
  const target = {
    database: 'made_up', owner: null, url: 'postgres://made-up:made-up@127.0.0.1:1/made_up', user: 'made_up',
    port: 1, loginPort: 2, home: at('home'), backups: at('backups'), checkout: at('checkout'),
    storage: { endpoint: 'http://127.0.0.1:9000', bucket: 'made-up-files', account: 'APP' }, storageSecrets: at('storage'),
  };
  const tools = {
    docker: at('bin/docker'),
    dockerPath: at('bin'),
    migrator: [at('kit.cjs'), 'deploy'],
    query: async (_target: unknown, _env: unknown, what: 'state' | 'sealed' | 'unfinished') => {
      call(`query ${what}`);
      const about = { database: 'made_up', owner: 'made_up', identity: config.identity ?? IDENTITY };
      if (what !== 'state') {
        const count = config.counts?.[what] ?? 0;
        if (count === 'fail') throw new Error('made-up failure');
        return count === 'other' ? { ...about, identity: 'another', [what]: 0 } : { ...about, [what]: count };
      }
      reads += 1;
      const read = config.reads?.[reads];
      if (read?.fail) throw new Error('made-up failure');
      const added = existsSync(at('added.json')) ? (JSON.parse(readFileSync(at('added.json'), 'utf8')) as AppliedRow[]) : [];
      const applied = read?.applied ?? [...config.applied, ...added];
      const plan = planMigrations(applied, read?.local ?? config.local);
      if (reads === 1) writeFileSync(at('run.json'), JSON.stringify(plan.run));
      return { ...about, ...(read?.identity ? { identity: read.identity } : {}), applied, plan, deploy: config.deploy ?? { archive: false, reason: 'public already holds the rebuild schema' } };
    },
    takeLock: async (_target: unknown, _env: unknown, onLost: () => void) => {
      call('lock');
      if (config.lock === 'fails') throw new Error('made-up failure');
      if (config.lock === 'taken') return null;
      const watch = setInterval(() => {
        if (!config.loseLockAt || !existsSync(at(config.loseLockAt))) return;
        clearInterval(watch);
        onLost();
      }, 20);
      return {
        check: async () => {
          checks += 1;
          call('check lock');
          return config.lockChecks?.[checks] ?? true;
        },
        release: async () => {
          clearInterval(watch);
          call('release');
          if (!config.holdRelease) return;
          writeFileSync(at('releasing'), '');
          while (!existsSync(at('go'))) await new Promise((next) => setTimeout(next, 10));
        },
      };
    },
    portBusy: async () => {
      ports += 1;
      call('port');
      return ports === config.busyAt;
    },
    runTogether: async (commands: { name: string; args: string[]; env: Record<string, string> }[]) => {
      call('start');
      writeFileSync(at('started.json'), JSON.stringify(commands));
      return 0;
    },
    envLocal: () => {
      call('env.local');
      return config.envLocal ?? {};
    },
    flush: () => {
      if (config.flush === 'disk-full') throw Object.assign(new Error('made-up failure'), { code: 'ENOSPC' });
    },
    freeBytes: () => config.freeBytes ?? 1e12,
    now: () => new Date('2026-01-02T03:04:05.678Z'),
  };
  return { target, tools };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const load = (name: string) => import(new URL(`../../scripts/dev/${name}`, import.meta.url).href);
  const { command } = await load('environment.mjs');
  const { migrate } = await load('migrate.mjs');
  const { target, tools } = fakes(process.argv[2]!);
  await command(() => migrate(target, [], tools));
}
