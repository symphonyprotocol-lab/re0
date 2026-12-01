/**
 * scripts/test-database.mts, which ./scripts/test-integration.sh runs. Its
 * decisions are called directly; its steps run against a made-up `docker`
 * and database driver, which note each call and answer as told. The real
 * docker is not on PATH, and in place of vitest is a script that only notes
 * it was started, so no container or database is touched. What happens once
 * vitest runs is checked by hand, on a real server.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dropDatabase } from '../fixtures/drop-database';
import { countConnections, dockerEnvironment, endConnections, EXCESS_RIGHTS, leftBehind, needsTrustedLine, oldVariables, publishesOnly, stillOurs, testEnvironment, vitestArguments } from '../../scripts/test-database.mjs';

const ROOT = process.cwd();

describe('which databases a run drops', () => {
  const entry = (oid: number, name: string) => ({ oid: String(oid), name });
  const run = 'test_run_0a1b2c3d';

  it('drops its own and the ones the tests name, and only new ones', () => {
    const before = [entry(10, 'own_11111111'), entry(11, 'test_run_ffffffff')];
    const made = [entry(20, run), entry(21, 'own_22222222'), entry(22, 'm0101_0a1b2c3d'), entry(23, 'cutover_abc_d'), entry(24, 'fresh_abc_e')];
    expect(leftBehind(before, [...before, ...made], run)).toEqual({ drop: made, unknown: [] });
  });

  it('goes by oid: a name that was there before, on a new database, is new', () => {
    expect(leftBehind([entry(10, 'own_11111111')], [entry(30, 'own_11111111')], run).drop).toEqual([entry(30, 'own_11111111')]);
  });

  it('never drops re0, a system database, another run\'s or one it does not know, and leaves dev_ ones out', () => {
    const others = ['re0', 'postgres', 'template0', 'template1', 'test_run_99999999', 'own_11111111; drop', 'own_1', 'notes'].map((name, index) => entry(40 + index, name));
    expect(leftBehind([], [...others, entry(60, 'dev_rees_0a1b2c3d')], run)).toEqual({ drop: [], unknown: others });
    for (const name of ['re0', 'postgres', 'template1']) expect(leftBehind([], [entry(1, name)], name).drop).toEqual([]);
  });
});

describe('dropping a database', () => {
  const asked = async (there: boolean, name = 'own_11111111') => {
    const statements: string[] = [];
    await dropDatabase(async (statement) => {
      statements.push(statement);
      return { rows: there ? [{}] : [] };
    }, name);
    return statements;
  };

  it('refuses new connections, ends this role\'s own, then drops, one statement each', async () => {
    expect(await asked(true)).toEqual([
      "select 1 from pg_database where datname = 'own_11111111'",
      'alter database "own_11111111" with allow_connections false',
      "select pg_terminate_backend(pid) from pg_stat_activity where datname = 'own_11111111' and usesysid = current_user::regrole and pid <> pg_backend_pid()",
      'drop database if exists "own_11111111"',
    ]);
  });

  it('does nothing for one that is not there, and takes only plain names', async () => {
    expect(await asked(false)).toHaveLength(1);
    for (const name of ['', 're0"; drop', 'Own_1', "x'y"]) await expect(asked(true, name)).rejects.toThrow(/not a test's database name/);
  });
});

/* Whole, so that no condition can go without a test noticing. */
describe('the queries that decide what is ended and dropped', () => {
  it('end and count only this role\'s connections to that database, not the one asking', () => {
    const rest = "from pg_stat_activity where datname = 'test_run_0a1b2c3d' and usesysid = current_user::regrole and pid <> pg_backend_pid()";
    expect(endConnections('test_run_0a1b2c3d')).toBe(`select pg_terminate_backend(pid) ${rest}`);
    expect(countConnections('test_run_0a1b2c3d')).toBe(`select count(*) ${rest}`);
  });

  it('check the oid, the name and the owner right before a drop', () => {
    expect(stillOurs({ oid: '42', name: 'own_11111111' })).toBe("select 1 from pg_database where oid = 42 and datname = 'own_11111111' and datdba = current_user::regrole");
  });

  it('look for every right the role should not have', () => {
    expect(EXCESS_RIGHTS).toBe(`
with me as (select * from pg_roles where rolname = current_user)
select 'it may do more than log in and create databases' from me where rolsuper or rolcreaterole or rolreplication or rolbypassrls
union all select 'it may not create databases' from me where not rolcreatedb
union all select 'it belongs to the role ' || r.rolname from pg_roles r, me
  where r.oid <> me.oid and (pg_has_role(me.oid, r.oid, 'member') or exists (select 1 from pg_auth_members m where m.member = me.oid and m.roleid = r.oid))
union all select 'it owns the database ' || d.datname from pg_database d, me where d.datdba = me.oid and d.datname in ('re0', 'postgres', 'template0', 'template1')
union all select 'it may create schemas in the database ' || d.datname from pg_database d where d.datname in ('re0', 'postgres', 'template0', 'template1') and has_database_privilege(d.datname, 'CREATE')
union all select distinct 'it owns or was granted something in the database ' || d.datname from pg_shdepend s join pg_database d on d.oid = s.dbid, me
  where s.refclassid = 'pg_authid'::regclass and s.refobjid = me.oid and d.datname in ('re0', 'postgres', 'template0', 'template1')
union all select distinct 'it was granted rights on the database ' || d.datname from pg_shdepend s join pg_database d on d.oid = s.objid, me
  where s.refclassid = 'pg_authid'::regclass and s.refobjid = me.oid and s.classid = 'pg_database'::regclass and s.deptype = 'a' and d.datname in ('re0', 'postgres', 'template0', 'template1')
union all select distinct 'it owns or was granted something shared by all databases' from pg_shdepend s, me
  where s.refclassid = 'pg_authid'::regclass and s.refobjid = me.oid and s.dbid = 0 and s.classid <> 'pg_database'::regclass;`);
  });
});

