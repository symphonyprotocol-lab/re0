import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/*
 * No connection is ever opened: each is written down and refused (RECORDER).
 * Should that stop working, port 9 answers nothing. The address and Neon's
 * proxy are different names, so what was written down tells them apart.
 */
const NOWHERE = 'postgres://u:p@localhost:9/none';
const PROXY = '127.0.0.1:9';
const RECORDER = `
  import { appendFileSync } from 'node:fs';
  import net from 'node:net';
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const to = first && typeof first === 'object' ? first : { port: first, host: typeof args[1] === 'string' ? args[1] : 'localhost' };
    /* tsx talks to itself over a local socket file. */
    if (to.path) return connect.apply(this, args);
    appendFileSync(process.env.TEST_LOG, to.host + ':' + to.port + '\\n');
    this.connecting = true;
    process.nextTick(() => this.destroy(Object.assign(new Error('refused by the test'), { code: 'ECONNREFUSED' })));
    return this;
  };`;

/**
 * Runs the real command against nothing, with the addresses set here, and
 * says where it tried to connect. `DB_DRIVER: undefined` leaves it unset. It
 * runs in a folder of its own: drizzle-kit and Next's loader read env files
 * only from there, so they find just the ones in `files`. Its list of
 * migrations, which drizzle-kit reads before it connects, is empty.
 */
function kit(env: Record<string, string | undefined>, requires: string[] = [], files: Record<string, string> = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'drizzle-kit-driver-'));
  folders.push(folder);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  mkdirSync(join(folder, 'db/migrations/meta'), { recursive: true });
  writeFileSync(join(folder, 'db/migrations/meta/_journal.json'), JSON.stringify({ version: '7', dialect: 'postgresql', entries: [] }));
  const recorder = join(folder, 'recorder.mjs');
  const log = join(folder, 'connections.log');
  writeFileSync(recorder, RECORDER);
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(recorder).href, join(ROOT, 'node_modules/drizzle-kit/bin.cjs'), 'migrate', `--config=${join(ROOT, 'drizzle.config.ts')}`], {
    cwd: folder,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      VERCEL: '',
      DB_DRIVER: undefined,
      DATABASE_URL: NOWHERE,
      DATABASE_URL_UNPOOLED: NOWHERE,
      DATABASE_WS_PROXY: `${PROXY}/v2`,
      /* What pg would use without a port. */
      PGPORT: '9',
      TEST_LOG: log,
      ...env,
      NODE_OPTIONS: [process.env.NODE_OPTIONS ?? '', ...requires.map((code) => `--import "data:text/javascript,${encodeURIComponent(code)}"`)].join(' ').trim(),
    },
  });
  const tried = existsSync(log) ? [...new Set(readFileSync(log, 'utf8').trim().split('\n'))] : [];
  return { status: result.status, output: result.stdout + result.stderr, tried };
}

describe('the driver drizzle-kit migrates with', () => {
  it.each([undefined, 'neon'])('is Neon with DB_DRIVER=%j, although pg is installed', (value) => {
    const { status, output, tried } = kit({ DB_DRIVER: value });
    expect(output).toContain("Using '@neondatabase/serverless' driver");
    expect(output).not.toContain("Using 'pg' driver");
    expect(tried).toEqual([PROXY]);
    expect(status).not.toBe(0);
  }, 70_000);

  it('is pg with DB_DRIVER=pg', () => {
    const { status, output, tried } = kit({ DB_DRIVER: 'pg' });
    expect(output).toContain("Using 'pg' driver");
    expect(output).not.toContain('neondatabase');
    expect(tried).toEqual(['localhost:9']);
    expect(status).not.toBe(0);
  }, 70_000);

  it.each([
    ['an empty driver', { DB_DRIVER: '' }, 'DB_DRIVER must be "neon" or "pg"'],
    ['an unknown driver', { DB_DRIVER: 'postgres' }, 'DB_DRIVER must be "neon" or "pg"'],
    ['pg through a pooler', { DB_DRIVER: 'pg', DATABASE_URL_UNPOOLED: 'postgres://u:p@x-pooler.example/d?sslmode=require' }, 'goes through a connection pooler'],
    ['pg with PGOPTIONS set', { DB_DRIVER: 'pg', PGOPTIONS: '-c search_path=elsewhere' }, 'unset PGOPTIONS'],
    ['pg with PGREPLICATION set', { DB_DRIVER: 'pg', PGREPLICATION: 'database' }, 'unset PGREPLICATION'],
    ['pg with PGAPPNAME set', { DB_DRIVER: 'pg', PGAPPNAME: 'elsewhere' }, 'unset PGAPPNAME'],
    ['pg with PGSSLNEGOTIATION set', { DB_DRIVER: 'pg', PGSSLNEGOTIATION: 'direct' }, 'unset PGSSLNEGOTIATION'],
    ['pg with port 0', { DB_DRIVER: 'pg', DATABASE_URL_UNPOOLED: 'postgres://u:p@localhost:0/none' }, 'has port 0'],
    ['pg without certificate checks', { DB_DRIVER: 'pg', DATABASE_URL_UNPOOLED: 'postgres://u:p@localhost:9/none?sslmode=no-verify' }, 'sslmode that is not supported'],
  ])('refuses %s before it picks one', (_, env, problem) => {
    const { status, output, tried } = kit(env);
    expect(output).toContain(problem);
    expect(output).not.toContain('driver for database querying');
    expect(tried).toEqual([]);
    expect(status).toBe(1);
  }, 70_000);

  it.each([
    ['pg', 'neon', "Using 'pg' driver", 'localhost:9'],
    ['neon', 'pg', "Using '@neondatabase/serverless' driver", PROXY],
  ])('reads .env (%s) before .env.local (%s)', (first, second, chosen, target) => {
    const { output, tried } = kit({}, [], { '.env': `DB_DRIVER=${first}\n`, '.env.local': `DB_DRIVER=${second}\n` });
    expect(output).toContain(chosen);
    expect(tried).toEqual([target]);
  }, 70_000);

  it('reads .env.local when .env says nothing, and the environment before both', () => {
    expect(kit({}, [], { '.env.local': 'DB_DRIVER=pg\n' }).output).toContain("Using 'pg' driver");
    expect(kit({ DB_DRIVER: 'neon' }, [], { '.env': 'DB_DRIVER=pg\n', '.env.local': 'DB_DRIVER=pg\n' }).output).toContain("Using '@neondatabase/serverless' driver");
  }, 140_000);

  it.each([
    ['does nothing', "import m,{syncBuiltinESMExports as s} from 'node:module';m.registerHooks=()=>({});s()", 'could still pick pg instead of @neondatabase/serverless'],
    ['is missing', "import m,{syncBuiltinESMExports as s} from 'node:module';m.registerHooks=undefined;s()", 'use Node 22.15 or later'],
  ])('stops, rather than change drivers, if the hook %s', (_, code, problem) => {
    const { status, output, tried } = kit({}, [code]);
    expect(output).toContain(problem);
    expect(output).not.toContain('driver for database querying');
    expect(tried).toEqual([]);
    expect(status).toBe(1);
  }, 70_000);
});
