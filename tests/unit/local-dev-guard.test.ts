import { execFile, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/*
 * scripts/dev/guard.cjs, each case in a Node process of its own. Addresses
 * are reserved ones (192.0.2.1, *.invalid), so nothing real could be reached.
 * The guard is copied to a folder with a space in its name.
 */
const FILES = ['.env', '.env.local', '.vercel/project.json'];
let dir = '';
let guard = '';
let log = '';

beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 're0 guard ')));
  mkdirSync(join(dir, '.vercel'));
  mkdirSync(join(dir, 'home'));
  guard = join(dir, 'guard.cjs');
  log = join(dir, 'guard.log');
  copyFileSync(resolve('scripts/dev/guard.cjs'), guard);
  for (const file of FILES) writeFileSync(join(dir, file), 'FAKE_7d1c=kept');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const wrap = (code: string) =>
  `(async () => { const out = await (async () => { ${code} })(); process.stdout.write(JSON.stringify(out), () => process.exit(0)); })().catch((e) => { console.error(e); process.exit(1); });`;

function start(args: string[], env: Record<string, string>): Promise<unknown> {
  return new Promise((done, failed) => {
    execFile(
      process.execPath,
      args,
      { cwd: dir, encoding: 'utf8', env: { NODE_ENV: 'test', HOME: join(dir, 'home'), ...env } },
      (error, stdout) => (error ? failed(error) : done(JSON.parse(stdout))),
    );
  });
}

/** Runs `code` (what it returns is printed as JSON) under the guard. */
const run = (code: string, env: Record<string, string> = {}) =>
  start(['-e', wrap(code)], { PATH: process.env.PATH ?? '', NODE_OPTIONS: `--require "${guard}"`, RE0_DEV_LOG: log, ...env });

/** The same from a file. Only for the test of commands: its code names them. `guarded: false` is its control. */
function runCommandsFile(code: string, path: string, { guarded }: { guarded: boolean }): Promise<unknown> {
  const program = join(dir, 'program.cjs');
  writeFileSync(program, wrap(code));
  return start([program], { PATH: path, ...(guarded ? { NODE_OPTIONS: `--require "${guard}"`, RE0_DEV_LOG: log } : {}) });
}

/* Servers for the guarded programs to reach: they listen here, in the test process, and are closed at the end. */
const servers: Server[] = [];
async function listening(server: Server): Promise<AddressInfo> {
  servers.push(server);
  await new Promise<void>((done, failed) => server.once('error', failed).once('listening', done));
  return server.address() as AddressInfo;
}
afterAll(async () => {
  await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
});

const LOADED = `require('node:net').Socket.prototype[Symbol.for('re0.dev-guard')] === true`;
const OUTCOME = `const outcome = (start) => new Promise((done) => { try { const s = start(); s.on('error', (e) => done(e.code)); s.on('connect', () => done('connected')); } catch (e) { done(e.code); } });`;