describe('which docker', () => {
  it('keeps nothing that could choose another one', () => {
    const env = { PATH: '/bin', DOCKER_CONFIG: '/c', DOCKER_HOST: 'x', DOCKER_CONTEXT: 'x', DOCKER_TLS: 'x', DOCKER_TLS_VERIFY: 'x', DOCKER_CERT_PATH: 'x' } as unknown as NodeJS.ProcessEnv;
    expect(dockerEnvironment(env)).toEqual({ PATH: '/bin', DOCKER_CONFIG: '/c' });
  });

  it('takes a container only if it publishes that one port, to this computer', () => {
    const to = (HostIp: string, HostPort: string) => [{ HostIp, HostPort }];
    const ok = (ports: unknown) => publishesOnly(JSON.stringify(ports), '5432');
    expect(ok({ '5432/tcp': to('127.0.0.1', '5432') })).toBe(true);
    expect(ok({ '5432/tcp': to('127.0.0.1', '5432'), '9/tcp': null })).toBe(true);
    for (const ports of [{}, null, { '5432/tcp': null }, { '5432/tcp': to('0.0.0.0', '5432') }, { '5432/tcp': to('127.0.0.1', '5439') }, { '5433/tcp': to('127.0.0.1', '5432') }, { '5432/udp': to('127.0.0.1', '5432') }, { '5432/tcp': [...to('127.0.0.1', '5432'), ...to('::1', '5432')] }, { '5432/tcp': to('127.0.0.1', '5432'), '9/tcp': to('127.0.0.1', '9') }]) expect(ok(ports)).toBe(false);
    expect(publishesOnly('not json', '5432')).toBe(false);
  });
});

