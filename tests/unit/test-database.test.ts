/**
 * scripts/test-database.mts, which ./scripts/test-integration.sh runs. Its
 * decisions are called directly; its steps run against a made-up `docker` on
 * PATH, which notes each call and answers as told, so no container or
 * database is touched. The runs here all stop before they would connect.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dropDatabase } from '../fixtures/drop-database';
import { leftBehind, needsTrustedLine, oldVariables, testEnvironment, vitestArguments } from '../../scripts/test-database.mjs';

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
  const STEPS = [/^alter database "own_11111111" with allow_connections false$/, /^select pg_terminate_backend\(pid\) .*usesysid = current_user::regrole and pid <> pg_backend_pid\(\)$/, /^drop database if exists "own_11111111"$/];
  const asked = async (there: boolean, name = 'own_11111111') => {
    const statements: string[] = [];
    await dropDatabase(async (statement) => {
      statements.push(statement);
      return { rows: there ? [{}] : [] };
    }, name);
    return statements;
  };

  it('refuses new connections, ends this role\'s own, then drops, one statement each', async () => {
    const [check, ...steps] = await asked(true);
    expect(check).toBe("select 1 from pg_database where datname = 'own_11111111'");
    expect(steps).toHaveLength(STEPS.length);
    STEPS.forEach((step, index) => expect(steps[index]).toMatch(step));
  });

  it('does nothing for one that is not there, and takes only plain names', async () => {
    expect(await asked(false)).toHaveLength(1);
    for (const name of ['', 're0"; drop', 'Own_1', "x'y"]) await expect(asked(true, name)).rejects.toThrow(/not a test's database name/);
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

describe('scripts/test-integration.sh', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 're0-test-database-'));
    mkdirSync(join(dir, 'bin'));
    mkdirSync(join(dir, 'scripts'));
    mkdirSync(join(dir, 'db/migrations'), { recursive: true });
    for (const file of ['test-integration.sh', 'test-database.mts']) cpSync(join(ROOT, 'scripts', file), join(dir, 'scripts', file));
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
    writeFileSync(join(dir, 'db/migrations/0000_one.sql'), 'select 1;');
    writeFileSync(join(dir, 'db/migrations/0001_broken.sql'), 'select broken;');
    /* Answers by what it is asked; `FAKE` (JSON, written below) says how. `owned` is read again each time, one answer after another. */
    writeFileSync(
      join(dir, 'bin/docker'),
      `#!${process.execPath}
const fs = require('node:fs');
const dir = ${JSON.stringify(dir)};
const fake = JSON.parse(fs.readFileSync(dir + '/fake.json', 'utf8'));
const args = process.argv.slice(2);
const note = (input) => fs.appendFileSync(dir + '/calls.jsonl', JSON.stringify({ args, input }) + '\\n');
const end = (out, code = 0, err = '') => { process.stdout.write(out); process.stderr.write(err); process.exitCode = code; };
if (args[0] === 'inspect') { note(''); end(fake.stopped === args.at(-1) ? 'false\\n' : 'true\\n'); }
else if (args.includes('sh')) { note(''); end(fake.control ?? 'trusted = true\\n'); }
else {
  let input = '';
  process.stdin.on('data', (chunk) => {
    input += chunk;
    if (input.includes('pg_try_advisory_lock') && !process.locked) { process.locked = true; process.stdout.write(fake.busy ? 'f\\n' : 't\\n'); }
    /* Whether the lock is still held, each time it is asked. */
    const asked = input.split('pg_backend_pid()').length - 1;
    for (; (process.answered ??= 0) < asked; process.answered += 1) process.stdout.write(fake.lockLost ? '0\\n' : '1\\n');
  });
  process.stdin.on('end', () => {
    note(input);
    const user = args[args.indexOf('-U') + 1];
    if (process.locked) return;
    if (input === 'select 1') {
      const made = fs.readFileSync(dir + '/calls.jsonl', 'utf8').includes('create role');
      return end('1\\n', fake.noRole && !(made && fake.roleWorks) ? 2 : 0);
    }
    if (user === 'postgres') return end('');
    if (input.includes('application_name')) return end('re0 tests: elsewhere\\n');
    if (input.includes('pg_shdepend')) return end((fake.excess ?? []).map((line) => line + '\\n').join(''));
    if (input.includes('select oid, datname')) {
      const asked = fs.readFileSync(dir + '/calls.jsonl', 'utf8').split('select oid, datname').length - 1;
      const created = /create database \\\\"(test_run_[0-9a-f]+)/.exec(fs.readFileSync(dir + '/calls.jsonl', 'utf8'))?.[1];
      return end(asked === 1 ? (fake.before ?? '') : (fake.after ?? '').replace('RUN', created));
    }
    if (input.startsWith('select 1 from pg_database')) return fake.checkFails && input.includes(fake.checkFails) ? end('', 1, 'gone') : end('1\\n');
    if (input.includes('broken')) return end('', 3, 'column "broken" does not exist');
    if (fake.dropFails && input.startsWith('drop database')) return end('', 1, 'no');
    end('');
  });
}
`,
    );
    chmodSync(join(dir, 'bin/docker'), 0o755);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function start(fake: Record<string, unknown> = {}, env: Record<string, string> = {}) {
    writeFileSync(join(dir, 'fake.json'), JSON.stringify(fake));
    writeFileSync(join(dir, 'calls.jsonl'), '');
    const result = spawnSync('bash', [join(dir, 'scripts/test-integration.sh')], {
      encoding: 'utf8',
      env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, TMPDIR: dir, NODE_ENV: 'test', ...(process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {}), ...env },
    });
    const calls = readFileSync(join(dir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { args: string[]; input: string });
    /* Whatever happens: no container is made or changed, `re0` is never connected to, and `postgres` and root do only their one step each. */
    for (const call of calls) {
      expect(['inspect', 'exec']).toContain(call.args[0]);
      const at = call.args.indexOf('-d');
      if (at >= 0) expect(call.args[at + 1]).not.toBe('re0');
      if (call.args.includes('-U') && call.args[call.args.indexOf('-U') + 1] === 'postgres') {
        expect(call.args.slice(-2)).toEqual(['-d', 'postgres']);
        expect(call.input).toMatch(/^do \$\$ begin\n {2}create role re0_test login createdb nosuperuser nocreaterole noreplication nobypassrls/);
      }
    }
    const dropped = calls.flatMap((call) => /^drop database "(.+)"$/.exec(call.input)?.[1] ?? []);
    return { ...result, calls, dropped, run: /create database "(\w+)" template template0/.exec(calls.map((call) => call.input).join('\n'))?.[1] };
  }

  it('refuses the old variables before anything else', () => {
    for (const name of ['PG_CONTAINER', 'PG_PORT', 'WS_PORT']) {
      const result = start({}, { [name]: '' });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(`${name}: no longer used`);
      expect(result.calls).toEqual([]);
    }
  });

  it('asks for npm run db:up when a container is not running, and starts nothing', () => {
    for (const stopped of ['re0-dev-pg', 're0-dev-wsproxy']) {
      const result = start({ stopped });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(`${stopped} is not running. Start the local database with \`npm run db:up\``);
      expect(result.calls.every((call) => call.args[0] === 'inspect')).toBe(true);
    }
  });

  it('stops with 75 while another run is active, and changes nothing', () => {
    const result = start({ busy: true });
    expect(result.status).toBe(75);
    expect(result.stderr).toContain('another test run is active (re0 tests: elsewhere)');
    expect(result.run).toBeUndefined();
    expect(result.calls.some((call) => call.args.includes('root') || /create|drop/.test(call.input))).toBe(false);
  });

  it('creates the role only when it cannot connect, and leaves one that still cannot alone', () => {
    const creates = (calls: { input: string }[]) => calls.filter((call) => call.input.includes('create role')).length;
    expect(creates(start({ busy: true }).calls)).toBe(0);
    const made = start({ noRole: true, roleWorks: true, busy: true });
    expect([made.status, creates(made.calls)]).toEqual([75, 1]);
    const refused = start({ noRole: true });
    expect([refused.status, creates(refused.calls)]).toEqual([2, 1]);
    expect(refused.stderr).toContain('exists but cannot connect. It was not changed');
  });

  it('refuses a role with other rights, and a vector.control that says otherwise', () => {
    const role = start({ excess: ['it belongs to the role postgres'] });
    expect([role.status, role.run]).toEqual([2, undefined]);
    expect(role.stderr).toContain('it belongs to the role postgres');
    const control = start({ control: 'trusted = false\n' });
    expect([control.status, control.run]).toEqual([2, undefined]);
    for (const { calls } of [role, control]) expect(calls.some((call) => call.args.includes('root'))).toBe(false);
  });

  it('after a failed migration drops what is its own, names what is not, and fails', () => {
    const before = '10\town_11111111\n';
    const result = start({ before, after: `${before}20\tRUN\n21\town_22222222\n22\tdev_mine_0a1b2c3d\n23\tnotes\n` });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('migration 0001_broken.sql failed: column "broken" does not exist');
    expect(result.run).toMatch(/^test_run_[0-9a-f]{8}$/);
    expect(result.dropped).toEqual([result.run, 'own_22222222']);
    /* Each one refused new connections, then had its own ended, then was dropped. */
    const steps = result.calls.flatMap(({ input }) => /^(alter database|select pg_terminate_backend|drop database)/.exec(input)?.[1] ?? []);
    expect(steps).toEqual([1, 2].flatMap(() => ['alter database', 'select pg_terminate_backend', 'drop database']));
    expect(result.stderr).toContain('left alone, since nothing says this run made them: notes');
    expect(existsSync(join(dir, 'node_modules'))).toBe(true);
  });

  it('goes on to the others when one cannot be checked or dropped, and lets go of the lock', () => {
    const after = '20\tRUN\n21\town_22222222\n22\tm0101_0a1b2c3d\n';
    const unchecked = start({ after, checkFails: 'own_22222222' });
    expect(unchecked.status).toBe(1);
    expect(unchecked.stderr).toContain('did not drop own_22222222: gone');
    expect(unchecked.dropped).toEqual([unchecked.run, 'm0101_0a1b2c3d']);
    const undropped = start({ after, dropFails: true });
    expect(undropped.status).toBe(1);
    expect(undropped.dropped).toEqual([undropped.run, 'own_22222222', 'm0101_0a1b2c3d']);
    /* Noted when its connection ended, which comes last. */
    for (const { calls } of [unchecked, undropped]) expect(calls.at(-1)!.input).toContain('pg_try_advisory_lock(7230, 1)');
  });

  it('drops only its own database once the lock is lost', () => {
    const result = start({ after: '20\tRUN\n21\town_22222222\n', lockLost: true });
    expect(result.status).toBe(1);
    expect(result.dropped).toEqual([result.run]);
    expect(result.stderr).toContain("did not drop own_22222222: the lock was lost, so it may be another run's");
  });

  it('says so when it cannot drop one', () => {
    const result = start({ after: '20\tRUN\n', dropFails: true });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`did not drop ${result.run}: no`);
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