describe('network', () => {
  it('refuses every kind of connection that leaves this computer', async () => {
    expect(await run(`
      ${OUTCOME}
      const net = require('net'), tls = require('tls'), http = require('http'), https = require('https'), http2 = require('http2');
      const codeOf = (e) => e.cause?.code ?? e.code;
      return [
        await outcome(() => net.connect(443, '192.0.2.1')),
        await outcome(() => net.connect({ host: '2001:db8::1', port: 443 })),
        await outcome(() => new net.Socket().connect('443', '192.0.2.1')),
        await outcome(() => tls.connect({ host: 'model.invalid', port: 443 })),
        await outcome(() => http.get('http://192.0.2.1/')),
        await outcome(() => https.get('https://model.invalid/')),
        await outcome(() => http2.connect('https://192.0.2.1')),
        await fetch('https://model.invalid/v1').catch(codeOf),
        await fetch('http://192.0.2.1/').catch(codeOf),
        await new Promise((done) => { const w = new WebSocket('wss://model.invalid'); w.onerror = () => done('error'); w.onopen = () => done('open'); }),
      ];
    `)).toEqual([...Array(9).fill('ENOOUTBOUND'), 'error']);
  });

  it('reads ports and local socket paths exactly as Node does', async () => {
    const sock = join(dir, 's');
    const { port } = await listening(createServer((s) => s.end()).listen(0, '127.0.0.1'));
    await listening(createServer((s) => s.end()).listen(sock));
    expect(await run(`
      ${OUTCOME}
      const net = require('net');
      const sock = ${JSON.stringify(sock)};
      const tcp = { address: () => ({ port: ${port} }) };
      const hex = '0x' + tcp.address().port.toString(16);
      return {
        refused: [
          await outcome(() => net.connect({ path: '', host: '192.0.2.1', port: 443 })),
          await outcome(() => net.connect({ path: null, host: '192.0.2.1', port: 443 })),
          ...(await Promise.all(['0x1bb', '443', ' 443 ', '4.43e2', '0b110111011'].map((port) => outcome(() => net.connect(port, '192.0.2.1'))))),
          await outcome(() => new net.Socket().connect('0x1bb', '192.0.2.1')),
          await outcome(() => new net.Socket().connect({ path: '', host: '192.0.2.1', port: '0x1bb' })),
        ],
        connected: [
          await outcome(() => net.connect(sock)),
          await outcome(() => net.connect({ path: sock })),
          await outcome(() => new net.Socket().connect(sock)),
          await outcome(() => net.connect(hex, '127.0.0.1')),
          await outcome(() => net.connect(tcp.address().port)),
        ],
      };
    `)).toEqual({ refused: Array(9).fill('ENOOUTBOUND'), connected: Array(5).fill('connected') });
  });

  it('refuses names, name servers and datagrams', async () => {
    expect(await run(`
      const dns = require('dns'), dgram = require('dgram'), { promisify } = require('util');
      const code = (p) => p.then(() => 'answered', (e) => e.code);
      const resolver = new dns.Resolver(), promised = new dns.promises.Resolver();
      const udp = dgram.createSocket('udp4');
      const answers = [
        await new Promise((done) => dns.lookup('model.invalid', (e) => done(e.code))),
        await code(promisify(dns.lookup)('model.invalid')),
        await code(dns.promises.lookup('model.invalid')),
        await new Promise((done) => dns.resolve4('model.invalid', (e) => done(e.code))),
        await new Promise((done) => resolver.resolveTxt('model.invalid', (e) => done(e.code))),
        await code(promised.resolveTxt('model.invalid')),
        await code((await import('node:dns/promises')).resolve('model.invalid')),
        await new Promise((done) => udp.send('x', 53, '192.0.2.1', (e) => done(e?.code))),
        await new Promise((done) => udp.connect(53, '192.0.2.1', (e) => done(e?.code))),
      ];
      udp.close();
      return answers;
    `)).toEqual(Array(9).fill('ENOOUTBOUND'));
  });

  it("runs the app's own lookup first, then connects only to this computer", async () => {
    expect(await run(`
      ${OUTCOME}
      const net = require('net');
      const port = ${(await listening(createServer((s) => s.end()).listen(0, '127.0.0.1'))).port};
      const own = (answer) => (host, options, cb) => (answer instanceof Error ? cb(answer) : cb(null, options.all ? answer : answer[0].address, 4));
      const at = (address) => [{ address, family: 4 }];
      return [
        await outcome(() => net.connect({ host: 'app.invalid', port, lookup: own(Object.assign(new Error(), { code: 'EOWN' })) })),
        await outcome(() => net.connect({ host: 'app.invalid', port, lookup: own(at('192.0.2.1')) })),
        await outcome(() => net.connect({ host: 'app.invalid', port, autoSelectFamily: true, lookup: own([...at('127.0.0.1'), ...at('192.0.2.1')]) })),
        await outcome(() => net.connect({ host: 'localhost', port, lookup: own(at('192.0.2.1')) })),
        await outcome(() => net.connect({ host: 'app.invalid', port, lookup: own(at('127.0.0.1')) })),
        await outcome(() => net.connect(port, '127.0.0.1')),
      ];
    `)).toEqual(['EOWN', 'ENOOUTBOUND', 'ENOOUTBOUND', 'ENOOUTBOUND', 'connected', 'connected']);
  });

  it('allows only the font hosts, only on port 443 and only when asked; no variable adds another', async () => {
    const code = `
      const net = require('net');
      const attempt = (host, port, answer) => new Promise((done) => net.connect({ host, port, ...(answer ? { lookup: (h, o, cb) => cb(null, o.all ? [{ address: answer, family: 4 }] : answer, 4) } : {}) }).on('error', (e) => done(e.code)));
      return [await attempt('fonts.googleapis.com', 80, '192.0.2.1'), await attempt('fonts.gstatic.com.invalid', 443), await attempt('added.invalid', 443)];
    `;
    const extra = { NO_OUTBOUND_ALLOW: 'added.invalid', RE0_DEV_ALLOW: 'added.invalid' };
    expect(await run(code, { RE0_DEV_FONTS: '1', ...extra })).toEqual(Array(3).fill('ENOOUTBOUND'));
    expect(await run(`
      const net = require('net');
      return new Promise((done) => net.connect({ host: 'fonts.gstatic.com', port: 443 }).on('error', (e) => done(e.code)));
    `, extra)).toBe('ENOOUTBOUND');
  });
});

