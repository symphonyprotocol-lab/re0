/**
 * Which databases the tests accept (tests/fixtures/test-address.ts), and
 * that they use only their own address and proxy (first.ts), whatever else
 * is set. The values are made up. The runs here are child processes with an
 * environment of their own, and a stub loaded before anything else: it
 * refuses every connection and name lookup but to this file's listener. For
 * an address the tests accept, it also stands in for WebSocket and only
 * notes the address, so nothing reaches a real proxy.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import ts from 'typescript';
import { isTestAddress } from '../fixtures/test-address';

const ROOT = process.cwd();
const PROXY = '127.0.0.1:5433/v2';
const run = (rest: string) => `postgres://re0_test:re0_test@127.0.0.1:5432/${rest}`;

describe('the addresses the tests accept', () => {
  it('takes a local run\'s temporary database, through the local proxy', () => {
    for (const name of ['run', 'discover', 'rees', 'account', 'public', 'migration', 'coordinator']) expect(isTestAddress(run(`test_${name}_0a1b2c3d`), PROXY, undefined)).toBe(true);
  });

  it('takes CI\'s, exactly as the workflow sets it, and only in GitHub Actions', () => {
    const workflow = readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf8');
    const set = (name: string) => new RegExp(`^ +${name}: (.+)$`, 'm').exec(workflow)![1]!;
    expect(isTestAddress(set('TEST_DATABASE_URL'), set('TEST_WS_PROXY'), 'true')).toBe(true);
    for (const other of [undefined, '', 'false', '1', 'TRUE', 'true ']) expect(isTestAddress(set('TEST_DATABASE_URL'), set('TEST_WS_PROXY'), other)).toBe(false);
    /* Nor one's address with the other's proxy. */
    expect(isTestAddress(set('TEST_DATABASE_URL'), PROXY, 'true')).toBe(false);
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
    ['a proxy on another host', good, '127.0.0.2:47811/v2'],
    ['a proxy by name', good, 'localhost:47811/v2'],
    ['a proxy on Postgres\'s own port', good, '127.0.0.1:5432/v2'],
    ['a proxy on a low port', good, '127.0.0.1:80/v2'],
    ['a proxy on no port', good, '127.0.0.1/v2'],
    ['a proxy on a port too large', good, '127.0.0.1:65536/v2'],
    ['a proxy on a padded port', good, '127.0.0.1:047811/v2'],
    ['a proxy on another path', good, '127.0.0.1:47811/v3'],
    ['a proxy with more', good, `${PROXY}?x`],
    ['CI\'s address without its proxy', 'postgres://postgres:pw@127.0.0.1:5439/re0', undefined],
    ['CI\'s on the local port', 'postgres://postgres:pw@127.0.0.1:5432/re0', '127.0.0.1:5440/v2'],
  ])('refuses %s', (_, address, proxy) => {
    /* Nor in GitHub Actions. */
    for (const actions of [undefined, 'true']) expect(isTestAddress(address, proxy, actions)).toBe(false);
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
    const ci = ['postgres://postgres:pw@127.0.0.1:5439/re0', '127.0.0.1:5440/v2'] as const;
    const refused: [string, string | undefined, string | undefined][] = [
      ...['', 'postgres://made-up:secret@made-up.example/none'].flatMap((address) => [undefined, PROXY].map((proxy) => [address, proxy, 'true'] as [string, string | undefined, string])),
      ...[undefined, '', 'false', '1'].map((actions) => [...ci, actions] as [string, string, string | undefined]),
    ];
    for (const [address, proxy, actions] of refused) {
      vi.resetModules();
      vi.stubEnv('TEST_DATABASE_URL', address);
      vi.stubEnv('TEST_WS_PROXY', proxy);
      vi.stubEnv('GITHUB_ACTIONS', actions);
      vi.stubEnv('CI', 'true');
      const error = await load().then(() => null, (thrown: Error) => thrown);
      expect(error?.message ?? 'loaded').toMatch(/are not those of a test database/);
      expect(error?.message).not.toMatch(/made-up|secret|5439/);
    }
  });
});

/* ------------------------------------------------------------- in the files */

