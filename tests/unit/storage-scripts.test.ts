import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/*
 * The real scripts with made-up credentials, in sh and, where there is one,
 * dash, which is closer to the image's shell. Every value holds MARK, so any
 * output that repeats one is caught.
 */
const MARK = 'zq9fake';
const SHELLS = ['/bin/sh', '/bin/dash'].filter((shell) => existsSync(shell));
const value = (name: string, length = 40) => `${MARK}-${name}-`.padEnd(length, '0');
const ACCOUNTS = ['ROOT', 'APP', 'COPY', 'BACKUP'];

let root: string;
let secrets: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 're0-storage-'));
  secrets = join(root, 'secrets');
  mkdirSync(secrets);
  for (const account of ACCOUNTS) {
    write(`${account}_ACCESS_KEY`, value(account, 20));
    write(`${account}_SECRET_KEY`, value(`${account}-secret`));
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(name: string, content: string | Buffer) {
  writeFileSync(join(secrets, name), content);
}

function run(shell: string, script: string, args: string[], env: Record<string, string> = {}) {
  const all = { PATH: `${root}:${process.env.PATH}`, STORAGE_SECRETS_PATH: secrets, ...env };
  const result = spawnSync(shell, [join('deploy/storage', script), ...args], { env: all as unknown as NodeJS.ProcessEnv, encoding: 'utf8' });
  return { status: result.status, output: result.stdout + result.stderr };
}

const BAD: [string, string, string | Buffer, RegExp][] = [
  ['an empty access key', 'ROOT_ACCESS_KEY', '', /ROOT_ACCESS_KEY is empty/],
  ['an empty secret key', 'ROOT_SECRET_KEY', '', /ROOT_SECRET_KEY is empty/],
  ['only a newline', 'ROOT_SECRET_KEY', '\n', /only letters, digits/],
  ['the default, padded', 'ROOT_ACCESS_KEY', 'rustfsadmin-0000000', /is a default/],
  ['the default in capitals', 'ROOT_SECRET_KEY', 'RustFSAdmin'.repeat(4), /is a default/],
  ['another default', 'ROOT_SECRET_KEY', 'minioadmin'.repeat(4), /is a default/],
  ['the default itself', 'ROOT_ACCESS_KEY', 'rustfsadmin', /needs at least 16/],
  ['the default itself, twice', 'ROOT_SECRET_KEY', 'rustfsadmin', /needs at least 32/],
  ['a short secret key', 'ROOT_SECRET_KEY', MARK, /needs at least 32/],
  ['too long a key', 'ROOT_SECRET_KEY', value('x', 129), /at most 128/],
  ['a newline at the end', 'ROOT_SECRET_KEY', `${value('x')}\n`, /no line break/],
  ['a Windows line ending', 'ROOT_SECRET_KEY', `${value('x')}\r\n`, /no line break/],
  ['a space at the end', 'ROOT_SECRET_KEY', `${value('x')} `, /only letters, digits/],
  ['a NUL', 'ROOT_SECRET_KEY', `${value('x')}\0`, /only letters, digits/],
  ['shell characters', 'ROOT_SECRET_KEY', `${value('x')}$(id)`, /only letters, digits/],
  ['letters outside ASCII', 'ROOT_SECRET_KEY', `${value('x')}é`, /only letters, digits/],
];

describe.each(SHELLS)('storage start script in %s', (shell) => {
  it('starts with its own settings and nothing else, and no credential among them', () => {
    const outside = { MINIO_ROOT_USER: 'minioadmin', MINIO_ROOT_PASSWORD: 'minioadmin', RUSTFS_ROOT_USER: 'x', RUSTFS_ACCESS_KEY: 'rustfsadmin', RUSTFS_CONSOLE_ENABLE: 'true', RUSTFS_OBS_ENDPOINT: 'http://example.com', OTHER: 'x' };
    const { status, output } = run(shell, 'start.sh', ['env'], outside);
    expect(status).toBe(0);
    expect(output).not.toContain(MARK);
    const given = Object.fromEntries(output.trim().split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
    expect(given).toMatchObject({
      RUSTFS_ACCESS_KEY_FILE: join(secrets, 'ROOT_ACCESS_KEY'),
      RUSTFS_SECRET_KEY_FILE: join(secrets, 'ROOT_SECRET_KEY'),
      RUSTFS_VOLUMES: '/data',
      RUSTFS_CONSOLE_ENABLE: 'false',
      RUSTFS_CHECK_UPDATE: 'false',
      RUSTFS_OBS_LOG_DIRECTORY: '',
    });
    for (const name of ['FTP', 'FTPS', 'SFTP', 'WEBDAV', 'KMS', 'AUDIT', 'NOTIFY']) expect(given[`RUSTFS_${name}_ENABLE`]).toBe('false');
    for (const name of [...Object.keys(outside), 'STORAGE_SECRETS_PATH'].filter((each) => each !== 'RUSTFS_CONSOLE_ENABLE')) expect(given).not.toHaveProperty(name);
  });

  it.each(BAD)('refuses %s before starting anything', (_, name, content, reason) => {
    write(name, content);
    const { status, output } = run(shell, 'start.sh', ['touch', join(root, 'started')]);
    expect(output).toMatch(reason);
    expect(output).not.toContain(MARK);
    expect(status).toBe(78);
    expect(existsSync(join(root, 'started'))).toBe(false);
  });

  it('refuses a missing or linked file, the same value for both, and nothing to run', () => {
    expect(run(shell, 'start.sh', []).output).toMatch(/nothing to run/);
    write('ROOT_ACCESS_KEY', value('same'));
    write('ROOT_SECRET_KEY', value('same'));
    expect(run(shell, 'start.sh', ['env'])).toEqual({ status: 78, output: 're0 storage did not start: ROOT_ACCESS_KEY and ROOT_SECRET_KEY are the same\n' });
    rmSync(join(secrets, 'ROOT_SECRET_KEY'));
    expect(run(shell, 'start.sh', ['env'])).toMatchObject({ status: 78, output: expect.stringMatching(/ROOT_SECRET_KEY is missing/) });
    symlinkSync(join(secrets, 'APP_SECRET_KEY'), join(secrets, 'ROOT_SECRET_KEY'));
    expect(run(shell, 'start.sh', ['env'])).toMatchObject({ status: 78, output: expect.stringMatching(/not a regular file/) });
  });
});

describe.each(SHELLS)('storage setup script in %s', (shell) => {
  const ADDRESS = `http://${value('ROOT', 20)}:${value('ROOT-secret')}@storage:9000`;

  /* Stands in for rc: notes each call, and answers a lookup with INFO_STATUS. */
  beforeEach(() => {
    writeFileSync(join(root, 'rc'), `#!/bin/sh
printf '%s\\n' "$*" >>"${root}/calls"
[ "$RC_HOST_re0" = '${ADDRESS}' ] || exit 9
[ -d "$RC_CONFIG_DIR" ] || exit 9
case "$*" in
  'admin user info '*) exit "$INFO_STATUS" ;;
  "$FAIL_ON"*) [ -z "$FAIL_ON" ] || exit 1 ;;
esac
exit 0
`);
    chmodSync(join(root, 'rc'), 0o755);
  });
  const calls = () => readFileSync(join(root, 'calls'), 'utf8').trim().split('\n');

  it('gives a new account its secret from the file, and only then its policy', () => {
    const { status, output } = run(shell, 'setup.sh', [], { INFO_STATUS: '5' });
    expect(output).toBe('re0 storage: the bucket and its three accounts are ready\n');
    expect(status).toBe(0);
    const [make, close, ...rest] = calls();
    expect([make, close]).toEqual(['bucket create re0/re0-files --ignore-existing', expect.stringMatching(/^bucket public-access-block set re0\/re0-files \S+\/public-access-block\.json$/)]);
    expect(rest).toHaveLength(15);
    const throwaways = new Set<string>();
    for (const [index, account] of ['APP', 'COPY', 'BACKUP'].entries()) {
      const [info, add, passwd, create, attach] = rest.slice(index * 5, index * 5 + 5);
      const key = value(account, 20);
      const policy = `re0-${account.toLowerCase()}`;
      expect(info).toBe(`admin user info re0 ${key}`);
      expect(add).toMatch(new RegExp(`^admin user add re0 ${key} [0-9a-f]{64}$`));
      throwaways.add(add!.split(' ').at(-1)!);
      expect(passwd).toBe(`admin user passwd re0 ${key} --password-file ${join(secrets, `${account}_SECRET_KEY`)}`);
      expect(create).toMatch(new RegExp(`^admin policy create re0 ${policy} \\S+/policies/${policy}\\.json$`));
      expect(attach).toBe(`admin policy attach re0 ${policy} --user ${key}`);
    }
    expect(throwaways.size).toBe(3);
    /* No real secret on any command line. */
    for (const account of ACCOUNTS) expect(calls().join('\n')).not.toContain(value(`${account}-secret`));
  });

  it('can run again: an account that exists is not made again', () => {
    expect(run(shell, 'setup.sh', [], { INFO_STATUS: '0' }).status).toBe(0);
    expect(calls().filter((call) => call.startsWith('admin user add'))).toEqual([]);
    expect(calls().filter((call) => call.startsWith('admin user passwd'))).toHaveLength(3);
  });

  it('stops when an account cannot be looked up, or a step fails', () => {
    const lookup = run(shell, 'setup.sh', [], { INFO_STATUS: '3' });
    expect(lookup).toMatchObject({ status: 78, output: expect.stringMatching(/APP account could not be looked up/) });
    /* By the command alone: the calls also carry paths, and a checkout's own folder may hold any word. */
    expect(calls().filter((call) => /^admin (user (add|passwd)|policy) /.test(call))).toEqual([]);
    rmSync(join(root, 'calls'));
    expect(run(shell, 'setup.sh', [], { INFO_STATUS: '5', FAIL_ON: 'admin user passwd' }).status).toBe(1);
    expect(calls().filter((call) => call.startsWith('admin policy '))).toEqual([]);
  });

  it('checks every credential before it changes anything, and lets no two accounts share one', () => {
    for (const [name, content] of [['BACKUP_SECRET_KEY', 'rustfsadmin'.repeat(4)], ['COPY_ACCESS_KEY', value('APP', 20)], ['BACKUP_SECRET_KEY', value('ROOT-secret')]] as const) {
      const kept = readFileSync(join(secrets, name));
      write(name, content);
      const { status, output } = run(shell, 'setup.sh', [], { INFO_STATUS: '5' });
      expect([name, status]).toEqual([name, 78]);
      expect(output).not.toContain(MARK);
      expect(existsSync(join(root, 'calls'))).toBe(false);
      write(name, kept);
    }
  });
});