/*
 * Online mode, with a stand-in loaded under the guard: whatever the guard lets
 * through reaches the stand-in, which runs the connection's own lookup and
 * answers REACHED (or that lookup's error) without opening anything. So no
 * test here connects outside this computer.
 */
const STAND_IN = `
  const net = require('node:net');
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (options && typeof options === 'object' && options.path) return connect.apply(this, args);
    const end = (code) => process.nextTick(() => this.destroy(Object.assign(new Error(code), { code })));
    this.connecting = true;
    if (typeof options?.lookup === 'function') options.lookup(options.host, { all: true }, (error) => end(error ? error.code : 'REACHED'));
    else end('REACHED');
    return this;
  };`;

describe('online mode', () => {
  const runOnline = (code: string, env: Record<string, string>) => {
    const standIn = join(dir, 'stand-in.cjs');
    writeFileSync(standIn, STAND_IN);
    /* From a file, as runCommandsFile: one case names a command that the tests' own guard refuses to see on a command line. */
    const program = join(dir, 'online.cjs');
    writeFileSync(program, wrap(code));
    /* As Next runs under `npm run dev`; the test cases set NODE_ENV=test themselves. */
    return start([program], { PATH: process.env.PATH ?? '', NODE_ENV: 'development', NODE_OPTIONS: `--require "${standIn}" --require "${guard}"`, RE0_DEV_LOG: log, ...env });
  };
  const ATTEMPTS = `
    const net = require('net');
    const own = (address) => (h, o, cb) => cb(null, o.all ? [{ address, family: net.isIP(address) }] : address, net.isIP(address));
    const attempt = (host, port, answer) => new Promise((done) => net.connect({ host, port, ...(answer ? { lookup: own(answer) } : {}) }).on('error', (e) => done(e.code)));
  `;
  const HOSTS = ['oauth2.googleapis.com', 'www.googleapis.com', 'github.com', 'api.github.com', 'raw.githubusercontent.com', 'ai-gateway.vercel.sh', 'sandbox-api.paddle.com', 'api.firecrawl.dev'];

  it('opens its listed hosts on port 443, and nothing else by name', async () => {
    const code = `${ATTEMPTS} return Promise.all(${JSON.stringify(HOSTS)}.map((host) => attempt(host, 443)).concat([
      attempt('api.github.com', 80), attempt('api.paddle.com', 443), attempt('accounts.google.com', 443), attempt('example.com', 443),
      attempt('github.com.invalid', 443), attempt('8.8.8.8', 443), attempt('2001:4860:4860::8888', 443), attempt('fonts.gstatic.com', 443),
    ]));`;
    expect(await runOnline(code, { RE0_DEV_ONLINE: '1' })).toEqual([...HOSTS.map(() => 'REACHED'), ...Array(8).fill('ENOOUTBOUND')]);
    /* Without it, or with anything but 1, none. */
    for (const value of [undefined, 'true', '0']) {
      expect(await runOnline(code, value === undefined ? {} : { RE0_DEV_ONLINE: value })).toEqual(Array(HOSTS.length + 8).fill('ENOOUTBOUND'));
    }
    /* Nor in a test or CI process, even when it got the variable from somewhere. */
    const testing: Record<string, string>[] = [{ VITEST: 'true' }, { NODE_ENV: 'test' }, { CI: 'true' }, { VITEST: '' }];
    for (const variables of testing) {
      expect(await runOnline(code, { RE0_DEV_ONLINE: '1', ...variables })).toEqual(Array(HOSTS.length + 8).fill('ENOOUTBOUND'));
    }
  });

  it('is opened only by `npm run dev` itself, never by tests, other commands or the shell', async () => {
    const environment = await import(/* @vite-ignore */ pathToFileURL(resolve('scripts/dev/environment.mjs')).href);
    /* A variable in the shell does not reach anything these commands start. */
    expect(environment.shellEnv({ RE0_DEV_ONLINE: '1', PATH: '/bin' })).toEqual({ PATH: '/bin' });
    expect(environment.guardedEnv({ fonts: true }).RE0_DEV_ONLINE).toBeUndefined();
    expect(environment.guardedEnv({ online: true }).RE0_DEV_ONLINE).toBe('1');
    /* Only start.mjs asks the launcher for it; the test launcher and every other command do not. */
    const files = execFileSync('git', ['ls-files', 'scripts', 'tests', 'package.json', '.github', '.claude'], { encoding: 'utf8' }).trim().split('\n');
    const asking = files.filter((file) => !file.endsWith('.test.ts') && /online: true|RE0_DEV_ONLINE/.test(readFileSync(file, 'utf8')));
    expect(asking.sort()).toEqual(['scripts/dev/environment.mjs', 'scripts/dev/guard.cjs', 'scripts/dev/start.mjs']);
    expect(readFileSync('scripts/dev/start.mjs', 'utf8')).toMatch(/launch\(LOCAL, process\.argv\.slice\(2\), undefined, \{ online: true \}\)/);
    expect(readFileSync('tests/fixtures/dev-launcher.mjs', 'utf8')).toMatch(/return launch\(target, rest\);/);
  });

  it('opens public addresses on port 443 only to connections that look them up and check them', async () => {
    const code = `${ATTEMPTS} return [
      await attempt('page.invalid', 443, '93.184.215.14'),
      await attempt('page.invalid', 443, '2606:2800:21f:cb07:6820:80da:af6b:8b2c'),
      await attempt('page.invalid', 80, '93.184.215.14'),
      ...(await Promise.all(['10.0.0.1', '172.16.0.1', '192.168.1.1', '100.64.0.1', '169.254.169.254', '0.0.0.0', '192.0.2.1', '224.0.0.1', '::ffff:10.0.0.1', '::ffff:a00:1', 'fd00::1', 'fe80::1', '::', '64:ff9b::a00:1', '2002:a00:1::1'].map((answer) => attempt('page.invalid', 443, answer)))),
    ];`;
    expect(await runOnline(code, { RE0_DEV_ONLINE: '1' })).toEqual(['REACHED', 'REACHED', ...Array(16).fill('ENOOUTBOUND')]);
    expect(await runOnline(code, {})).toEqual(Array(18).fill('ENOOUTBOUND'));
  });

  it('still refuses name servers, datagrams and the files and commands of saved sign-ins', async () => {
    expect(await runOnline(`
      const dns = require('dns'), dgram = require('dgram'), fs = require('fs'), { execFileSync } = require('child_process');
      const udp = dgram.createSocket('udp4');
      const answers = [
        await new Promise((done) => dns.resolve4('page.invalid', (e) => done(e.code))),
        await new Promise((done) => udp.send('x', 53, '192.0.2.1', (e) => done(e?.code))),
        (() => { try { return fs.readFileSync('.env.local', 'utf8'); } catch (e) { return e.code; } })(),
        (() => { try { return execFileSync('vercel', ['whoami']); } catch (e) { return e.code; } })(),
      ];
      udp.close();
      return answers;
    `, { RE0_DEV_ONLINE: '1' })).toEqual(['ENOOUTBOUND', 'ENOOUTBOUND', 'ENOENT', 'ENOOUTBOUND']);
  });
});

