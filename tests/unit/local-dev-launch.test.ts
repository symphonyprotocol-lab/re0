import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '@/db/schema';
import { KEY_COLUMNS } from '../../scripts/dev/database.mjs';
import { dockerHere, fakes, PORTS, writeFakes, type FakeConfig } from '../fixtures/dev-fakes.mjs';

/* `npm run dev`, `db:migrate` and `db:studio`: everything that needs no database. */

const script = (name: string) => resolve('scripts/dev', name);
const load = (name: string) => import(/* @vite-ignore */ pathToFileURL(script(name)).href);

let dir = '';
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 're0 launch ')));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const stopped = async (run: () => unknown): Promise<{ message: string; exitCode: number }> => {
  try {
    await run();
  } catch (error) {
    return error as { message: string; exitCode: number };
  }
  throw new Error('it did not stop');
};

describe('npm scripts', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };

  it('start locally, and leave building, production migrations and drizzle-kit as they were', () => {
    expect(scripts).toMatchObject({
      dev: 'node scripts/dev/start.mjs',
      'db:migrate': 'node scripts/dev/db-migrate.mjs',
      build: 'next build',
      start: 'next start',
      'db:generate': 'drizzle-kit generate',
      'db:deploy': 'tsx scripts/database-cutover-cli.mts deploy',
    });
    expect(readFileSync('.gitignore', 'utf8')).toMatch(/^\/\.re0-dev\/$/m);
    /* One command: no other start script, and no option that changes what it reaches. */
    expect(Object.keys(scripts).filter((name) => name.startsWith('dev'))).toEqual(['dev']);
  });

  it('never reach the test launcher, which refuses any database that is not temporary', () => {
    expect(JSON.stringify(scripts)).not.toContain('dev-launcher');
    for (const file of readdirSync('scripts/dev')) expect(readFileSync(script(file), 'utf8')).not.toMatch(/import .*dev-launcher/);
    for (const name of ['re0', 'postgres', 're0_test', 'dev_x_00000000@db.invalid/re0', '']) {
      const result = spawnSync(process.execPath, ['tests/fixtures/dev-launcher.mjs', 'dev', name], { encoding: 'utf8' });
      expect([result.status, result.stderr.trim()]).toEqual([2, 'Not a temporary database.']);
    }
    /* Nor may it use the folders of the real commands, or one around or inside them. */
    for (const folder of ['', 'relative', join(dir, 'missing'), resolve('.'), '/']) {
      const result = spawnSync(process.execPath, ['tests/fixtures/dev-launcher.mjs', 'dev', 'dev_x_00000000', folder], { encoding: 'utf8' });
      expect([folder, result.status, result.stderr.trim()]).toEqual([folder, 2, 'Not a folder for the test.']);
    }
  });

  it('db:studio stops with a message', () => {
    const result = spawnSync(process.execPath, [script('db-studio.mjs')], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('npm run db:psql');
  });
});

describe('options', () => {
  it('accepts what keeps the address, and passes on only what is safe', async () => {
    const { parseArgs } = await load('launch.mjs');
    const none = { help: false, newKey: false, passed: [] };
    expect(parseArgs([], 3000)).toEqual(none);
    expect(parseArgs(['--new-local-key'], 3000)).toEqual({ ...none, newKey: true });
    expect(parseArgs(['-p', '3000', '--hostname=localhost', '--disable-source-maps'], 3000)).toEqual({ ...none, passed: ['--disable-source-maps'] });
    expect(parseArgs(['--help'], 3000)).toMatchObject({ help: true });
  });

  it.each([
    [['-H', '0.0.0.0']], [['-H', '127.0.0.1']], [['--hostname=::']], [['-H']], [['-H0.0.0.0']], [['-p', '3001']], [['--port=0']],
    [['--turbo']], [['--turbopack']], [['--experimental-https']], [['--experimental-upload-trace', 'https://trace.invalid']], [['--inspect=0.0.0.0']], [['--new-local-key=1']], [['--allow-unfinished-sources']], [['--online']], [['--online=1']], [['--offline']], [['..']],
  ])('refuses %j', async (argv) => {
    const { parseArgs } = await load('launch.mjs');
    expect(await stopped(() => parseArgs(argv, 3000))).toMatchObject({ exitCode: 2, message: expect.stringContaining('Not started') });
  });
});

