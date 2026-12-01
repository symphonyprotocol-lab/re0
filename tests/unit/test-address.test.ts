/**
 * Which databases the tests accept (tests/fixtures/test-address.ts), and
 * that anything else fails a file before it connects. The values are made
 * up; the runs here are pointed at a listener of this file's own, which
 * counts connections and answers none.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isTestAddress } from '../fixtures/test-address';

const ROOT = process.cwd();
const PROXY = '127.0.0.1:5433/v2';
const run = (rest: string) => `postgres://re0_test:re0_test@127.0.0.1:5432/${rest}`;

describe('the addresses the tests accept', () => {
  it('takes a local run\'s temporary database, through the local proxy', () => {
    for (const name of ['run', 'discover', 'rees', 'account', 'public', 'migration', 'coordinator']) expect(isTestAddress(run(`test_${name}_0a1b2c3d`), PROXY)).toBe(true);
  });

  it('takes CI\'s, exactly as the workflow sets it', () => {
    const workflow = readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf8');
    const set = (name: string) => new RegExp(`^ +${name}: (.+)$`, 'm').exec(workflow)![1]!;
    expect(isTestAddress(set('TEST_DATABASE_URL'), set('TEST_WS_PROXY'))).toBe(true);
    /* Nor one's address with the other's proxy. */
    expect(isTestAddress(set('TEST_DATABASE_URL'), PROXY)).toBe(false);
    expect(isTestAddress(run('test_run_0a1b2c3d'), set('TEST_WS_PROXY'))).toBe(false);
  });

  const good = run('test_run_0a1b2c3d');
  it.each<[string, string, string | undefined]>([
    ['empty', '', PROXY],
    ['re0', run('re0'), PROXY],
    ['postgres', run('postgres'), PROXY],
    ['a database made by hand', run('dev_rees_0a1b2c3d'), PROXY],
    ['an unknown word', run('test_other_0a1b2c3d'), PROXY],
    ['a short number', run('test_run_0a1b2c3'), PROXY],
    ['a long number', run('test_run_0a1b2c3d4'), PROXY],
    ['upper case', run('test_run_0A1B2C3D'), PROXY],
    ['another host', 'postgres://re0_test:re0_test@ep-made-up-000000.example.neon.tech:5432/test_run_0a1b2c3d', PROXY],
    ['localhost by name', 'postgres://re0_test:re0_test@localhost:5432/test_run_0a1b2c3d', PROXY],
    ['two hosts', 'postgres://re0_test:re0_test@127.0.0.1:5432,made-up.example:5432/test_run_0a1b2c3d', PROXY],
    ['another role', 'postgres://postgres:re0_test@127.0.0.1:5432/test_run_0a1b2c3d', PROXY],
    ['another password', 'postgres://re0_test:other@127.0.0.1:5432/test_run_0a1b2c3d', PROXY],
    ['another scheme', good.replace('postgres:', 'postgresql:'), PROXY],
    ['another port', good.replace('5432', '5439'), PROXY],
    ['no port', good.replace(':5432', ''), PROXY],
    ['a query', `${good}?host=made-up.example`, PROXY],
    ['an empty query', `${good}?`, PROXY],
    ['a hash', `${good}#x`, PROXY],
    ['an encoded name', run('test%5Frun_0a1b2c3d'), PROXY],
    ['an encoded role', good.replace('re0_test:', 're0%5Ftest:'), PROXY],
    ['a path further on', `${good}/../re0`, PROXY],
    ['a line after it', `${good}\n`, PROXY],
    ['a space before it', ` ${good}`, PROXY],
    ['no proxy', good, undefined],
    ['an empty proxy', good, ''],
    ['another proxy', good, '127.0.0.1:5440/v2'],
    ['a proxy with more', good, `${PROXY}?x`],
    ['CI\'s address without its proxy', 'postgres://postgres:pw@127.0.0.1:5439/re0', undefined],
    ['CI\'s on the local port', 'postgres://postgres:pw@127.0.0.1:5432/re0', '127.0.0.1:5440/v2'],
  ])('refuses %s', (_, address, proxy) => {
    expect(isTestAddress(address, proxy)).toBe(false);
  });
});