/** Every file function a program could use on `file`: what each answered. */
const USES = `
  const fs = require('fs'), path = require('path'), url = require('url'), { promisify } = require('util');
  const esm = await import('node:fs'), esmPromises = await import('node:fs/promises');
  const sync = (f) => { try { return f() === undefined ? 'nothing' : 'done'; } catch (e) { return e.code; } };
  const code = (p) => p.then(() => 'done', (e) => e.code);
  const uses = async (file) => [
    sync(() => fs.readFileSync(file)), sync(() => esm.readFileSync(file)), sync(() => fs.openSync(file)), sync(() => fs.statSync(file)), sync(() => fs.lstatSync(file)),
    sync(() => fs.accessSync(file)), sync(() => fs.realpathSync(file)), sync(() => fs.realpathSync.native(file)), sync(() => fs.readdirSync(file)), sync(() => fs.opendirSync(file)),
    sync(() => fs.writeFileSync(file, '{}')), sync(() => fs.appendFileSync(file, 'x')), sync(() => fs.truncateSync(file)), sync(() => fs.chmodSync(file, 0o600)), sync(() => fs.utimesSync(file, 1, 1)),
    sync(() => fs.copyFileSync(file, 'taken')), sync(() => fs.cpSync(file, 'taken', { recursive: true })), sync(() => fs.linkSync(file, 'taken')), sync(() => fs.symlinkSync(path.resolve(String(file)), 'taken')),
    sync(() => fs.renameSync(file, 'taken')), sync(() => fs.renameSync('plain', file)), sync(() => fs.copyFileSync('plain', file)), sync(() => fs.rmSync(file, { recursive: true })), sync(() => fs.unlinkSync(file)),
    await code(fs.promises.readFile(file)), await code(esmPromises.readFile(file)), await code(fs.promises.open(file)), await code(fs.promises.stat(file)), await code(fs.promises.writeFile(file, '{}')),
    await code(fs.promises.cp(file, 'taken', { recursive: true })), await code(fs.promises.rm(file, { recursive: true })), await code(fs.openAsBlob(file)),
    await code(promisify(fs.readFile)(file)), await code(promisify(fs.stat)(file)),
    ...(await Promise.all(['readFile', 'stat', 'unlink', 'open'].map((name) => new Promise((done) => fs[name](file, (e) => done(e ? e.code : 'done')))))),
    await new Promise((done) => fs.createReadStream(file).on('error', (e) => done(e.code)).on('open', () => done('done'))),
    await new Promise((done) => fs.createWriteStream(file, { flags: 'r+' }).on('error', (e) => done(e.code)).on('open', () => done('done'))),
    fs.existsSync(file) ? 'done' : 'ENOENT', (await promisify(fs.exists)(file)) ? 'done' : 'ENOENT',
    fs.statSync(file, { throwIfNoEntry: false }) === undefined ? 'ENOENT' : 'done',
  ];
`;