describe('environment', () => {
  it('takes only terminal settings from the shell, and always the local database', async () => {
    const { appEnv, guardedEnv, LOCAL, shellEnv } = await load('environment.mjs');
    expect(shellEnv({ PATH: '/bin', HOME: '/h', NODE_OPTIONS: '--env-file=x', DATABASE_URL: 'x', HTTPS_PROXY: 'x', VERCEL_OIDC_TOKEN: 'x', NEXT_PUBLIC_X: 'x', PGHOST: 'x', DOCKER_HOST: 'x' })).toEqual({ PATH: '/bin', HOME: '/h' });
    expect(Object.isFrozen(LOCAL)).toBe(true);
    expect(LOCAL.storage).toEqual({ endpoint: 'http://127.0.0.1:9000', bucket: 're0-files', account: 'APP' });
    const env = guardedEnv({ ...appEnv(LOCAL, {}, {}), NODE_OPTIONS: '' });
    expect(env).toMatchObject({
      DB_DRIVER: 'pg',
      DATABASE_URL: 'postgres://postgres:pw@127.0.0.1:5432/re0',
      DATABASE_URL_UNPOOLED: 'postgres://postgres:pw@127.0.0.1:5432/re0',
      APP_BASE_URL: 'http://localhost:3000',
      NODE_OPTIONS: `--require "${script('guard.cjs')}"`,
    });
    for (const name of ['LLM', 'GENERATION', 'EMBEDDING', 'TRANSCRIPTION']) expect(env[`${name}_BASE_URL`]).toBe('http://127.0.0.1:9/v1');
    expect(env.DATABASE_WS_PROXY).toBeUndefined();
  });

  it('gives the app the local file store, with its account read from private files, as storage:env would', async () => {
    const { storageEnv } = await load('storage.mjs');
    const secrets = realpathSync(mkdtempSync(join(dir, 'storage ')));
    const target = { storage: { endpoint: 'http://127.0.0.1:9000', bucket: 're0-files', account: 'APP' }, storageSecrets: secrets };
    chmodSync(secrets, 0o700);
    writeFileSync(join(secrets, 'APP_ACCESS_KEY'), 'FAKE7d1cAccess0001', { mode: 0o600 });
    writeFileSync(join(secrets, 'APP_SECRET_KEY'), 'FAKE7d1cSecret0000000000000000000001', { mode: 0o600 });
    expect(storageEnv(target, 'Not started')).toEqual({
      STORAGE_DRIVER: 's3', S3_ENDPOINT: 'http://127.0.0.1:9000', S3_ALLOW_HTTP: 'true', S3_REGION: 'us-east-1', S3_BUCKET: 're0-files',
      S3_FORCE_PATH_STYLE: 'true', S3_ACCESS_KEY_ID: 'FAKE7d1cAccess0001', S3_SECRET_ACCESS_KEY: 'FAKE7d1cSecret0000000000000000000001',
    });
    /* The app's own check of these settings accepts them. */
    const { s3Settings } = await import('@/lib/infra/storage-settings');
    expect(s3Settings(storageEnv(target, 'Not started'))).toMatchObject({ endpoint: 'http://127.0.0.1:9000', bucket: 're0-files', forcePathStyle: true });

    const cases: [string, () => void, string][] = [
      ['an open file', () => chmodSync(join(secrets, 'APP_SECRET_KEY'), 0o644), 'chmod 600'],
      ['an open folder', () => chmodSync(secrets, 0o755), 'chmod 700'],
      ['a key that is not one', () => writeFileSync(join(secrets, 'APP_ACCESS_KEY'), 'FAKE 7d1c'), 'would accept'],
      ['a link', () => { rmSync(join(secrets, 'APP_ACCESS_KEY')); symlinkSync(join(secrets, 'APP_SECRET_KEY'), join(secrets, 'APP_ACCESS_KEY')); }, 'normal file'],
      ['a missing file', () => rmSync(join(secrets, 'APP_ACCESS_KEY')), 'npm run db:up'],
      ['a missing folder', () => rmSync(secrets, { recursive: true }), 'npm run db:up'],
    ];
    for (const [name, change, message] of cases) {
      change();
      const error = await stopped(() => storageEnv(target, 'Not started'));
      expect([name, error.message]).toEqual([name, expect.stringContaining(message)]);
      expect(error.message).not.toMatch(/FAKE7d1c|FAKE 7d1c/);
      if (name === 'an open file') chmodSync(join(secrets, 'APP_SECRET_KEY'), 0o600);
      if (name === 'an open folder') chmodSync(secrets, 0o700);
      if (name === 'a key that is not one') writeFileSync(join(secrets, 'APP_ACCESS_KEY'), 'FAKE7d1cAccess0001');
    }
  });

  it('stops when the guard is missing or its path could not be passed on', async () => {
    const { guardOption } = await load('environment.mjs');
    for (const path of ['/a"b/guard.cjs', '/a\\b/guard.cjs', '/a\nb/guard.cjs', 'guard.cjs']) expect((await stopped(() => guardOption(path))).message).toContain('could not be loaded');
    expect((await stopped(() => guardOption(join(dir, 'guard.cjs')))).message).toContain('is missing');
  });

  it('checks that the guard works with the installed Next, and stops when it does not', async () => {
    const { checkGuard, guardedEnv } = await load('environment.mjs');
    await checkGuard(guardedEnv());
    expect((await stopped(() => checkGuard({ ...guardedEnv(), NODE_OPTIONS: '' }))).message).toContain('did not pass');
    expect((await stopped(() => checkGuard({ ...guardedEnv(), NODE_OPTIONS: `--require "${join(dir, 'missing.cjs')}"` }))).message).toContain('did not pass');
    const broken = join(dir, 'broken.cjs');
    writeFileSync(broken, 'throw new Error("broken")');
    expect((await stopped(() => checkGuard({ ...guardedEnv(), NODE_OPTIONS: `--require "${broken}"` }))).message).toContain('did not pass');
  });
});