describe('what the tests get', () => {
  it('passes a few settings on, and none of the caller\'s keys, addresses or home', () => {
    const env = testEnvironment(
      { PATH: '/bin', TZ: 'UTC', NODE_OPTIONS: '--no-warnings', HOME: '/home/me', DATABASE_URL: 'x', POSTGRES_URL: 'x', PGHOST: 'x', AI_GATEWAY_API_KEY: 'x', BLOB_READ_WRITE_TOKEN: 'x', VERCEL_OIDC_TOKEN: 'x', SMOKE_REAL_MODEL: '1' } as unknown as NodeJS.ProcessEnv,
      '/tmp/empty',
      'test_run_0a1b2c3d',
    );
    expect(env).toEqual({
      PATH: '/bin', TZ: 'UTC', NODE_OPTIONS: '--no-warnings', HOME: '/tmp/empty', npm_config_offline: 'true',
      TEST_DATABASE_URL: 'postgres://re0_test:re0_test@127.0.0.1:5432/test_run_0a1b2c3d', TEST_WS_PROXY: '127.0.0.1:5433/v2',
    });
  });

  it('reads no .env files, and passes every argument on as it is', () => {
    expect(vitestArguments(['a.test.ts', '-t', 'some name'])).toEqual(['run', '--config', 'scripts/test-database.vitest.mts', 'a.test.ts', '-t', 'some name']);
    for (const theirs of [['-c', 'x.mts'], ['--config', 'x.mts'], ['--config=x.mts']]) expect(vitestArguments(theirs)).toEqual(['run', ...theirs]);
    expect(readFileSync(join(ROOT, 'scripts/test-database.vitest.mts'), 'utf8')).toContain('envDir: false');
  });

  it('notices the old variables, even empty', () => {
    expect(oldVariables({ PG_PORT: '', WS_PORT: '1' } as unknown as NodeJS.ProcessEnv)).toEqual(['PG_PORT', 'WS_PORT']);
  });
});

describe('vector.control', () => {
  it('needs the line only when there is no setting, and refuses any other one', () => {
    expect(needsTrustedLine('')).toBe(true);
    expect(needsTrustedLine('trusted = true\n')).toBe(false);
    expect(needsTrustedLine("  TRUSTED='true' # ours\n")).toBe(false);
    for (const text of ['trusted = false\n', 'trusted true\n', 'trusted = true\ntrusted = false\n']) expect(() => needsTrustedLine(text)).toThrow(/does not change/);
  });
});