describe('files', () => {
  const now = () => FILES.map((file) => readFileSync(join(dir, file), 'utf8'));

  it('hides and protects .env files and project links, in every way to use them', async () => {
    writeFileSync(join(dir, 'plain'), 'plain');
    expect(await run(`
      ${USES}
      const results = [];
      for (const name of ${JSON.stringify(FILES)}) results.push(...(await uses(name)), ...(await uses(path.resolve(name))), ...(await uses(url.pathToFileURL(path.resolve(name)))), ...(await uses(Buffer.from(name))));
      results.push(sync(() => process.loadEnvFile()), sync(() => process.loadEnvFile('.env.local')));
      return [...new Set(results)];
    `)).toEqual(['ENOENT']);
    expect(now()).toEqual(FILES.map(() => 'FAKE_7d1c=kept'));
    expect(readFileSync(join(dir, 'plain'), 'utf8')).toBe('plain');
    expect(readdirSync(dir)).not.toContain('taken');
  });

  it('sees through links, relative paths and a working folder inside', async () => {
    symlinkSync(join(dir, '.vercel'), join(dir, 'folder-link'));
    symlinkSync(join(dir, '.env.local'), join(dir, 'file-link'));
    symlinkSync('file-link', join(dir, 'second-link'));
    expect(await run(`
      const fs = require('fs');
      const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return e.code; } };
      const write = (file) => { try { fs.writeFileSync(file, '{}'); return 'done'; } catch (e) { return e.code; } };
      const results = [];
      for (const file of ['folder-link/project.json', 'file-link', 'second-link', 'home/../.vercel/project.json', './home/../file-link']) results.push(read(file), write(file));
      results.push(write('folder-link/new.json'));
      process.chdir('home'); results.push(read('../folder-link/project.json'));
      return results;
    `)).toEqual(Array(12).fill('ENOENT'));
    expect(now()).toEqual(FILES.map(() => 'FAKE_7d1c=kept'));
    expect(readdirSync(join(dir, '.vercel'))).toEqual(['project.json']);
  });

  it('does not move, copy or remove a folder above them', async () => {
    expect(await run(`
      const fs = require('fs');
      const sync = (f) => { try { f(); return 'done'; } catch (e) { return e.code; } };
      return [
        sync(() => fs.cpSync('.', '../taken', { recursive: true })), sync(() => fs.renameSync('../' + require('path').basename(process.cwd()), '../taken')), sync(() => fs.rmSync('.', { recursive: true })),
        sync(() => fs.rmSync(process.env.HOME, { recursive: true })), await fs.promises.rm(process.env.HOME, { recursive: true }).catch((e) => e.code),
      ];
    `)).toEqual(Array(5).fill('ENOENT'));
    expect(now()).toEqual(FILES.map(() => 'FAKE_7d1c=kept'));
    expect(readdirSync(dir)).toContain('home');
  });

  it("hides the folders of other tools' saved sign-ins by name, on every platform, and gives programs no place to find them", async () => {
    /* Not even made-up folders are needed: without the guard these would make them. */
    const folders = ['com.vercel.cli', 'COM.vercel.token', '.now', 'Library/Application Support/now', '.local/share/now', '.config/now', 'AppData/Roaming/now', 'AppData/Local/xdg.data/now'];
    expect(await run(`
      const fs = require('fs');
      const cp = require('child_process');
      const sync = (f) => { try { f(); return 'done'; } catch (e) { return e.code; } };
      const child = JSON.parse(cp.execFileSync(process.execPath, ['-p', 'JSON.stringify([process.env.XDG_DATA_HOME, process.env.XDG_CONFIG_HOME])'], { env: {} }));
      return [...${JSON.stringify(folders)}.flatMap((name) => ['home/' + name, process.env.HOME + '/' + name].map((folder) => sync(() => fs.mkdirSync(folder, { recursive: true })))), ...child, process.env.XDG_DATA_HOME];
    `, { XDG_DATA_HOME: join(dir, 'home') })).toEqual([...Array(folders.length * 2).fill('ENOENT'), '/dev/null/re0-no-data', '/dev/null/re0-no-config', '/dev/null/re0-no-data']);
    expect(readdirSync(join(dir, 'home'))).toEqual([]);
  });

  it('leaves other files alone, whatever is written to them', async () => {
    /* Each would be hidden as a path. Only real paths are looked at, never contents or options. */
    const contents = ['.env', '/a/.env.local', '/a/.vercel/project.json', '/a/com.vercel.cli/auth.json', 'com.vercel.token', '/a/.now/auth.json', '.config/now', 'C:\\AppData\\Roaming\\now\\x'];
    expect(await run(`
      const fs = require('fs'), { promisify } = require('util'), { pipeline } = require('stream/promises');
      const answers = [];
      for (const text of ${JSON.stringify(contents)}) {
        const same = (file) => answers.push(fs.readFileSync(file, 'utf8') === text);
        fs.writeFileSync('written', text); same('written');
        fs.writeFileSync('written', Buffer.from(text)); same('written');
        fs.writeFileSync('written', ''); fs.appendFileSync('written', text); same('written');
        await fs.promises.writeFile('written', text); same('written');
        await fs.promises.writeFile('written', ''); await fs.promises.appendFile('written', text); same('written');
        await promisify(fs.writeFile)('written', text); same('written');
        await new Promise((done, failed) => fs.writeFile('written', text, (e) => (e ? failed(e) : done()))); same('written');
        await pipeline([text], fs.createWriteStream('written')); same('written');
      }
      fs.rmSync('written');
      return [answers.length, answers.every(Boolean)];
    `)).toEqual([contents.length * 8, true]);
  });

  it('leaves ordinary folders and links alone', async () => {
    expect(await run(`
      const fs = require('fs');
      fs.mkdirSync('now'); fs.writeFileSync('now/environment.txt', 'ok'); fs.symlinkSync('now/environment.txt', 'ordinary');
      fs.cpSync('now', 'copied', { recursive: true });
      const answers = [fs.readFileSync('ordinary', 'utf8'), fs.existsSync('copied/environment.txt'), fs.existsSync('nothing'), fs.statSync('nothing', { throwIfNoEntry: false }) === undefined, fs.realpathSync.native('now') === fs.realpathSync('now')];
      fs.rmSync('copied', { recursive: true });
      return answers;
    `)).toEqual(['ok', true, false, true, true]);
  });
});