const parse = (path: string, text: string) => ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, /x$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const codeFiles = (dir: string, at: string[]) =>
  at
    .flatMap((top) => (readdirSync(join(dir, top), { recursive: true }) as string[]).map((path) => posix.join(top, path.replaceAll('\\', '/'))))
    .filter((path) => /\.([cm]?[jt]sx?|sh|bash|zsh)$/.test(path))
    .sort();

/** What a file imports, in order, types aside. */
function imports(path: string, text: string): string[] {
  return parse(path, text).statements.flatMap((statement) => {
    if (ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly) return [(statement.moduleSpecifier as ts.StringLiteral).text];
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && !statement.isTypeOnly) return [(statement.moduleSpecifier as ts.StringLiteral).text];
    return [];
  });
}

/** What keeps a database test from starting with setup.ts; null when it does. */
function startsWrong(path: string, text: string): string | null {
  const local = imports(path, text).filter((from) => /^(\.|@\/)/.test(from)).map((from) => (from.startsWith('.') ? posix.join(posix.dirname(path), from) : from));
  const [first, second] = local;
  if (first !== 'tests/integration/setup' && !(first === 'tests/fixtures/own-database' && second === 'tests/integration/setup')) return `imports ${first ?? 'nothing'} first`;
  let hoisted = false;
  const visit = (node: ts.Node, inside: boolean): void => {
    const here = inside || (ts.isCallExpression(node) && node.expression.getText() === 'vi.hoisted');
    if (here && ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText() === 'require')) hoisted = true;
    ts.forEachChild(node, (child) => visit(child, here));
  };
  visit(parse(path, text), false);
  return hoisted ? 'loads something in vi.hoisted, before its imports' : null;
}