/* Each starts the script several times; on a busy computer that takes a while. */
describe('scripts/test-integration.sh', { timeout: 30_000 }, () => {
  const SOCKET = 'unix:///made-up/docker.sock';
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 're0-test-database-'));
    for (const name of ['bin', 'scripts', 'db/migrations', 'node_modules/@neondatabase/serverless']) mkdirSync(join(dir, name), { recursive: true });
    cpSync(join(ROOT, 'scripts/test-integration.sh'), join(dir, 'scripts/test-integration.sh'));
    cpSync(join(ROOT, 'scripts/test-database.mts'), join(dir, 'scripts/test-database.mts'));
    symlinkSync(join(ROOT, 'node_modules/tsx'), join(dir, 'node_modules/tsx'));
    mkdirSync(join(dir, 'node_modules/.bin'));
    writeFileSync(join(dir, 'node_modules/.bin/vitest'), `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(join(dir, 'vitest-started'))}, '');\n`);
    chmodSync(join(dir, 'node_modules/.bin/vitest'), 0o755);
    /* All of PATH: no real docker can be found. */
    symlinkSync(process.execPath, join(dir, 'bin/node'));
    for (const name of ['dirname', 'bash']) symlinkSync(['/usr/bin', '/bin'].map((at) => join(at, name)).find((at) => existsSync(at))!, join(dir, 'bin', name));
    writeFileSync(join(dir, 'db/migrations/0000_one.sql'), 'select 1;');
    writeFileSync(join(dir, 'db/migrations/0001_broken.sql'), 'select broken;');
    writeFileSync(join(dir, 'node_modules/@neondatabase/serverless/package.json'), '{ "type": "module", "main": "index.js" }');
    writeFileSync(
      join(dir, 'node_modules/@neondatabase/serverless/index.js'),
      `import fs from 'node:fs';
const dir = ${JSON.stringify(dir)};
const fake = JSON.parse(fs.readFileSync(dir + '/fake.json', 'utf8'));
export const neonConfig = {};
export class Client {
  constructor(options) { fs.appendFileSync(dir + '/connected', options.connectionString + '\\n'); }
  on() {}
  async connect() { if (fake.unreachable) throw new Error('password authentication failed'); }
  async query() { return { rows: [{ at: fake.otherServer ? '2' : '1' }] }; }
  async end() {}
}
`,
    );
    /* Answers by what it is asked; `fake.json` says how. A database it is told to drop is gone from the lists after. */
    writeFileSync(
      join(dir, 'bin/docker'),
      `#!${process.execPath}
const fs = require('node:fs');
const dir = ${JSON.stringify(dir)};
const fake = JSON.parse(fs.readFileSync(dir + '/fake.json', 'utf8'));
const all = process.argv.slice(2);
const host = all[0] === '--host' ? all[1] : null;
const args = host === null ? all : all.slice(2);
const chosen = Object.keys(process.env).filter((name) => /^DOCKER_(HOST|CONTEXT|TLS|CERT)/.test(name));
const note = (input) => fs.appendFileSync(dir + '/calls.jsonl', JSON.stringify({ host, args, input, chosen }) + '\\n');
const noted = () => fs.readFileSync(dir + '/calls.jsonl', 'utf8').split('\\n').filter(Boolean).map((line) => JSON.parse(line).input);
const end = (out, code = 0, err = '') => { process.stdout.write(out); process.stderr.write(err); process.exitCode = code; };
const hang = () => { fs.writeFileSync(dir + '/hanging', String(process.pid)); setInterval(() => {}, 1000); };
if (args[0] === 'context') { note(''); end(fake.context ?? '${SOCKET}\\n', fake.contextFails ? 1 : 0); }
else if (args[0] === 'inspect') {
  note('');
  const port = args.at(-1) === 're0-dev-pg' ? '5432' : '5433';
  if (fake.hang === 'inspect') hang();
  else end((fake.stopped === args.at(-1) ? 'false' : 'true') + ' ' + JSON.stringify(fake.ports?.[args.at(-1)] ?? { [port + '/tcp']: [{ HostIp: '127.0.0.1', HostPort: port }] }) + '\\n');
}
else if (args.includes('sh')) { note(''); end(fake.control ?? 'trusted = true\\n'); }
else {
  let input = '';
  process.stdin.on('data', (chunk) => {
    input += chunk;
    if (input.includes('pg_try_advisory_lock') && !process.locked) { process.locked = true; process.stdout.write(fake.busy ? 'f\\n' : 't\\n'); }
    /* Whether the lock is still held, each time it is asked. */
    const asked = input.split('count(*) from pg_locks').length - 1;
    for (; (process.answered ??= 0) < asked; process.answered += 1) process.stdout.write(fake.lockLost ? '0\\n' : '1\\n');
  });
  process.stdin.on('end', () => {
    if (!fake.pause || process.locked || !input.startsWith(fake.pause)) return answer();
    /* Held until the test lets it go on, as a slow step would be. */
    fs.writeFileSync(dir + '/hanging', String(process.pid));
    const waiting = setInterval(() => { if (fs.existsSync(dir + '/continue')) { clearInterval(waiting); fs.appendFileSync(dir + '/finished', input + '\\n'); answer(); } }, 20);
  });
  const answer = () => {
    const before = noted();
    note(input);
    if (process.locked) return;
    if (input === 'select 1') {
      if (fake.hang === 'role') return hang();
      if (fake.noLogin) return end('', 2, 'FATAL:  role "re0_test" is not permitted to log in');
      return end('1\\n', fake.noRole && !before.some((text) => text.includes('create role')) ? 2 : 0, fake.noRole ? 'FATAL:  role "re0_test" does not exist' : '');
    }
    if (args[args.indexOf('-U') + 1] === 'postgres') return end('');
    if (input.includes('pg_postmaster_start_time')) return end('1\\n');
    if (input.includes('application_name')) return end('re0 tests: elsewhere\\n');
    if (input.includes('pg_shdepend')) return end((fake.excess ?? []).map((line) => line + '\\n').join(''));
    if (input.startsWith('select oid, datname')) {
      const run = before.map((text) => /create database "(test_run_[0-9a-f]+)/.exec(text)?.[1]).find(Boolean);
      const closed = before.some((text) => text.includes('allow_connections false'));
      const dropped = before.map((text) => /^drop database "(.+)"$/.exec(text)?.[1]).filter((name) => name && !fake.dropFails);
      const lines = ((fake.before ?? '') + (run ? (fake.after ?? '') + (closed ? (fake.late ?? '') : '') : '')).replace('RUN', run).split('\\n').filter(Boolean);
      return end(lines.filter((line) => !dropped.includes(line.split('\\t')[1])).map((line) => line + '\\n').join(''));
    }
    if (input.startsWith('select count(*) from pg_stat_activity')) return end(fake.stuck ? '1\\n' : '0\\n');
    if (input.startsWith('select 1 from pg_database')) {
      if (fake.checkFails && input.includes(fake.checkFails)) return end('', 1, 'gone');
      return end(fake.changed && input.includes(fake.changed) ? '' : '1\\n');
    }
    if (input.includes('broken')) return end('', 3, 'column "broken" does not exist');
    if (fake.dropFails && input.startsWith('drop database')) return end('', 1, 'no');
    end('');
  };
}
`,
    );
    chmodSync(join(dir, 'bin/docker'), 0o755);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** Only where giving up is what is tested: the first run of a new file, as the made-up docker is, can take over a second. */
  function giveUpSooner() {
    const script = readFileSync(join(ROOT, 'scripts/test-database.mts'), 'utf8');
    expect(script).toContain('const CHECK_MS = 15_000;');
    writeFileSync(join(dir, 'scripts/test-database.mts'), script.replace('const CHECK_MS = 15_000;', 'const CHECK_MS = 3_000;'));
  }

  interface Call { host: string | null; args: string[]; input: string; chosen: string[] }

  /** `interrupt`: sends SIGINT once the made-up docker says it is waiting; with `fake.pause`, the step then goes on. */
  async function start(fake: Record<string, unknown> = {}, env: Record<string, string> = {}, { interrupt = false, endpoint = SOCKET } = {}) {
    writeFileSync(join(dir, 'fake.json'), JSON.stringify(fake));
    for (const name of ['calls.jsonl', 'connected', 'finished']) writeFileSync(join(dir, name), '');
    for (const name of ['hanging', 'continue', 'vitest-started']) rmSync(join(dir, name), { force: true });
    const child = spawn(join(dir, 'bin/bash'), [join(dir, 'scripts/test-integration.sh')], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { PATH: join(dir, 'bin'), TMPDIR: dir, NODE_ENV: 'test', ...(process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {}), ...env },
    });
    let stderr = '';
    let beforeGoingOn = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const ended = new Promise<number | null>((resolve) => child.on('close', resolve));
    if (interrupt) {
      while (!existsSync(join(dir, 'hanging'))) await new Promise((resolve) => setTimeout(resolve, 20));
      child.kill('SIGINT');
      if (fake.pause) {
        /* Long enough to see that it was not cut short. */
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect([child.exitCode, readFileSync(join(dir, 'finished'), 'utf8')]).toEqual([null, '']);
        beforeGoingOn = stderr;
        writeFileSync(join(dir, 'continue'), '');
      }
    }
    const status = await ended;
    const finished = readFileSync(join(dir, 'finished'), 'utf8').split('\n').filter(Boolean);
    const testsStarted = existsSync(join(dir, 'vitest-started'));
    const calls = readFileSync(join(dir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Call);
    const connected = readFileSync(join(dir, 'connected'), 'utf8').split('\n').filter(Boolean);
    /* Whatever happens: every call but the one that reads docker's settings names the local socket, nothing else chooses one, no container is made or changed, `re0` is never connected to, and `postgres` does its one step. */
    for (const call of calls) {
      expect(call.chosen).toEqual([]);
      if (call.args[0] === 'context') expect([call.host, call.args[1]]).toEqual([null, 'inspect']);
      else expect([call.host, ['inspect', 'exec'].includes(call.args[0]!)]).toEqual([endpoint, true]);
      const at = call.args.indexOf('-d');
      if (at >= 0) expect(call.args[at + 1]).not.toBe('re0');
      if (call.args.includes('-U') && call.args[call.args.indexOf('-U') + 1] === 'postgres') {
        expect(call.args.slice(-2)).toEqual(['-d', 'postgres']);
        expect(call.input).toMatch(/^do \$\$ begin\n {2}create role re0_test login createdb nosuperuser nocreaterole noreplication nobypassrls/);
      }
    }
    for (const address of connected) expect(address).toBe('postgres://re0_test:re0_test@127.0.0.1:5432/postgres');
    const dropped = calls.flatMap((call) => /^drop database "(.+)"$/.exec(call.input)?.[1] ?? []);
    const creates = calls.filter((call) => call.input.includes('create role')).length;
    return { status, stderr, calls, connected, dropped, creates, finished, testsStarted, beforeGoingOn, run: /create database "(\w+)" template template0/.exec(calls.map((call) => call.input).join('\n'))?.[1] };
  }
  const executed = (calls: Call[]) => calls.filter((call) => call.args[0] === 'exec');

  it('refuses the old variables before anything else', async () => {
    for (const name of ['PG_CONTAINER', 'PG_PORT', 'WS_PORT']) {
      const result = await start({}, { [name]: '' });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(`${name}: no longer used`);
      expect(result.calls).toEqual([]);
    }
  });

  it('refuses a docker anywhere but a socket on this computer, before anything is asked of it', async () => {
    const elsewhere = ['ssh://made-up.example', 'tcp://127.0.0.1:2375', 'npipe:////./pipe/made-up', 'unix://made-up', 'unix:///a b'];
    for (const address of elsewhere) {
      const byHost = await start({}, { DOCKER_HOST: address });
      expect([byHost.status, byHost.calls]).toEqual([2, []]);
      expect(byHost.stderr).not.toContain('made-up');
    }
    for (const context of [...elsewhere.slice(0, 2).map((address) => `${address}\n`), '', '\n', `${SOCKET}\nssh://made-up.example\n`]) {
      const byContext = await start({ context });
      expect([byContext.status, byContext.calls.map((call) => call.args[0])]).toEqual([2, ['context']]);
    }
    expect((await start({ contextFails: true })).status).toBe(2);
    /* Which one is meant is not clear, or it is no name at all. */
    for (const env of [{ DOCKER_HOST: SOCKET, DOCKER_CONTEXT: 'other' }, { DOCKER_CONTEXT: '--help' }] as Record<string, string>[]) {
      const unclear = await start({}, env);
      expect([unclear.status, unclear.calls]).toEqual([2, []]);
    }
  });

  it('follows DOCKER_HOST or DOCKER_CONTEXT to a local socket, and names it on every call', async () => {
    const other = 'unix:///made-up/other.sock';
    const byHost = await start({ busy: true }, { DOCKER_HOST: other, DOCKER_TLS_VERIFY: '1' }, { endpoint: other });
    expect([byHost.status, byHost.calls.some((call) => call.args[0] === 'context')]).toEqual([75, false]);
    const byContext = await start({ busy: true }, { DOCKER_CONTEXT: 'desktop-linux' });
    expect([byContext.status, byContext.calls[0]!.args.at(-1)]).toEqual([75, 'desktop-linux']);
  });

  it('asks for npm run db:up when a container is not running, and starts nothing', async () => {
    for (const stopped of ['re0-dev-pg', 're0-dev-wsproxy']) {
      const result = await start({ stopped });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(`${stopped} is not running. Start the local database with \`npm run db:up\``);
      expect(executed(result.calls)).toEqual([]);
    }
  });

  it('refuses containers published anywhere else, before any exec', async () => {
    for (const name of ['re0-dev-pg', 're0-dev-wsproxy']) {
      const result = await start({ noRole: true, ports: { [name]: { '5432/tcp': [{ HostIp: '0.0.0.0', HostPort: '5432' }] } } });
      expect([result.status, executed(result.calls), result.connected]).toEqual([2, [], []]);
      expect(result.stderr).toContain(`${name} does not publish exactly 127.0.0.1:`);
    }
  });

  it('refuses when the proxy cannot be used or leads elsewhere, before the lock or the root step', async () => {
    for (const [fake, reason] of [[{ unreachable: true }, 'cannot connect through re0-dev-wsproxy'], [{ otherServer: true }, 'leads to another server']] as const) {
      const result = await start({ ...fake, control: '' });
      expect([result.status, result.connected.length]).toEqual([2, 1]);
      expect(result.stderr).toContain(reason);
      expect(result.calls.some((call) => call.input.includes('pg_try_advisory_lock') || call.args.includes('sh'))).toBe(false);
    }
  });

  it('gives up on a question nobody answers, and at once on Ctrl+C, changing nothing', async () => {
    for (const hang of ['inspect', 'role']) {
      const began = Date.now();
      const stopped = await start({ hang, noRole: true }, {}, { interrupt: true });
      expect([stopped.status, stopped.creates]).toEqual([130, 0]);
      expect(stopped.stderr).toContain('stopped by SIGINT');
      expect(Date.now() - began).toBeLessThan(10_000);
    }
    giveUpSooner();
    const slow = await start({ hang: 'inspect' });
    expect(slow.status).toBe(2);
    expect(slow.stderr).toContain('docker did not answer within');
  });

  it('stops with 75 while another run is active, and changes nothing', async () => {
    const result = await start({ busy: true });
    expect(result.status).toBe(75);
    expect(result.stderr).toContain('another test run is active (re0 tests: elsewhere)');
    expect(result.run).toBeUndefined();
    expect(result.calls.some((call) => call.args.includes('root') || /create|drop/.test(call.input))).toBe(false);
  });

  it('creates the role only when the server says there is none', async () => {
    expect((await start({ busy: true })).creates).toBe(0);
    const made = await start({ noRole: true, busy: true });
    expect([made.status, made.creates]).toEqual([75, 1]);
    const refused = await start({ noLogin: true });
    expect([refused.status, refused.creates]).toEqual([2, 0]);
    expect(refused.stderr).toContain('cannot connect, and was not changed: FATAL:  role "re0_test" is not permitted to log in');
  });

  it('refuses a role with other rights, and a vector.control that says otherwise', async () => {
    const role = await start({ excess: ['it belongs to the role postgres'] });
    expect([role.status, role.run]).toEqual([2, undefined]);
    expect(role.stderr).toContain('it belongs to the role postgres');
    const control = await start({ control: 'trusted = false\n' });
    expect([control.status, control.run]).toEqual([2, undefined]);
    for (const { calls } of [role, control]) expect(calls.some((call) => call.args.includes('root'))).toBe(false);
  });

  it('after a failed migration drops what is its own, names what is not, and fails', async () => {
    const before = '10\town_11111111\n';
    const result = await start({ before, after: '20\tRUN\n21\town_22222222\n22\tdev_mine_0a1b2c3d\n23\tnotes\n' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('migration 0001_broken.sql failed: column "broken" does not exist');
    expect(result.run).toMatch(/^test_run_[0-9a-f]{8}$/);
    expect(result.dropped).toEqual([result.run, 'own_22222222']);
    expect(result.stderr).toContain('left alone: nothing says this run made notes');
    expect(result.stderr).toContain('still there after cleaning up: notes\n');
    /* Each was checked, refused new connections, had its own ended, then was dropped. */
    const steps = result.calls.map((call) => call.input).filter((input) => input.includes('own_22222222'));
    expect(steps).toEqual([stillOurs({ oid: '21', name: 'own_22222222' }), 'alter database "own_22222222" with allow_connections false', endConnections('own_22222222'), 'drop database "own_22222222"']);
  });

  it('closes the run\'s database and waits for its connections before it lists what is left', async () => {
    /* One the server only finished making once the tests' connections had ended. */
    const result = await start({ after: '20\tRUN\n', late: '21\town_33333333\n' });
    expect(result.dropped).toEqual([result.run, 'own_33333333']);
    const inputs = result.calls.map((call) => call.input);
    const first = inputs.indexOf(`alter database "${result.run}" with allow_connections false`);
    expect(inputs.slice(first + 1, first + 4)).toEqual([endConnections(result.run!), countConnections(result.run!), expect.stringMatching(/^select oid, datname/)]);
    /* Listed once more after the drops, before the lock is let go. */
    expect(inputs.slice(-2)).toEqual([expect.stringMatching(/^select oid, datname/), expect.stringContaining('pg_try_advisory_lock(7230, 1)')]);

    giveUpSooner();
    const stuck = await start({ after: '20\tRUN\n', stuck: true });
    expect([stuck.status, stuck.dropped]).toEqual([1, [stuck.run]]);
    expect(stuck.stderr).toContain(`could not close ${stuck.run}: 1 of the tests' connections`);
  });

  it('names its database before it makes it', async () => {
    const result = await start({ after: '20\tRUN\n', pause: 'create database' }, {}, { interrupt: true });
    expect([result.status, result.testsStarted, result.dropped]).toEqual([130, false, [result.run]]);
    /* Printed while the step that makes it was still held. */
    expect(result.beforeGoingOn).toContain(`this run's database is ${result.run}`);
  });

  it('lets the last migration finish after Ctrl+C, then cleans up without starting the tests', async () => {
    writeFileSync(join(dir, 'db/migrations/0001_broken.sql'), 'select last;');
    const result = await start({ after: '20\tRUN\n21\town_22222222\n', pause: 'select last' }, {}, { interrupt: true });
    expect([result.status, result.testsStarted, result.finished]).toEqual([130, false, ['select last;']]);
    expect(result.dropped).toEqual([result.run, 'own_22222222']);
    expect(result.stderr).not.toContain('still there');
  });

  it('finishes cleaning up when Ctrl+C comes then, and says so in its status', async () => {
    writeFileSync(join(dir, 'db/migrations/0001_broken.sql'), 'select last;');
    const after = '20\tRUN\n21\town_22222222\n';
    const undisturbed = await start({ after });
    expect([undisturbed.status, undisturbed.testsStarted, undisturbed.dropped]).toEqual([0, true, [undisturbed.run, 'own_22222222']]);
    const result = await start({ after, pause: 'drop database "test_run_' }, {}, { interrupt: true });
    expect([result.status, result.testsStarted, result.dropped]).toEqual([130, true, [result.run, 'own_22222222']]);
    expect(result.finished).toEqual([`drop database "${result.run}"`]);
    /* One that cannot be dropped is still reported. */
    const failed = await start({ after, pause: 'drop database "test_run_', dropFails: true }, {}, { interrupt: true });
    expect(failed.status).toBe(130);
    expect(failed.stderr).toContain(`did not drop ${failed.run}: no`);
    expect(failed.stderr).toContain(`still there after cleaning up: ${failed.run}, own_22222222`);
  });

  it('drops nothing that is no longer the one it listed', async () => {
    const result = await start({ after: '20\tRUN\n21\town_22222222\n', changed: 'own_22222222' });
    expect([result.status, result.dropped]).toEqual([1, [result.run]]);
    expect(result.calls.some((call) => call.input.startsWith('alter database "own_22222222"'))).toBe(false);
    expect(result.stderr).toContain('still there after cleaning up: own_22222222');
  });

  it('goes on to the others when one cannot be checked or dropped, and lets go of the lock', async () => {
    const after = '20\tRUN\n21\town_22222222\n22\tm0101_0a1b2c3d\n';
    const unchecked = await start({ after, checkFails: 'own_22222222' });
    expect(unchecked.status).toBe(1);
    expect(unchecked.stderr).toContain('did not drop own_22222222: gone');
    expect(unchecked.dropped).toEqual([unchecked.run, 'm0101_0a1b2c3d']);
    const undropped = await start({ after, dropFails: true });
    expect(undropped.status).toBe(1);
    expect(undropped.stderr).toContain(`did not drop ${undropped.run}: no`);
    expect(undropped.dropped).toEqual([undropped.run, 'own_22222222', 'm0101_0a1b2c3d']);
    /* Noted when its connection ended, which comes last. */
    for (const { calls } of [unchecked, undropped]) expect(calls.at(-1)!.input).toContain('pg_try_advisory_lock(7230, 1)');
  });

  it('drops only its own database once the lock is lost', async () => {
    const result = await start({ after: '20\tRUN\n21\town_22222222\n', lockLost: true });
    expect(result.status).toBe(1);
    expect(result.dropped).toEqual([result.run]);
    expect(result.stderr).toContain("did not drop own_22222222: the lock was lost, so it may be another run's");
  });
});

describe('scripts/smoke-real-model.sh', () => {
  /* Read, never run. */
  it('only prints and exits before anything else', () => {
    const [shebang, message, exit] = readFileSync(join(ROOT, 'scripts/smoke-real-model.sh'), 'utf8').split('\n');
    expect(shebang).toBe('#!/usr/bin/env bash');
    expect(message).toMatch(/^echo "[^"$`\\]*disabled until it is reworked[^"$`\\]*" >&2$/);
    expect(exit).toBe('exit 2');
  });
});