describe('child processes and worker threads', () => {
  it('loads in all of them, whatever environment or options they are given', async () => {
    expect(await run(`
      const cp = require('child_process'), { Worker, SHARE_ENV } = require('worker_threads');
      const CODE = ${JSON.stringify(`process.stdout.write(String(${LOADED}))`)};
      const args = ['-e', CODE], node = process.execPath;
      require('fs').writeFileSync('forked.cjs', 'process.send(' + ${JSON.stringify(LOADED)} + ')');
      const worker = (options) => new Promise((done) => new Worker(${JSON.stringify(`require('node:worker_threads').parentPort.postMessage(${LOADED})`)}, { eval: true, ...options }).on('message', done).on('error', (e) => done(e.code)));
      const async = (start) => new Promise((done) => start((error, stdout) => done(stdout)));
      return [
        ...[{}, { env: {} }, { execArgv: [] }, { env: {}, execArgv: [] }, { env: SHARE_ENV, execArgv: [] }].map(worker),
        async((cb) => cp.execFile(node, args, { env: {} }, cb)),
        async((cb) => cp.execFile(node, args, { env: { NODE_OPTIONS: '--no-warnings' } }, cb)),
        async((cb) => cp.exec('"$N" -e "$C"', { env: { N: node, C: CODE } }, cb)),
        new Promise((done) => cp.fork('forked.cjs', [], { env: {}, execArgv: [] }).on('message', done)),
        cp.execFileSync(node, args, { env: {} }).toString(),
        cp.spawnSync(node, args, { env: {} }).stdout.toString(),
        cp.spawnSync(node, { env: {}, input: CODE }).stdout.toString(),
        cp.execSync('"$N" -e "$C"', { env: { N: node, C: CODE } }).toString(),
      ].reduce(async (all, one) => [...(await all), String(await one)], []);
    `)).toEqual(Array(13).fill('true'));
  });

  it("does not start a command that uses another tool's saved sign-in, however it is started", async () => {
    /*
     * Harmless programs under these names: each would only leave a file. The
     * PATH has nothing else with these names, and no real package runner, so
     * a guard that failed here could not start or download a real one. That
     * is checked first, by looking only; if it is not so, nothing is started.
     */
    const NAMES = ['vercel', 'vc', 'now', 'npx', 'pnpm'];
    const SYSTEM = ['/usr/bin', '/bin'];
    const bin = join(dir, 'bin');
    const control = join(dir, 'control');
    const fake = (folder: string, name: string, marker: string) => writeFileSync(join(folder, name), `#!/bin/sh\ntouch ${JSON.stringify(join(dir, marker))}\n`, { mode: 0o755 });
    mkdirSync(bin);
    mkdirSync(control);
    for (const name of NAMES) fake(bin, name, 'started');
    fake(control, 'vercel', 'control-started');
    symlinkSync('vercel', join(bin, 'other-name'));
    const path = [bin, ...SYSTEM].join(':');

    for (const name of NAMES) expect(path.split(':').map((folder) => join(folder, name)).find((file) => existsSync(file))).toBe(join(bin, name));
    expect(SYSTEM.flatMap((folder) => [...NAMES, 'vercel.cmd'].map((name) => join(folder, name))).filter((file) => existsSync(file))).toEqual([]);
    expect(existsSync('/x')).toBe(false);

    /* Without the guard, in the same setup, a command like these does start. */
    expect(await runCommandsFile(`
      const result = require('child_process').spawnSync(${JSON.stringify(join(control, 'vercel'))});
      return [${LOADED}, result.status];
    `, path, { guarded: false })).toEqual([false, 0]);
    expect(existsSync(join(dir, 'control-started'))).toBe(true);
    expect(existsSync(join(dir, 'started'))).toBe(false);

    const { loaded, results, ordinary } = (await runCommandsFile(`
      const loaded = ${LOADED};
      if (!loaded) return { loaded, results: [], ordinary: '' };
      const cp = require('child_process'), { promisify } = require('util'), bin = ${JSON.stringify(`${bin}/`)};
      const starts = [
        () => cp.spawn('vercel', ['whoami']), () => cp.spawn(bin + 'vc'), () => cp.spawn('now'), () => cp.spawn('other-name'), () => cp.spawn(bin + 'other-name'), () => cp.execFile('vercel', () => {}),
        () => cp.exec('vercel whoami', () => {}), () => cp.exec('cd / && vc whoami', () => {}), () => cp.spawn('A=1 vercel', { shell: true }), () => cp.exec('echo "$(vercel)"', () => {}),
        () => cp.spawnSync('vercel'), () => cp.spawnSync('sh', ['-c', 'exec vercel']), () => cp.execFileSync(bin + 'vercel'), () => cp.execSync('true; vercel'), () => cp.execSync(bin + 'vc'),
        () => cp.spawn('npx', ['--yes', 'vercel@latest', 'whoami']), () => cp.spawn('pnpm', ['dlx', 'vercel']), () => cp.spawn(process.execPath, ['/x/node_modules/vercel/dist/index.js']),
        () => cp.fork('/x/dist/vc.js'), () => cp.spawn('env', ['vercel']), () => cp.spawn('vercel.cmd', [], { env: { PATH: ${JSON.stringify(bin)} } }),
      ];
      const results = starts.map((start) => { try { start(); return 'started'; } catch (e) { return e.code; } });
      for (const start of [() => promisify(cp.execFile)('vercel'), () => promisify(cp.exec)('vercel')]) results.push(await (async () => start())().then(() => 'started', (e) => e.code));
      return { loaded, results, ordinary: cp.execFileSync('echo', ['a vercelish word']).toString().trim() };
    `, path, { guarded: true })) as { loaded: boolean; results: string[]; ordinary: string };
    expect(loaded).toBe(true);
    expect(results).toEqual(Array(23).fill('ENOOUTBOUND'));
    expect(ordinary).toBe('a vercelish word');
    expect(existsSync(join(dir, 'started'))).toBe(false);
  });

  it('logs hosts and paths, without queries or values', async () => {
    await run(`await fetch('https://logged.invalid/path?key=FAKE_7d1c', { method: 'POST', body: 'FAKE_7d1c' }).catch(() => {}); return null;`);
    const lines = readFileSync(log, 'utf8');
    expect(lines).toMatch(/ fetch POST logged\.invalid\/path\n/);
    expect(lines).toMatch(/ refused logged\.invalid:443\n/);
    expect(lines).toMatch(/ loaded main /);
    expect(lines).not.toContain('FAKE_7d1c');
  });
});
