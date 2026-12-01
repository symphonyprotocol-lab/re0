import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compareMigrations } from '../../scripts/dev/database.mjs';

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

  it('start locally, and leave building and production migrations as they were', () => {
    expect(scripts).toMatchObject({
      dev: 'node scripts/dev/start.mjs',
      'db:migrate': 'node scripts/dev/db-migrate.mjs',
      build: 'next build',
      start: 'next start',
      'db:generate': 'drizzle-kit generate',
      'db:deploy': 'tsx scripts/database-cutover-cli.mts deploy',
    });
    expect(readFileSync('drizzle.config.ts', 'utf8')).not.toMatch(/loadEnvConfig|@next\/env|dotenv/);
    expect(readFileSync('.gitignore', 'utf8')).toMatch(/^\/\.re0-dev\/$/m);
  });

  it('never reach the test launcher, which refuses any database that is not temporary', () => {
    expect(JSON.stringify(scripts)).not.toContain('dev-launcher');
    for (const file of readdirSync('scripts/dev')) expect(readFileSync(script(file), 'utf8')).not.toMatch(/import .*dev-launcher/);
    for (const name of ['re0', 'postgres', 're0_test', 'dev_x_00000000@db.invalid/re0', '']) {
      const result = spawnSync(process.execPath, ['tests/fixtures/dev-launcher.mjs', 'dev', name], { encoding: 'utf8' });
      expect([result.status, result.stderr.trim()]).toEqual([2, 'Not a temporary database.']);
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
    expect(parseArgs([], 3000)).toEqual({ help: false, passed: [] });
    expect(parseArgs(['-p', '3000', '--hostname=localhost', '--disable-source-maps'], 3000)).toEqual({ help: false, passed: ['--disable-source-maps'] });
    expect(parseArgs(['--help'], 3000)).toMatchObject({ help: true });
  });

  it.each([
    [['-H', '0.0.0.0']], [['-H', '127.0.0.1']], [['--hostname=::']], [['-H']], [['-H0.0.0.0']], [['-p', '3001']], [['--port=0']],
    [['--turbo']], [['--turbopack']], [['--experimental-https']], [['--experimental-upload-trace', 'https://trace.invalid']], [['--inspect=0.0.0.0']], [['..']],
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
    const env = guardedEnv({ ...appEnv(LOCAL, {}), NODE_OPTIONS: '' });
    expect(env).toMatchObject({
      DATABASE_URL: 'postgres://postgres:pw@127.0.0.1:5432/re0',
      DATABASE_URL_UNPOOLED: 'postgres://postgres:pw@127.0.0.1:5432/re0',
      DATABASE_WS_PROXY: '127.0.0.1:5433/v2',
      APP_BASE_URL: 'http://localhost:3000',
      NODE_OPTIONS: `--require "${script('guard.cjs')}"`,
    });
    for (const name of ['LLM', 'GENERATION', 'EMBEDDING', 'TRANSCRIPTION']) expect(env[`${name}_BASE_URL`]).toBe('http://127.0.0.1:9/v1');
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

  it('makes the secrets once, only for this user, and never replaces or prints a file it cannot use', async () => {
    const { loadSecrets } = await load('environment.mjs');
    const home = join(dir, 'secrets');
    const file = join(home, 'secrets.json');
    const made = loadSecrets(home);
    expect(Object.keys(made)).toEqual(['AUTH_SECRET', 'ADMIN_SECRET_KEY', 'E2E_LOGIN_SECRET']);
    expect(new Set(Object.values(made)).size).toBe(3);
    expect([statSync(home).mode & 0o777, statSync(file).mode & 0o777, readdirSync(home)]).toEqual([0o700, 0o600, ['secrets.json']]);
    expect(loadSecrets(home)).toEqual(made);

    chmodSync(file, 0o644);
    expect((await stopped(() => loadSecrets(home))).message).toContain('only you can read');
    chmodSync(file, 0o600);
    writeFileSync(file, '{"AUTH_SECRET":"FAKE_7d1c');
    const { message } = await stopped(() => loadSecrets(home));
    expect(message).toContain('damaged');
    expect(message).not.toContain('FAKE_7d1c');
    expect(readFileSync(file, 'utf8')).toBe('{"AUTH_SECRET":"FAKE_7d1c');

    const linked = join(dir, 'linked');
    mkdirSync(linked);
    symlinkSync(file, join(linked, 'secrets.json'));
    expect((await stopped(() => loadSecrets(linked))).message).toContain('normal file');
  });
});

describe('ports and the database', () => {
  it.each(['127.0.0.1', '0.0.0.0', '::1'])('sees a port in use on %s, and leaves its server running', async (host) => {
    const { portBusy } = await load('launch.mjs');
    const server = createServer();
    await new Promise<void>((done, failed) => server.on('error', failed).listen(0, host, done));
    const { port } = server.address() as AddressInfo;
    expect(await portBusy(port)).toBe(true);
    expect(server.listening).toBe(true);
    await new Promise((done) => server.close(done));
    expect(await portBusy(port)).toBe(false);
  });

  it('stops with the command to run when the database does not answer', async () => {
    const { guardedEnv, LOCAL, readDatabase } = await load('environment.mjs');
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    await new Promise((done) => server.close(done));
    const { message } = await stopped(() => readDatabase({ ...LOCAL, database: 'none', url: 'postgres://none:FAKE_7d1c@127.0.0.1:1/none', proxy: `127.0.0.1:${port}/v2` }, guardedEnv()));
    expect(message).toContain('npm run db:up');
    expect(message).not.toContain('FAKE_7d1c');
  });

  it('compares migrations by hash or time, and finds the ones the migrator would skip', () => {
    const local = [1, 2, 3].map((n) => ({ tag: `000${n}`, hash: `h${n}`, when: n * 10 }));
    expect(compareMigrations([], local)).toEqual({ missing: ['0001', '0002', '0003'], skipped: [], unknown: 0 });
    expect(compareMigrations([{ hash: 'h1', createdAt: 10 }, { hash: 'edited', createdAt: 20 }], local)).toEqual({ missing: ['0003'], skipped: [], unknown: 0 });
    expect(compareMigrations([{ hash: 'h1', createdAt: 10 }, { hash: 'h3', createdAt: 30 }, { hash: 'other', createdAt: 40 }], local)).toEqual({ missing: ['0002'], skipped: ['0002'], unknown: 1 });
  });
});

describe('a real next dev', () => {
  /* Unique for each run, so a match can only come from these files or the shell. */
  const mark = `FAKE${randomBytes(6).toString('hex')}`;
  const NAMES = ['PLAIN', 'EXPORTED', 'QUOTED', 'MULTI', 'EXPANDED', 'odd.name-x', 'LINKED', 'DEVELOPMENT', 'FROM_SHELL', 'LATER', 'NEW_FILE', 'NEXT_PUBLIC_FAKE'];
  let app = '';
  let output = '';
  let launcher: ChildProcess;
  let port = 0;

  const ask = async (): Promise<{ found: string[]; marked: number; child: string; database: string; guarded: boolean }> => (await fetch(`http://localhost:${port}/api/env`)).json();
  const until = async <T>(read: () => Promise<T>): Promise<T> => {
    for (let last: unknown; ; ) {
      try {
        return await read();
      } catch (error) {
        last = error;
      }
      if (launcher.exitCode !== null) throw new Error(`it ended: ${output}`, { cause: last });
      await new Promise((next) => setTimeout(next, 200));
    }
  };

  beforeAll(async () => {
    app = join(dir, 'an app');
    mkdirSync(join(app, 'pages', 'api'), { recursive: true });
    symlinkSync(resolve('node_modules'), join(app, 'node_modules'));
    writeFileSync(join(app, 'package.json'), '{"private":true}');
    writeFileSync(join(app, 'next.config.js'), `module.exports = { outputFileTracingRoot: ${JSON.stringify(app)} };`);
    writeFileSync(join(app, 'pages', 'index.js'), 'export default function Page() { return <p>{String(process.env.NEXT_PUBLIC_FAKE)}</p>; }');
    writeFileSync(join(app, 'pages', 'api', 'env.js'), `
      import { execFileSync } from 'node:child_process';
      export default function handler(req, res) {
        const marked = (env) => Object.values(env).filter((value) => value.includes(${JSON.stringify(mark.slice(0, 8))} + ${JSON.stringify(mark.slice(8))})).length;
        res.json({
          found: ${JSON.stringify(NAMES)}.filter((name) => process.env[name] !== undefined),
          marked: marked(process.env),
          child: String(marked(JSON.parse(execFileSync(process.execPath, ['-p', 'JSON.stringify(process.env)']).toString()))),
          database: process.env.DATABASE_URL,
          guarded: require('node:net').Socket.prototype[Symbol.for('re0.dev-guard')] === true,
        });
      }`);
    writeFileSync(join(app, '.env.local'), [
      `PLAIN=${mark}`, `export EXPORTED=${mark}`, `QUOTED='${mark} # kept'`, `MULTI="first`, `${mark}"`, `EXPANDED=\${PLAIN}-more`, `odd.name-x: ${mark}`,
      `NEXT_PUBLIC_FAKE=${mark}`, `DATABASE_URL=postgres://${mark}@db.invalid/live`, `NODE_OPTIONS=--title=${mark}`, `# ${mark}`, `broken "${mark}`,
    ].join('\n'));
    writeFileSync(join(app, '.env.development'), `DEVELOPMENT=${mark}\n`);
    writeFileSync(join(dir, 'elsewhere'), `LINKED=${mark}\n`);
    symlinkSync(join(dir, 'elsewhere'), join(app, '.env.development.local'));

    const server = createServer();
    await new Promise<void>((done) => server.listen(0, '::1', done));
    port = (server.address() as AddressInfo).port;
    await new Promise((done) => server.close(done));

    /* The launcher's own way to start and stop Next, for this small app. */
    writeFileSync(join(dir, 'run.mjs'), `
      import { appEnv, guardedEnv, LOCAL } from ${JSON.stringify(pathToFileURL(script('environment.mjs')).href)};
      import { runTogether } from ${JSON.stringify(pathToFileURL(script('launch.mjs')).href)};
      const env = guardedEnv({ log: ${JSON.stringify(join(dir, 'next-guard.log'))}, ...appEnv({ ...LOCAL, url: 'postgres://none@127.0.0.1:1/none' }, {}) });
      process.exitCode = await runTogether([{ name: 'Next', args: [${JSON.stringify(resolve('node_modules/next/dist/bin/next'))}, 'dev', '-H', 'localhost', '-p', '${port}'], cwd: ${JSON.stringify(app)}, env }]);
    `);
    launcher = spawn(process.execPath, [join(dir, 'run.mjs')], { env: { ...process.env, FROM_SHELL: mark, PLAIN: mark, DATABASE_URL: `postgres://${mark}@db.invalid/shell` }, stdio: ['ignore', 'pipe', 'pipe'] });
    launcher.stdout!.on('data', (data) => (output += data));
    launcher.stderr!.on('data', (data) => (output += data));
    await until(ask);
  }, 60_000);
  afterAll(() => {
    if (launcher?.exitCode === null) launcher.kill('SIGTERM');
  });

  const clean = { found: [], marked: 0, child: '0', database: 'postgres://none@127.0.0.1:1/none', guarded: true };

  it('gets no value from .env files or the shell, before or after they change, and leaves none behind', async () => {
    expect(await ask()).toEqual(clean);
    expect(await (await fetch(`http://localhost:${port}/`)).text()).not.toContain(mark);

    writeFileSync(join(app, '.env.local'), `LATER=${mark}\nPLAIN=${mark}\nNEXT_PUBLIC_FAKE=${mark}\nDATABASE_URL=postgres://${mark}@db.invalid/later\n`);
    writeFileSync(join(app, '.env'), `NEW_FILE=${mark}\n`);
    /* Next's watcher sees the change and reloads on its own time: ask for long enough to cover it. */
    for (let i = 0; i < 12; i += 1) {
      await new Promise((next) => setTimeout(next, 250));
      expect(await until(ask)).toEqual(clean);
    }
    expect(await (await fetch(`http://localhost:${port}/`)).text()).not.toContain(mark);

    expect(output).not.toContain(mark);
    expect(readFileSync(join(dir, 'next-guard.log'), 'utf8')).not.toContain(mark);
    const left = readdirSync(join(app, '.next'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && readFileSync(join(entry.parentPath, entry.name)).includes(mark));
    expect(left.map((entry) => entry.name)).toEqual([]);
    expect(readFileSync(join(app, '.env.local'), 'utf8')).toContain('LATER=');
  }, 60_000);

  it('is stopped with everything it started by Ctrl+C, even when the signal comes twice', async () => {
    const group = await new Promise<string>((done) => execFile('ps', ['-A', '-o', 'pid=,ppid='], (_error, stdout) => done(stdout)));
    const parents = group.trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number) as [number, number]);
    const below = (pid: number): number[] => parents.filter(([, parent]) => parent === pid).flatMap(([child]) => [child, ...below(child)]);
    const started = below(launcher.pid!);
    expect(started.length).toBeGreaterThanOrEqual(2);

    const ended = new Promise<number | null>((done) => launcher.on('exit', done));
    launcher.kill('SIGINT');
    launcher.kill('SIGINT');
    expect(await ended).toBe(0);
    const alive = started.filter((pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    });
    expect(alive).toEqual([]);
    expect(existsSync(join(app, '.env'))).toBe(true);
    await expect(fetch(`http://localhost:${port}/`)).rejects.toThrow();
  }, 30_000);
});

describe('when a part ends by itself', () => {
  const run = async (first: string) => {
    const file = join(dir, `part-${randomBytes(3).toString('hex')}.mjs`);
    writeFileSync(file, `
      import { runTogether } from ${JSON.stringify(pathToFileURL(script('launch.mjs')).href)};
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
    expect(() => process.kill(result.second, 0)).toThrow();
  }, 20_000);
});