describe('the local key', () => {
  let home = '';
  let target: { home: string; checkout: string };
  let file = '';
  let earlier = '';
  let said: string[] = [];
  const say = (text: string) => said.push(text);
  const none = async () => 0;
  const KEYS = JSON.stringify({ AUTH_SECRET: 'a'.repeat(64), ADMIN_SECRET_KEY: 'b'.repeat(64), E2E_LOGIN_SECRET: 'c'.repeat(64) });

  beforeEach(() => {
    home = realpathSync(mkdtempSync(join(dir, 'key ')));
    target = { home: join(home, 'shared'), checkout: join(home, 'checkout') };
    file = join(target.home, 'secrets.json');
    earlier = join(target.checkout, 'secrets.json');
    said = [];
  });

  /** Every file below the test's folder: its name, mode and contents. */
  const files = () =>
    (readdirSync(home, { recursive: true }) as string[]).sort().map((name) => {
      const stat = statSync(join(home, name), { throwIfNoEntry: false });
      return [name, stat?.mode, stat?.isFile() ? readFileSync(join(home, name), 'utf8') : null];
    });
  const put = (at: string, text: string, mode = 0o600) => {
    mkdirSync(resolve(at, '..'), { recursive: true, mode: 0o700 });
    writeFileSync(at, text, { mode });
  };

  it('is shared by every checkout, outside them, and beside the backups', async () => {
    const { HOME, LOCAL, ROOT } = await load('environment.mjs');
    expect([LOCAL.home, LOCAL.backups]).toEqual([join(HOME, '.re0-dev'), join(HOME, '.re0-dev', 'backups')]);
    expect(LOCAL.home.startsWith(ROOT)).toBe(false);
    /* Whatever HOME says: another folder would mean another key. */
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `import { LOCAL } from ${JSON.stringify(pathToFileURL(script('environment.mjs')).href)}; console.log(LOCAL.home)`], { env: { ...process.env, HOME: '/made/up' }, encoding: 'utf8' });
    expect(result.stdout.trim()).toBe(LOCAL.home);
  });

  it('is made once, complete and private, when nothing is encrypted yet, and says so', async () => {
    const { loadSecrets } = await load('secrets.mjs');
    const made = await loadSecrets(target, { newKey: false, countSealed: none, say });
    expect(Object.keys(made)).toEqual(['AUTH_SECRET', 'ADMIN_SECRET_KEY', 'E2E_LOGIN_SECRET']);
    expect(new Set(Object.values(made)).size).toBe(3);
    expect([statSync(target.home).mode & 0o777, statSync(file).mode & 0o777, readdirSync(target.home)]).toEqual([0o700, 0o600, ['secrets.json']]);
    expect(said.join()).toContain('NOT in the database backups');
    for (const secret of Object.values(made)) expect(said.join()).not.toContain(secret);

    const before = files();
    said = [];
    const never = async () => {
      throw new Error('it looked');
    };
    expect(await loadSecrets(target, { newKey: false, countSealed: never, say })).toEqual(made);
    expect([files(), said]).toEqual([before, []]);
  });

  it.each([['there is encrypted data', async () => 3], ['the check fails', async () => Promise.reject(new Error('FAKE_7d1c'))]])('is not made when it is missing and %s, unless that is asked for', async (_name, countSealed) => {
    const { loadSecrets } = await load('secrets.mjs');
    const { message, exitCode } = await stopped(() => loadSecrets(target, { newKey: false, countSealed, say }));
    expect(exitCode).toBe(1);
    expect(message).toContain('npm run dev -- --new-local-key');
    expect(message).toContain('will not open');
    expect(message).toContain('loses the earlier value for good');
    expect(message).not.toContain('FAKE_7d1c');
    expect([files(), said]).toEqual([[], []]);

    await loadSecrets(target, { newKey: true, countSealed, say });
    expect(existsSync(file)).toBe(true);
    expect(said.join()).toContain('Made a new local key');
  });

  it('is never made after an answer from another database, with the option either', async () => {
    const { loadSecrets } = await load('secrets.mjs');
    const countSealed = async () => Promise.reject(Object.assign(new Error('another database'), { always: true }));
    for (const newKey of [false, true]) expect((await stopped(() => loadSecrets(target, { newKey, countSealed, say }))).message).toBe('another database');
    expect(files()).toEqual([]);
  });

  it.each([
    ['cut off', KEYS.slice(0, 90)], ['empty', ''], ['not JSON', 'FAKE_7d1c'], ['null', 'null'], ['one missing', '{"AUTH_SECRET":"FAKE_7d1c"}'], ['a short one', KEYS.replace('bb', '')],
  ])('that is damaged (%s) stops the start and is never replaced or shown', async (_name, text) => {
    const { loadSecrets } = await load('secrets.mjs');
    put(file, text);
    const before = files();
    const { message } = await stopped(() => loadSecrets(target, { newKey: false, countSealed: none, say }));
    expect(message).toContain('Restore it, and keep the damaged file');
    expect(message).not.toMatch(/FAKE_7d1c|aaaa|--new-local-key|new key/);
    expect(await stopped(() => loadSecrets(target, { newKey: true, countSealed: none, say }))).toMatchObject({ exitCode: 2, message: expect.stringContaining('already exists') });
    expect(files()).toEqual(before);
  });

  it('refuses the option when there is a key, and changes nothing', async () => {
    const { loadSecrets } = await load('secrets.mjs');
    put(file, KEYS);
    const before = files();
    expect(await stopped(() => loadSecrets(target, { newKey: true, countSealed: async () => 3, say }))).toMatchObject({ exitCode: 2, message: expect.stringContaining('already exists') });
    expect([files(), said]).toEqual([before, []]);
  });

  it('is not used when others could read or change it, or when it is a link', async () => {
    const { loadSecrets } = await load('secrets.mjs');
    const load1 = () => stopped(() => loadSecrets(target, { newKey: false, countSealed: none, say }));
    put(file, KEYS, 0o644);
    const before = files();
    expect((await load1()).message).toContain('chmod 600');
    expect(files()).toEqual(before);
    chmodSync(file, 0o600);
    chmodSync(target.home, 0o755);
    expect((await load1()).message).toContain('chmod 700');
    expect(statSync(target.home).mode & 0o777).toBe(0o755);

    for (const to of ['real.json', 'missing.json']) {
      const other = { home: join(home, `linked ${to}`), checkout: target.checkout };
      mkdirSync(other.home, { mode: 0o700 });
      writeFileSync(join(other.home, 'real.json'), KEYS, { mode: 0o600 });
      symlinkSync(to, join(other.home, 'secrets.json'));
      expect((await stopped(() => loadSecrets(other, { newKey: false, countSealed: none, say }))).message).toContain('normal file');
      expect(readdirSync(other.home)).toEqual(['real.json', 'secrets.json']);
    }
  });

  it.each([['usable', KEYS], ['damaged', 'FAKE_7d1c']])('of a checkout (%s) is never ignored, copied, changed or shown', async (_name, text) => {
    const { loadSecrets } = await load('secrets.mjs');
    put(earlier, text);
    const before = files();
    for (const newKey of [false, true]) {
      const { message } = await stopped(() => loadSecrets(target, { newKey, countSealed: none, say }));
      expect(message).toContain(earlier);
      expect(message).toContain(file);
      expect(message).toContain('Choose one');
      expect(message).not.toMatch(/FAKE_7d1c|aaaa|bbbb/);
      expect(files()).toEqual(before);
    }
    put(file, KEYS);
    const both = files();
    expect((await loadSecrets(target, { newKey: false, countSealed: none, say })).AUTH_SECRET).toBe('a'.repeat(64));
    expect(said.join()).toContain(`${earlier} is not used`);
    expect(files()).toEqual(both);
  });

  it('ignores what an interrupted start left, and keeps it', async () => {
    const { loadSecrets } = await load('secrets.mjs');
    put(`${file}.123.part`, KEYS.slice(0, 50));
    const made = await loadSecrets(target, { newKey: false, countSealed: none, say });
    expect(made.AUTH_SECRET).not.toBe('a'.repeat(64));
    expect(readFileSync(`${file}.123.part`, 'utf8')).toBe(KEYS.slice(0, 50));
  });

  it('is the same one for first starts at the same time', async () => {
    const program = `
      import { loadSecrets } from ${JSON.stringify(pathToFileURL(script('secrets.mjs')).href)};
      const at = Number(process.argv[1]);
      const secrets = await loadSecrets(${JSON.stringify(target)}, { newKey: false, countSealed: async () => { while (Date.now() < at); return 0; }, say: (text) => console.error(text) });
      console.log(JSON.stringify(secrets));`;
    const at = String(Date.now() + 1_500);
    const results = await Promise.all(Array.from({ length: 6 }, () => new Promise<{ out: string; said: string }>((done) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', program, at], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let text = '';
      child.stdout.on('data', (data) => (out += data));
      child.stderr.on('data', (data) => (text += data));
      child.on('close', () => done({ out, said: text }));
    })));
    expect(new Set(results.map((one) => one.out))).toEqual(new Set([`${JSON.stringify(JSON.parse(readFileSync(file, 'utf8')))}\n`]));
    expect(results.filter((one) => one.said.includes('Made a new local key'))).toHaveLength(1);
    expect(readdirSync(target.home)).toEqual(['secrets.json']);
  }, 20_000);
});