const NAME = 'TEST_DATABASE_URL';
/** Whether a file mentions the address, unless all it does is use what it imports from setup.ts. */
function mentions(path: string, text: string): boolean {
  if (!text.includes(NAME)) return false;
  if (!/\.[cm]?[jt]sx?$/.test(path)) return true;
  const file = parse(path, text);
  const imported = file.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) &&
      posix.join(posix.dirname(path), (statement.moduleSpecifier as ts.StringLiteral).text) === 'tests/integration/setup' &&
      statement.importClause?.namedBindings !== undefined &&
      ts.isNamedImports(statement.importClause.namedBindings) &&
      statement.importClause.namedBindings.elements.some((element) => element.name.text === NAME && !element.propertyName),
  );
  if (!imported) return true;
  let found = false;
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === NAME) {
      const parent = node.parent;
      /* `x.NAME`, `{ NAME } = x`, `{ NAME: y }`: not the import. */
      if ((ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) || (ts.isPropertyAssignment(parent) && parent.name === node) || ts.isShorthandPropertyAssignment(parent)) found = true;
    } else if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && node.text.includes(NAME)) found = true;
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('the files the tests start with', () => {
  const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

  it('import first.ts, through first-database.ts for the database tests, before anything else, and neither imports the app', () => {
    expect(imports('local-postgres.ts', read('tests/fixtures/local-postgres.ts'))).toEqual(['./first']);
    for (const path of ['tests/fixtures/own-database.ts', 'tests/fixtures/kyc-submissions.ts']) expect([path, imports(path, read(path))[0]]).toEqual([path, './first-database']);
    expect(imports('setup.ts', read('tests/integration/setup.ts'))[0]).toBe('../fixtures/first-database');
    expect(imports('first-database.ts', read('tests/fixtures/first-database.ts'))).toEqual(['./first', '@neondatabase/serverless']);
    expect(imports('first.ts', read('tests/fixtures/first.ts'))).toEqual(['./test-address']);
    expect(imports('test-address.ts', read('tests/fixtures/test-address.ts'))).toEqual([]);
    expect(read('vitest.config.mts')).toContain("setupFiles: ['./tests/fixtures/local-postgres.ts']");
  });

  it('come before any of the app in every database test', () => {
    const files = codeFiles(ROOT, ['tests/integration', 'tests/smoke']).filter((path) => path.includes('.test.'));
    expect(files.length).toBeGreaterThan(80);
    expect(files.flatMap((path) => startsWrong(path, read(path)) ?? [])).toEqual([]);
    const at = 'tests/integration/made-up.test.ts';
    for (const text of ["import './setup';\nimport '@/lib/x';", "import type { X } from '@/lib/x';\nimport { eq } from 'drizzle-orm';\nimport './setup';", "import '../fixtures/own-database';\nimport './setup';"]) expect(startsWrong(at, text)).toBeNull();
    for (const text of ['', "import '@/lib/x';\nimport './setup';", "import '../fixtures/other';\nimport './setup';", "import '../fixtures/own-database';\nimport '@/lib/x';\nimport './setup';", "export * from '@/lib/x';\nimport './setup';", "import './setup';\nvi.hoisted(async () => { await import('@/lib/x'); });"]) expect(startsWrong(at, text)).not.toBeNull();
  });

  it('are the only ones that read the address, with the script and its tests', () => {
    expect(codeFiles(ROOT, ['tests', 'scripts']).filter((path) => mentions(path, read(path)))).toEqual([
      'scripts/test-database.mts',
      'tests/fixtures/first.ts',
      'tests/fixtures/kyc-submissions.ts',
      'tests/fixtures/own-database.ts',
      'tests/fixtures/test-address.ts',
      'tests/integration/setup.ts',
      'tests/unit/test-address.test.ts',
      'tests/unit/test-database.test.ts',
    ]);
  });

  it('would be noticed however another file read it, and whatever its kind', () => {
    const dir = mkdtempSync(join(tmpdir(), 're0-test-address-files-'));
    try {
      const importing = `import { ${NAME} } from './setup';\n`;
      const files: Record<string, string> = {
        ...Object.fromEntries(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'].map((kind) => [`tests/integration/kind.${kind}`, `export const x = process.env.${NAME};`])),
        ...Object.fromEntries(['sh', 'bash', 'zsh'].map((kind) => [`scripts/kind.${kind}`, `echo "$${NAME}"`])),
        'tests/integration/dot.ts': `${importing}process.env.${NAME};`,
        'tests/integration/quotes.ts': `${importing}process.env['${NAME}'];`,
        'tests/integration/backticks.ts': `${importing}process.env[\`${NAME}\`];`,
        'tests/integration/template.ts': `${importing}process.env[\`${NAME}\${''}\`];`,
        'tests/integration/destructured.ts': `${importing}function f() { const { ${NAME} } = process.env; }`,
        'tests/integration/renamed.ts': `${importing}const { ${NAME}: other } = process.env;`,
        'tests/integration/assigned.ts': `${importing}spawn('x', { env: { ${NAME} } });`,
        'tests/integration/named.ts': `${importing}spawn('x', { env: { ${NAME}: 'x' } });`,
        'tests/integration/elsewhere.ts': `import { ${NAME} } from './other';`,
      };
      const fine = { 'tests/integration/fine.ts': `${importing}const suite = ${NAME} ? describe : describe.skip; new Client({ connectionString: ${NAME} }); new URL(${NAME}!);`, 'tests/integration/other.txt': NAME };
      for (const [path, text] of Object.entries({ ...files, ...fine })) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
      }
      expect(codeFiles(dir, ['tests', 'scripts']).filter((path) => mentions(path, readFileSync(join(dir, path), 'utf8')))).toEqual(Object.keys(files).sort());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/* --------------------------------------------------------------- whole runs */

describe('in a run of its own', () => {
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
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
    writeFileSync(
      join(dir, 'stub.cjs'),
      `const fs = require('node:fs'), net = require('node:net'), dns = require('node:dns');
const note = (line) => fs.appendFileSync(process.env.PROBE_LOG, line + '\\n');
const mode = process.env.PROBE_MODE, listener = Number(process.env.PROBE_PORT), real = net.Socket.prototype.connect;
const local = (host) => ['127.0.0.1', '::1', 'localhost'].includes(host);
net.Socket.prototype.connect = function (...args) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  const to = typeof first === 'object' && first ? first : { port: first, host: second };
  const host = to.host ?? 'localhost', port = Number(to.port);
  /* The listener; or, for the repo's own unit tests ('fakes'), their servers on this computer, never a database's port. */
  const allowed = to.path || (mode === 'listener' && host === '127.0.0.1' && port === listener) || (mode === 'fakes' && local(host) && port !== listener && ![5432, 5433, 5439, 5440].includes(port));
  if (allowed) return real.apply(this, args);
  note('refused ' + host + ':' + port);
  process.nextTick(() => this.destroy(new Error('refused by the stub')));
  return this;
};
for (const target of [dns, dns.promises]) target.lookup = (name, options, done) => {
  note('lookup ' + name);
  const error = new Error('refused by the stub'); const call = done ?? options;
  if (typeof call === 'function') return process.nextTick(call, error);
  return Promise.reject(error);
};
const seen = [];
if (mode === 'stub') globalThis.WebSocket = class extends EventTarget {
  constructor(address) {
    super(); seen.push(String(address)); note('socket ' + address);
    setTimeout(() => { this.dispatchEvent(Object.assign(new Event('error'), { message: 'stub' })); this.dispatchEvent(new Event('close')); }, 5);
  }
  send() {} close() {}
};
globalThis.PROBE = { mode, seen, note };
`,
    );
  });
  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  });

  /** `probes`: test files to run; `normal`: with the setup file. Nothing is inherited but what node and vitest need. */
  async function vitest(mode: 'stub' | 'listener' | 'fakes', env: Record<string, string>, { probes = {}, files = [], normal = false, pool = 'forks' }: { probes?: Record<string, string>; files?: string[]; normal?: boolean; pool?: string }) {
    const at = mkdtempSync(join(dir, 'run-'));
    symlinkSync(join(ROOT, 'node_modules'), join(at, 'node_modules'));
    for (const [name, text] of Object.entries(probes)) writeFileSync(join(at, `${name}.probe.ts`), text);
    writeFileSync(join(at, 'log'), '');
    const config = { root: ROOT, envDir: false, cacheDir: join(at, 'cache'), resolve: { alias: { '@': ROOT } }, test: { dir: at, include: ['**/*.probe.ts'], pool, fileParallelism: false, hookTimeout: 5_000, ...(normal ? { setupFiles: [join(ROOT, 'tests/fixtures/local-postgres.ts')] } : {}) } };
    writeFileSync(join(at, 'vitest.config.mjs'), `export default ${JSON.stringify(config)};`);
    connections = 0;
    const child = spawn(join(ROOT, 'node_modules/.bin/vitest'), ['run', ...(files.length ? files : ['--config', join(at, 'vitest.config.mjs')])], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH ?? '',
        HOME: at,
        NODE_ENV: 'test',
        NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require ${join(dir, 'stub.cjs')}`].filter(Boolean).join(' '),
        PROBE_LOG: join(at, 'log'),
        PROBE_MODE: mode,
        PROBE_PORT: String(port),
        ...env,
      },
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk));
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', resolve);
    });
    const log = readFileSync(join(at, 'log'), 'utf8').split('\n').filter(Boolean);
    return { code, output, connections, log, done: log.filter((line) => line.startsWith('done ')) };
  }

  const at = (path: string) => JSON.stringify(join(ROOT, 'tests', path));
  const needsStub = (mode: string) => `const probe = (globalThis as unknown as { PROBE?: { mode: string; seen: string[]; note(line: string): void } }).PROBE;
if (probe?.mode !== '${mode}') throw new Error('the stub is not loaded');
const same = (what: string, found: unknown, wanted: unknown) => { if (found !== wanted) throw new Error(what + ': ' + String(found)); };\n`;

  /* A test file that starts with these, then queries: at once; after the variable is back and everything is loaded again; and after the driver is told otherwise. */
  const chooses = (entries: string[], other: string, proxy: string) => `${entries.map((entry) => `import ${at(entry)};`).join('\n')}
import { it, vi } from 'vitest';
${needsStub('stub')}
const own = process.env.TEST_DATABASE_URL!;
const other = ${JSON.stringify(other)};
same('DATABASE_WS_PROXY', process.env.DATABASE_WS_PROXY, undefined);
same('DATABASE_URL_UNPOOLED', process.env.DATABASE_URL_UNPOOLED, undefined);
same('DATABASE_URL', process.env.DATABASE_URL ?? own, own);
process.env.DATABASE_URL = own;
const query = async () => {
  const { db } = await import('@/lib/infra/db');
  await db().$client.query('select 1').then(() => { throw new Error('answered'); }, () => undefined);
};
await query();
process.env.DATABASE_WS_PROXY = other;
vi.resetModules();
await query();
const { neonConfig, Client } = await import('@neondatabase/serverless');
Object.assign(neonConfig, { wsProxy: () => other, useSecureWebSocket: true, poolQueryViaFetch: true });
await query();
const client = new Client({ connectionString: own });
client.on('error', () => undefined);
client.neonConfig.wsProxy = () => other;
await client.connect().catch(() => undefined);
/* Loaded again, it forgets the proxy again, and keeps the tests' own address. */
vi.resetModules();
await import(${at('fixtures/first.ts')});
same('DATABASE_WS_PROXY again', process.env.DATABASE_WS_PROXY, undefined);
same('DATABASE_URL kept', process.env.DATABASE_URL, own);
same('four connections', probe.seen.length, 4);
for (const address of probe.seen) same('address', address, 'ws://${proxy}');
probe.note('done ' + import.meta.url.split('/').at(-1));
it('got this far', () => undefined);
`;
  const ENTRIES: Record<string, string[]> = {
    setup: ['integration/setup.ts'],
    own: ['fixtures/own-database.ts'],
    'own-then-setup': ['fixtures/own-database.ts', 'integration/setup.ts'],
    kyc: ['fixtures/kyc-submissions.ts'],
  };
  const inherited = () => ({ DATABASE_WS_PROXY: `127.0.0.1:${port}/v2`, DATABASE_URL: `postgres://made-up:secret@127.0.0.1:${port}/inherited`, DATABASE_URL_UNPOOLED: `postgres://made-up:secret@127.0.0.1:${port}/inherited` });

  it.each([
    ['with the setup file', true, 'forks'],
    ['without it', false, 'forks'],
    ['without it, in threads', false, 'threads'],
  ])('uses only the tests\' proxy and address, however it starts: %s', { timeout: 60_000 }, async (_, normal, pool) => {
    const probes = Object.fromEntries(Object.entries(ENTRIES).map(([name, entries]) => [name, chooses(entries, `127.0.0.1:${port}/v2`, PROXY)]));
    const result = await vitest('stub', { ...inherited(), TEST_DATABASE_URL: run('test_run_0a1b2c3d'), TEST_WS_PROXY: PROXY }, { probes, normal, pool });
    expect(result.done.sort(), result.output).toEqual(Object.keys(ENTRIES).map((name) => `done ${name}.probe.ts`).sort());
    /* Hooks of setup.ts and own-database.ts ask too: the same address. Nothing else was tried. */
    expect([...new Set(result.log.filter((line) => !line.startsWith('done ')))]).toEqual([`socket ws://${PROXY}`]);
    expect(result.connections).toBe(0);
  });

  /* The setup file alone, as a unit test has it: the addresses are forgotten, and the driver is left for the test to set. */
  it('leaves the driver\'s proxy to a unit test, which cannot reach the tests\' database', { timeout: 60_000 }, async () => {
    const other = `127.0.0.1:${port}/v2`;
    const unit = `import { it } from 'vitest';
${needsStub('stub')}
for (const name of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'DATABASE_WS_PROXY']) same(name, process.env[name], undefined);
const { neonConfig } = await import('@neondatabase/serverless');
neonConfig.wsProxy = () => ${JSON.stringify(other)};
same('its own proxy', neonConfig.wsProxy('x'), ${JSON.stringify(other)});
const { db } = await import('@/lib/infra/db');
let message = '';
try { db(); } catch (error) { message = (error as Error).message; }
same('db()', message, 'DATABASE_URL is not set');
same('connections', probe.seen.length, 0);
probe.note('done unit');
it('got this far', () => undefined);
`;
    const result = await vitest('stub', { ...inherited(), TEST_DATABASE_URL: run('test_run_0a1b2c3d'), TEST_WS_PROXY: PROXY }, { probes: { unit }, normal: true });
    expect([result.code, result.log, result.connections], result.output).toEqual([0, ['done unit'], 0]);
  });

  it('uses CI\'s pair in GitHub Actions, and refuses it anywhere else', { timeout: 60_000 }, async () => {
    const pair = { TEST_DATABASE_URL: 'postgres://postgres:pw@127.0.0.1:5439/re0', TEST_WS_PROXY: '127.0.0.1:5440/v2', CI: 'true' };
    const probes = { setup: chooses(['integration/setup.ts'], `127.0.0.1:${port}/v2`, '127.0.0.1:5440/v2') };
    const taken = await vitest('stub', { ...inherited(), ...pair, GITHUB_ACTIONS: 'true' }, { probes });
    expect(taken.done, taken.output).toEqual(['done setup.probe.ts']);
    expect([...new Set(taken.log.filter((line) => !line.startsWith('done ')))]).toEqual(['socket ws://127.0.0.1:5440/v2']);
    for (const actions of [undefined, '', 'false', '1'] as const) {
      const refused = await vitest('stub', { ...inherited(), ...pair, ...(actions === undefined ? {} : { GITHUB_ACTIONS: actions }) }, { probes });
      expect(refused.output).toContain('are not those of a test database');
      expect([refused.code, refused.log, refused.connections]).toEqual([1, [], 0]);
    }
  });

  /* The real setup.ts and a real query. `unchecked`: the same, with only the check taken out. */
  const asks = (unchecked: boolean) => `${unchecked ? `vi.mock(${at('fixtures/test-address.ts')}, () => ({ checkTestAddress: () => undefined }));\n` : ''}import ${at('integration/setup.ts')};
import { expect, it, vi } from 'vitest';
${needsStub('listener')}
const { db } = await import('@/lib/infra/db');
it('asks', async () => { await expect(db().$client.query('select 1')).rejects.toThrow(); });
`;

  it('fails with another address before a query connects, which it would without the check', { timeout: 60_000 }, async () => {
    const env = { TEST_DATABASE_URL: `postgres://made-up:secret@127.0.0.1:${port}/none`, TEST_WS_PROXY: `127.0.0.1:${port}/v2` };
    for (const normal of [true, false]) {
      const refused = await vitest('listener', env, { probes: { asks: asks(false) }, normal });
      expect(refused.output).toContain('are not those of a test database');
      expect(refused.output).not.toMatch(/made-up|secret/);
      expect([refused.code, refused.log, refused.connections]).toEqual([1, [], 0]);
    }
    const control = await vitest('listener', env, { probes: { asks: asks(true) } });
    expect(control.output).not.toContain('are not those of a test database');
    expect(control.connections, control.output).toBeGreaterThan(0);
    expect(control.log).toEqual([]);
  });

  it('forgets inherited addresses and proxies without a test database, and lets a unit test set its own', { timeout: 60_000 }, async () => {
    const env = { ...inherited(), TEST_WS_PROXY: `127.0.0.1:${port}/v2` };
    const unit = `import { it, vi } from 'vitest';
${needsStub('stub')}
for (const name of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'DATABASE_WS_PROXY', 'TEST_WS_PROXY']) same(name, process.env[name], undefined);
const { db } = await import('@/lib/infra/db');
let message = '';
try { db(); } catch (error) { message = (error as Error).message; }
same('db()', message, 'DATABASE_URL is not set');
process.env.DATABASE_URL = 'postgres://made-up@127.0.0.1:1/own';
vi.resetModules();
await import(${at('fixtures/first.ts')});
same('its own', process.env.DATABASE_URL, 'postgres://made-up@127.0.0.1:1/own');
same('connections', probe.seen.length, 0);
probe.note('done unit');
it('got this far', () => undefined);
`;
    const result = await vitest('stub', env, { probes: { unit }, normal: true });
    expect([result.code, result.log, result.connections], result.output).toEqual([0, ['done unit'], 0]);
    /* The unit tests that set or remove DATABASE_URL themselves. */
    const real = await vitest('fakes', env, { files: ['model-call-logging', 'model-failover-model', 'model-failover-metered', 'db-pool'].map((name) => `tests/unit/${name}.test.ts`) });
    expect([real.code, real.connections, real.log], real.output).toEqual([0, 0, []]);
  });
});
