import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/*
 * The launcher's environment and process handling with a real `next dev`, on
 * a small app in a temporary folder. It starts a development server, so it
 * runs only in CI: local runs leave it out.
 */

const script = (name: string) => resolve('scripts/dev', name);

let dir = '';
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 're0 next ')));
});
/* The dev server may still be writing into its .next folder as it stops: retry instead of failing on ENOTEMPTY. */
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

describe.skipIf(!process.env.CI)('a real next dev', () => {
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
      import { runTogether } from ${JSON.stringify(pathToFileURL(script('processes.mjs')).href)};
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