describe('every way in', () => {
  beforeEach(() => void vi.resetModules());
  afterEach(() => void vi.unstubAllEnvs());

  /* Refused as it loads, so before any hook or query of its own. */
  it.each([
    ['the setup file', () => import('../fixtures/local-postgres')],
    ['setup.ts', () => import('../integration/setup')],
    ['own-database.ts', () => import('../fixtures/own-database')],
    ['kyc-submissions.ts', () => import('../fixtures/kyc-submissions')],
  ])('%s refuses, with or without a proxy, and does not print the address', async (_, load) => {
    for (const address of ['', 'postgres://made-up:secret@made-up.example/none']) {
      for (const proxy of [undefined, PROXY]) {
        vi.resetModules();
        vi.stubEnv('TEST_DATABASE_URL', address);
        vi.stubEnv('TEST_WS_PROXY', proxy);
        const error = await load().then(() => null, (thrown: Error) => thrown);
        expect(error?.message).toMatch(/are not those of a test database/);
        expect(error?.message).not.toMatch(/made-up|secret/);
      }
    }
  });

  it('nothing else in the tests reads the address', () => {
    const readers = ['tests/fixtures/kyc-submissions.ts', 'tests/fixtures/own-database.ts', 'tests/fixtures/test-address.ts', 'tests/integration/setup.ts'];
    const found = (readdirSync(join(ROOT, 'tests'), { recursive: true }) as string[])
      .filter((path) => /\.(ts|mts|mjs)$/.test(path) && !path.endsWith('test-address.test.ts'))
      .map((path) => `tests/${path}`)
      .filter((path) => /env\.TEST_DATABASE_URL|env\[['"]TEST_DATABASE_URL/.test(readFileSync(join(ROOT, path), 'utf8')));
    expect(found.sort()).toEqual(readers);
  });
});

describe('a whole run with another address', () => {
  let connections = 0;
  let port = 0;
  const server = net.createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  let dir = '';
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as net.AddressInfo).port;
    dir = mkdtempSync(join(tmpdir(), 're0-test-address-'));
  });
  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  });

  function vitest(config: string[]): Promise<{ code: number | null; output: string }> {
    connections = 0;
    return new Promise((resolve, reject) => {
      const child = spawn(join(ROOT, 'node_modules/.bin/vitest'), ['run', ...config, 'tests/integration/malformed-ids.test.ts'], {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          PATH: process.env.PATH ?? '',
          HOME: dir,
          NODE_ENV: 'test',
          ...(process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {}),
          TEST_DATABASE_URL: `postgres://made-up:secret@127.0.0.1:${port}/none`,
          TEST_WS_PROXY: `127.0.0.1:${port}/v2`,
        },
      });
      let output = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, output }));
    });
  }

  it('fails without connecting', { timeout: 30_000 }, async () => {
    const { code, output } = await vitest([]);
    expect(output).toContain('are not those of a test database');
    expect(output).not.toMatch(/made-up|secret/);
    expect({ code, connections }).toEqual({ code: 1, connections: 0 });
  });

  it('and with a config that has no setup files', { timeout: 30_000 }, async () => {
    writeFileSync(join(dir, 'vitest.config.mjs'), `export default { root: ${JSON.stringify(ROOT)}, resolve: { alias: { '@': ${JSON.stringify(ROOT)} } }, test: { include: ['tests/**/*.test.ts'] } };`);
    const { code, output } = await vitest(['--config', join(dir, 'vitest.config.mjs')]);
    expect(output).toContain('are not those of a test database');
    expect(output).not.toMatch(/made-up|secret/);
    expect({ code, connections }).toEqual({ code: 1, connections: 0 });
  });

  it('and with one that has another, which would let the file connect', { timeout: 30_000 }, async () => {
    /* One that points the driver at the listener, as local-postgres.ts would: without the check, the file would connect. */
    writeFileSync(join(dir, 'point.mjs'), `import { neonConfig } from ${JSON.stringify(join(ROOT, 'node_modules/@neondatabase/serverless/index.mjs'))};
Object.assign(neonConfig, { wsProxy: () => '127.0.0.1:${port}/v2', useSecureWebSocket: false, pipelineTLS: false, pipelineConnect: false });`);
    writeFileSync(join(dir, 'vitest.config.mjs'), `export default { root: ${JSON.stringify(ROOT)}, resolve: { alias: { '@': ${JSON.stringify(ROOT)} } }, test: { include: ['tests/**/*.test.ts'], setupFiles: [${JSON.stringify(join(dir, 'point.mjs'))}] } };`);
    const { code, output } = await vitest(['--config', join(dir, 'vitest.config.mjs')]);
    expect(output).toContain('are not those of a test database');
    expect(output).not.toMatch(/made-up|secret/);
    expect({ code, connections }).toEqual({ code: 1, connections: 0 });
  });
});