describe('the columns that use the local key', () => {
  const tables = Object.values(schema).filter((value) => is(value, PgTable)) as PgTable[];
  const columns = tables.flatMap((table) => Object.values(getTableColumns(table)).map((column) => `${getTableName(table)}.${column.name}`));
  const known = KEY_COLUMNS.map(([table, column]) => `${table}.${column}`);

  it('are in the schema, with every one whose name says it is encrypted', () => {
    expect(known.filter((column) => !columns.includes(column))).toEqual([]);
    expect(columns.filter((column) => /\.(.*(cipher|encrypted|sealed).*)$/.test(column) && !known.includes(column))).toEqual([]);
    expect(columns.length).toBeGreaterThan(100);
  });

  it('are all the code writes with it: new uses must be added here and to KEY_COLUMNS', () => {
    const uses = (['lib', 'app', 'components', 'scripts'] as const).flatMap((folder) =>
      (readdirSync(folder, { recursive: true }) as string[])
        .filter((name) => /\.(ts|tsx|mts|mjs)$/.test(name))
        .flatMap((name) => {
          const text = readFileSync(join(folder, name), 'utf8');
          return [...text.matchAll(/(?<!function )\b(sealCredential|encryptionSecret)\(|process\.env\.(ADMIN_SECRET_KEY|CREDENTIAL_ENCRYPTION_KEY)/g)].map((match) => `${folder}/${name} ${match[1] ?? match[2]}`);
        }));
    expect(uses.sort()).toEqual([
      'lib/infra/crypto/credentials.ts encryptionSecret', // the key sealCredential uses
      'lib/services/admin-administrators.ts sealCredential', // administrator.totp_secret_cipher
      'lib/services/admin-recovery.ts sealCredential', // administrator.totp_secret_cipher
      'lib/services/admin-redeem.ts sealCredential', // redeem_code.code_sealed
      'lib/services/admin.ts sealCredential', // administrator.totp_secret_cipher
      'lib/services/connections.ts sealCredential', // github_connection.encrypted_token
      'lib/services/firecrawl-keys.ts sealCredential', // firecrawl_key.api_key_cipher
      'lib/services/models.ts sealCredential', // model_config.api_key_cipher
      'lib/services/models.ts sealCredential', // model_config.api_key_cipher
      'lib/services/redeem.ts encryptionSecret', // redeem_redemption.ip_hash
    ]);
  });
});

describe('a start, with stand-ins for everything outside it', () => {
  let home = '';
  beforeEach(() => {
    home = realpathSync(mkdtempSync(join(dir, 'start ')));
    for (const method of ['log', 'warn'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const m = (n: number, when = n * 10) => ({ tag: `000${n}`, hash: `h${n}`, when });
  const row = (n: number, createdAt = n * 10) => ({ hash: `h${n}`, createdAt });
  const READY: FakeConfig = { local: [m(1), m(2)], applied: [row(1), row(2)] };
  const started = () => existsSync(join(home, 'started.json'));
  const keyMade = () => existsSync(join(home, 'home'));
  const warned = () => vi.mocked(console.warn).mock.calls.flat().join('\n');

  /**
   * `online`: as `npm run dev` itself (start.mjs) starts it; tests and the test launcher do not.
   * The stand-in docker answers in this process (about eight programs fewer a start), except
   * with `dockerProgram`, which runs it as a program as the commands run docker.
   */
  async function start(config: Partial<FakeConfig> = {}, argv: string[] = [], online = false, dockerProgram = false): Promise<{ code: number; message: string }> {
    writeFakes(home, { ...READY, ...config });
    const { launch } = await load('launch.mjs');
    const { target, tools } = fakes(home);
    try {
      return { code: await launch(target, argv, dockerProgram ? tools : { ...tools, runDocker: dockerHere(home) }, { online }), message: '' };
    } catch (error) {
      const { message, exitCode } = error as { message: string; exitCode?: number };
      if (exitCode === undefined) throw error;
      return { code: exitCode, message };
    }
  }

  it('starts Next on localhost and the sign-in page with the checked database', async () => {
    expect(await start({}, ['--disable-source-maps'], false, true)).toEqual({ code: 0, message: '' });
    const [next, login] = JSON.parse(readFileSync(join(home, 'started.json'), 'utf8')) as { args: string[]; env: Record<string, string> }[];
    expect(next!.args.slice(1)).toEqual(['dev', '-H', 'localhost', '-p', '1', '--disable-source-maps']);
    expect(next!.env).toMatchObject({
      DB_DRIVER: 'pg', DATABASE_URL: 'postgres://made-up:made-up@127.0.0.1:1/made_up', APP_BASE_URL: 'http://localhost:1', RE0_DEV_FONTS: '1',
      STORAGE_DRIVER: 's3', S3_BUCKET: 'made-up-files', S3_ENDPOINT: 'http://127.0.0.1:9000', S3_ACCESS_KEY_ID: 'madeUpAccessKey0001',
    });
    expect(next!.env.DATABASE_WS_PROXY).toBeUndefined();
    expect(JSON.stringify(next!.args)).not.toContain('madeUp');
    expect(Object.keys(login!.env).filter((name) => /^(ADMIN_SECRET_KEY|AUTH_SECRET|S3_|STORAGE_|DATABASE_|DB_)/.test(name))).toEqual([]);
    expect(login!.env.RE0_DEV_FONTS).toBeUndefined();
    const calls = readFileSync(join(home, 'calls.log'), 'utf8').trim().split('\n').map((call) => (call.startsWith('docker ') ? (call.includes('pg_postmaster_start_time') ? 'identity' : null) : call)).filter((call) => call !== null);
    expect(calls).toEqual(['port', 'port', 'query state', 'identity', 'query unfinished', 'query sealed', 'query state', 'identity', 'start']);
    expect(readFileSync(join(home, 'calls.log'), 'utf8')).not.toMatch(/pg_dump|pg_restore|"(start|run|create|stop|rm|compose)"|^kit /m);
    expect(existsSync(join(home, 'backups'))).toBe(false);
  });

  it.each([
    ['the site port is in use', { busyAt: 1 }, 'port 1 (the site) is in use'],
    ['the sign-in port is in use', { busyAt: 2 }, 'port 2 (the sign-in page) is in use'],
    ['a migration is missing', { applied: [row(1)] }, 'npm run db:migrate'],
    ['one is missing and would be skipped', { local: [m(1), m(2), m(3)], applied: [row(1), row(3)] }, 'does not fit this checkout'],
    ['one is missing and another would run again', { local: [m(2, 50), m(3, 60)], applied: [row(2)] }, 'does not fit this checkout'],
    ['Docker is not on this computer', { dockerHost: 'tcp://docker.invalid:2376' }, 'not on this computer'],
    ['a container is missing', { containers: { ...PORTS, 're0-dev-pg': null } }, 're0-dev-pg container is not running'],
    ['a container is open to the network', { containers: { ...PORTS, 're0-dev-storage': { running: true, ports: { '9000/tcp': [{ HostIp: '0.0.0.0', HostPort: '9000' }] } } } }, 'must publish only 127.0.0.1:9000'],
    ['the file store is not running', { containers: { ...PORTS, 're0-dev-storage': null } }, 're0-dev-storage container is not running'],
    ['127.0.0.1:5432 is another database', { containerIdentity: { 1: 'another' } }, 'the database on 127.0.0.1:5432 is not the one in the re0-dev-pg container'],
    ['the server changes during the checks', { containerIdentity: { 2: 'another' } }, 'is not the one in the re0-dev-pg container'],
    ['the store\'s key files are missing', { storageFiles: 'missing' as const }, 'npm run db:up'],
    ['a store key file is open to others', { storageFiles: 'open' as const }, 'chmod 600'],
    ['a store key is not one', { storageFiles: 'bad' as const }, 'would accept'],
    ['the count of sources comes from another database', { counts: { unfinished: 'other' as const } }, 'another database answered'],
    ['the count of encrypted values comes from another database', { counts: { sealed: 'other' as const } }, 'another database answered'],
  ])('stops when %s, with the options too', async (_name, config, message) => {
    for (const argv of [[], ['--new-local-key']]) {
      rmSync(home, { recursive: true });
      mkdirSync(home);
      expect(await start(config, argv)).toMatchObject({ code: 1, message: expect.stringContaining(message) });
      expect(started()).toBe(false);
    }
  });

  const ONLINE_KEYS = {
    GOOGLE_OAUTH_CLIENT_ID: 'made-up-google-id', GOOGLE_OAUTH_CLIENT_SECRET: 'made-up-google-secret',
    AI_GATEWAY_API_KEY: 'made-up-gateway-key', PADDLE_ENVIRONMENT: 'sandbox', PADDLE_API_KEY: 'pdl_sdbx_apikey_madeup',
    PADDLE_CLIENT_TOKEN: 'test_madeup', PADDLE_WEBHOOK_SECRET: 'made-up-webhook-secret',
  };

  it('online, gives Next the keys from .env.local and opens the guard, after the same checks', async () => {
    expect(await start({ envLocal: ONLINE_KEYS }, [], true)).toEqual({ code: 0, message: '' });
    const [next, login] = JSON.parse(readFileSync(join(home, 'started.json'), 'utf8')) as { env: Record<string, string> }[];
    expect(next!.env).toMatchObject({
      ...ONLINE_KEYS, RE0_DEV_ONLINE: '1', RE0_DEV_FONTS: '1', APP_BASE_URL: 'http://localhost:1',
      DB_DRIVER: 'pg', DATABASE_URL: 'postgres://made-up:made-up@127.0.0.1:1/made_up', STORAGE_DRIVER: 's3', S3_BUCKET: 'made-up-files',
    });
    /* Models go to AI Gateway with the real key, not to the closed address. */
    for (const name of ['LLM_BASE_URL', 'GENERATION_BASE_URL', 'EMBEDDING_BASE_URL', 'TRANSCRIPTION_BASE_URL', 'LLM_API_KEY']) expect(next!.env[name]).toBeUndefined();
    expect(login!.env.RE0_DEV_ONLINE).toBeUndefined();
    expect(JSON.stringify(login!.env)).not.toContain('made-up-');
    const calls = readFileSync(join(home, 'calls.log'), 'utf8').trim().split('\n').filter((call) => !call.startsWith('docker '));
    expect(calls).toEqual(['env.local', 'port', 'port', 'query state', 'query unfinished', 'query sealed', 'query state', 'start']);
    const printed = vi.mocked(console.log).mock.calls.flat().join('\n');
    for (const value of Object.values(ONLINE_KEYS).filter((value) => value !== 'sandbox')) expect(printed).not.toContain(value);
    expect(printed).toMatch(/on +Google sign-in[\s\S]*off +GitHub sign-in[\s\S]*on +Models[\s\S]*on +Payments \(Paddle sandbox\)/);
  });

  it.each([
    ['no .env.local', {}],
    ['no gateway key', { ...ONLINE_KEYS, AI_GATEWAY_API_KEY: '' }],
  ])('online, starts with %s, models closed, and says what is off', async (_name, envLocal) => {
    expect(await start({ envLocal }, [], true)).toEqual({ code: 0, message: '' });
    const [next] = JSON.parse(readFileSync(join(home, 'started.json'), 'utf8')) as { env: Record<string, string> }[];
    expect(next!.env).toMatchObject({ RE0_DEV_ONLINE: '1', LLM_BASE_URL: 'http://127.0.0.1:9/v1', AI_GATEWAY_API_KEY: 'local-only', LLM_API_KEY: 'local-only' });
    expect(vi.mocked(console.log).mock.calls.flat().join('\n')).toMatch(/off +Models \(AI Gateway; calls are paid\)/);
  });

  it('online, never lets .env.local choose the database, file store, site or local key', async () => {
    const { onlineEnv } = await load('online.mjs');
    /* What the launcher would merge: anything but the listed names is not even read (online.test.ts). */
    const { env } = onlineEnv({ ...ONLINE_KEYS, APP_BASE_URL: 'http://localhost:1' }, { port: 1 });
    expect(env.APP_BASE_URL).toBeUndefined();
    const { appEnv } = await load('environment.mjs');
    const merged = appEnv({ url: 'postgres://fixed', port: 1 }, { AUTH_SECRET: 'local' }, { S3_BUCKET: 'fixed' }, { ...env, DATABASE_URL: 'elsewhere', S3_BUCKET: 'elsewhere', AUTH_SECRET: 'elsewhere', APP_BASE_URL: 'elsewhere' });
    expect(merged).toMatchObject({ DATABASE_URL: 'postgres://fixed', S3_BUCKET: 'fixed', AUTH_SECRET: 'local', APP_BASE_URL: 'http://localhost:1' });
  });

  it.each([
    ['a value has a $', { ...ONLINE_KEYS, GOOGLE_OAUTH_CLIENT_SECRET: 'made-up$OTHER' }, 'has a "$"'],
    ['Paddle is not the sandbox', { ...ONLINE_KEYS, PADDLE_ENVIRONMENT: 'production' }, 'must be "sandbox"'],
    ['the Paddle key is live', { ...ONLINE_KEYS, PADDLE_API_KEY: 'pdl_live_apikey_madeup' }, 'not a sandbox key'],
    ['the site address is another', { ...ONLINE_KEYS, APP_BASE_URL: 'https://made-up.invalid' }, 'APP_BASE_URL in .env.local is not http://localhost:1'],
  ])('online, stops before anything else when %s, and never prints a value', async (_name, envLocal, message) => {
    const result = await start({ envLocal }, [], true);
    expect(result).toMatchObject({ code: 1, message: expect.stringContaining(message) });
    expect(result.message).not.toMatch(/made-up|madeup/);
    expect(readFileSync(join(home, 'calls.log'), 'utf8').trim()).toBe('env.local');
    expect([started(), keyMade()]).toEqual([false, false]);
  });

  it('reads .env.local only when npm run dev itself starts it; tests and the test launcher stay closed', async () => {
    expect((await start({ envLocal: ONLINE_KEYS })).code).toBe(0);
    expect(readFileSync(join(home, 'calls.log'), 'utf8')).not.toContain('env.local');
    const [next] = JSON.parse(readFileSync(join(home, 'started.json'), 'utf8')) as { env: Record<string, string> }[];
    expect(next!.env.RE0_DEV_ONLINE).toBeUndefined();
    expect(next!.env.AI_GATEWAY_API_KEY).toBe('local-only');
  });

  it('starts with a note when the database is ahead or one was edited', async () => {
    expect((await start({ applied: [row(1), row(2), row(3)] })).code).toBe(0);
    expect(warned()).toContain('1 migration(s) that this checkout does not have');
    rmSync(join(home, 'calls.log'));
    expect((await start({ applied: [row(1), { hash: 'old', createdAt: 20 }] })).code).toBe(0);
    expect(warned()).toContain('another text or time: 0002');
  });

  it.each([['there are some', 2], ['the check fails', 'fail']] as const)('stops for unfinished sources when %s and models are off, and asks for the key, not an option', async (_name, unfinished) => {
    for (const [argv, online, envLocal] of [[[], false, ONLINE_KEYS], [['--new-local-key'], false, {}], [[], true, { ...ONLINE_KEYS, AI_GATEWAY_API_KEY: '' }], [[], true, { ...ONLINE_KEYS, AI_GATEWAY_API_KEY: '  ' }]] as const) {
      const result = await start({ counts: { unfinished }, envLocal }, [...argv], online);
      expect(result).toMatchObject({ code: 1, message: expect.stringContaining('Put AI_GATEWAY_API_KEY in .env.local') });
      expect(result.message).toContain('deletes their saved progress');
      expect(result.message).not.toContain('--allow');
      expect([started(), keyMade()]).toEqual([false, false]);
    }
  });

  it.each([['there are some', 2], ['the check fails', 'fail']] as const)('starts with models on although %s unfinished sources, and notes Firecrawl only when it is missing', async (_name, unfinished) => {
    expect(await start({ counts: { unfinished }, envLocal: ONLINE_KEYS }, [], true)).toEqual({ code: 0, message: '' });
    expect(started()).toBe(true);
    expect(warned()).toMatch(/scanned PDF.*FIRECRAWL_API_KEY/s);
    rmSync(home, { recursive: true });
    mkdirSync(home);
    vi.mocked(console.warn).mockClear();
    expect(await start({ counts: { unfinished }, envLocal: { ...ONLINE_KEYS, FIRECRAWL_API_KEY: 'made-up-firecrawl' } }, [], true)).toEqual({ code: 0, message: '' });
    expect(warned()).not.toContain('scanned PDF');
  });

  it.each([['there is some', 1], ['the check fails', 'fail']] as const)('makes no key when %s encrypted data', async (_name, sealed) => {
    const result = await start({ counts: { sealed } });
    expect(result).toMatchObject({ code: 1, message: expect.stringContaining('--new-local-key') });
    expect([started(), keyMade()]).toEqual([false, false]);
  });

  it('makes a key when there is encrypted data and that is asked for, only once', async () => {
    expect((await start({ counts: { sealed: 1 } }, ['--new-local-key'])).code).toBe(0);
    expect([started(), keyMade()]).toEqual([true, true]);
    const made = readFileSync(join(home, 'home', 'secrets.json'), 'utf8');
    expect((await start({ counts: { sealed: 1 } }, ['--new-local-key'])).code).toBe(2);
    expect((await start({ counts: { sealed: 1 } })).code).toBe(0);
    expect(readFileSync(join(home, 'home', 'secrets.json'), 'utf8')).toBe(made);
  });

  it('refuses a port an earlier site still uses, and leaves that site running', async () => {
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, '::1', done));
    const { port } = server.address() as AddressInfo;
    writeFakes(home, READY);
    const { launch } = await load('launch.mjs');
    const { portBusy } = await load('ports.mjs');
    const { target, tools } = fakes(home);
    expect((await stopped(() => launch({ ...target, port }, [], { ...tools, portBusy }))).message).toContain(`port ${port} (the site) is in use`);
    expect([server.listening, started()]).toEqual([true, false]);
    await new Promise((done) => server.close(done));
  });
});

describe('ports and the database', () => {
  it.each(['127.0.0.1', '0.0.0.0', '::1'])('sees a port in use on %s, and leaves its server running', async (host) => {
    const { portBusy } = await load('ports.mjs');
    const server = createServer();
    await new Promise<void>((done, failed) => server.on('error', failed).listen(0, host, done));
    const { port } = server.address() as AddressInfo;
    expect(await portBusy(port)).toBe(true);
    expect(server.listening).toBe(true);
    await new Promise((done) => server.close(done));
    expect(await portBusy(port)).toBe(false);
  });

  it('stops with the command to run when the database does not answer', async () => {
    const { guardedEnv, LOCAL, queryDatabase } = await load('environment.mjs');
    /* A made-up address, to a listener here that closes every connection: nothing else is asked. */
    let connections = 0;
    const server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    try {
      for (const what of ['state', 'sealed', 'unfinished']) {
        const before = connections;
        const { message } = await stopped(() => queryDatabase({ ...LOCAL, database: 'none', url: `postgres://none:FAKE_7d1c@127.0.0.1:${port}/none` }, guardedEnv(), what, 'Not started'));
        expect(message).toMatch(/^Not started: the local database on 127\.0\.0\.1:5432 did not answer/);
        expect(message).toContain('npm run db:up');
        expect(message).not.toContain('FAKE_7d1c');
        expect(connections).toBeGreaterThan(before);
      }
    } finally {
      await new Promise((done) => server.close(done));
    }
  });
});

/**
 * Waits while `pid` is ending (ps: E) or has ended but its new parent has not
 * collected it yet (Z): `kill(pid, 0)` still answers then. Fails at once if it
 * is running.
 */
async function reaped(pid: number) {
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
    if (state !== '') expect(state, `process ${pid} is still running`).toMatch(/^Z|E/);
    await new Promise((next) => setTimeout(next, 25));
  }
}

describe('when a part ends by itself', () => {
  const run = async (first: string) => {
    const file = join(dir, `part-${randomBytes(3).toString('hex')}.mjs`);
    writeFileSync(file, `
      import { runTogether } from ${JSON.stringify(pathToFileURL(script('processes.mjs')).href)};
      process.exitCode = await runTogether([
        { name: 'First', args: ['-e', ${JSON.stringify(first)}], env: {} },
        { name: 'Second', args: ['-e', 'process.on("SIGTERM", () => {}); console.log("pid " + process.pid); setInterval(() => {}, 1000)'], env: {} },
      ]);
    `);
    const result = await new Promise<{ code: number | null; text: string }>((done) => {
      let text = '';
      const child = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', (data) => (text += data));
      child.stderr.on('data', (data) => (text += data));
      child.on('close', (code) => done({ code, text }));
    });
    return { ...result, second: Number(/pid (\d+)/.exec(result.text)?.[1]) };
  };

  it.each([['setTimeout(() => process.exit(7), 500)', 7], ['setTimeout(() => {}, 500)', 1]])('stops the rest, also one that ignores the signal, and fails (%s)', async (first, code) => {
    const result = await run(first);
    expect(result.code).toBe(code);
    expect(result.text).toContain('First stopped by itself');
    await reaped(result.second);
    expect(() => process.kill(result.second, 0)).toThrow();
  }, 20_000);
});

describe('stopping', () => {
  it.each([['SIGINT', 0], ['SIGQUIT', 131], ['SIGTERM', 143], ['SIGHUP', 129]] as const)('%s, sent twice, stops every process and exits with %i', async (signal, code) => {
    const file = join(dir, `stop-${signal}.mjs`);
    /* The first one starts a process of its own, as Next does. */
    const parent = 'const c = require("node:child_process").spawn(process.execPath, ["-e", "console.log(`pid ${process.pid}`); setInterval(() => {}, 1000)"], { stdio: "inherit" }); console.log(`pid ${process.pid}`); setInterval(() => {}, 1000)';
    writeFileSync(file, `
      import { runTogether } from ${JSON.stringify(pathToFileURL(script('processes.mjs')).href)};
      process.exitCode = await runTogether([
        { name: 'First', args: ['-e', ${JSON.stringify(parent)}], env: {} },
        { name: 'Second', args: ['-e', 'console.log("pid " + process.pid); setInterval(() => {}, 1000)'], env: {} },
      ]);
    `);
    const child = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'inherit'] });
    let text = '';
    const pids = await new Promise<number[]>((done) => {
      child.stdout.on('data', (data) => {
        text += data;
        const found = [...text.matchAll(/pid (\d+)\n/g)].map((match) => Number(match[1]));
        if (found.length === 3) done(found);
      });
    });
    const ended = new Promise((done) => child.on('exit', done));
    child.kill(signal);
    child.kill(signal);
    expect(await ended).toBe(code);
    for (const pid of pids) {
      await reaped(pid);
      expect(() => process.kill(pid, 0)).toThrow();
    }
  }, 20_000);
});
