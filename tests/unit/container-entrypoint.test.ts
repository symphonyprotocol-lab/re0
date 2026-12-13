import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/*
 * The real entrypoint in a copy of the image's layout, with a server.js that
 * only says what it was given, and a `pg` that answers from fake-db.json
 * (for the key check). Every secret value holds MARK, so any output that
 * repeats one is caught.
 */
const MARK = 'zq9fake';
const KEY = `${MARK}-encryption-key-0123456789abcdef`;
const TEST_KEY = `fake-test-only-${MARK}-0123456789abcdef`;
const SESSION = `${MARK}-session-secret-0123456789abcdef`;
const DATABASE = `postgres://re0_app:${MARK}@postgres:5432/re0?sslmode=disable`;

let root: string;
let secrets: string;
let encryption: string;

/* Each table's one sealed value, or `down` for a database that cannot be reached. */
const FAKE_PG = `
const fs = require('fs');
const path = require('path');
const db = () => JSON.parse(fs.readFileSync(path.join(__dirname, '../../fake-db.json'), 'utf8'));
class Client {
  async connect() { if (db().down) throw new Error('down'); }
  async query(sql) {
    const present = /to_regclass\\('public\\.(\\w+)'\\)/.exec(sql);
    if (present) return { rows: [{ present: Object.hasOwn(db(), present[1]) }] };
    const table = /from public\\.(\\w+)/.exec(sql)[1];
    return { rows: db()[table] ? [{ sealed: db()[table] }] : [] };
  }
  async end() {}
}
module.exports = { Client };
`;

function database(tables: Record<string, string> | { down: true }) {
  writeFileSync(join(root, 'fake-db.json'), JSON.stringify(tables));
}

/** Sealed as lib/infra/crypto/credentials.ts seals. */
async function sealed(key: string, salt: string, plaintext: string): Promise<string> {
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey('raw', encoder.encode(key), 'HKDF', false, ['deriveKey']);
  const aes = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(salt), info: encoder.encode('aes-gcm') }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, encoder.encode(plaintext)));
  return `${Buffer.from(iv).toString('base64url')}.${Buffer.from(body).toString('base64url')}`;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 're0-entrypoint-'));
  secrets = join(root, 'secrets');
  mkdirSync(join(root, 'deploy'));
  mkdirSync(secrets);
  encryption = join(root, 'encryption');
  mkdirSync(encryption);
  for (const file of ['entrypoint.mjs', 'settings.mjs', 'key-check.mjs', 'cron.mjs', 'drain.mjs']) copyFileSync(join('deploy/docker', file), join(root, 'deploy', file));
  writeFileSync(join(root, 'server.js'), 'require("fs").writeFileSync(__dirname + "/started.json", JSON.stringify(process.env)); console.log("server started");');
  mkdirSync(join(root, 'node_modules/pg'), { recursive: true });
  writeFileSync(join(root, 'node_modules/pg/index.js'), FAKE_PG);
  database({});
  write({ DATABASE_URL: DATABASE, SESSION_SIGNING_SECRET: SESSION });
  writeKey(KEY);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(files: Record<string, string | Buffer>) {
  for (const [name, value] of Object.entries(files)) writeFileSync(join(secrets, name), value);
}

function writeKey(value: string | Buffer) {
  writeFileSync(join(encryption, 'CREDENTIAL_ENCRYPTION_KEY'), value);
}

const SETTINGS = { RE0_ENV: 'production', APP_BASE_URL: 'https://re0.example', DB_DRIVER: 'pg', PADDLE_ENVIRONMENT: 'production' };

function environment(env: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const base = { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS, NO_OUTBOUND_LOG: process.env.NO_OUTBOUND_LOG, RE0_SECRETS_PATH: secrets, RE0_ENCRYPTION_KEY_PATH: encryption };
  return { ...base, ...SETTINGS, ...env } as unknown as NodeJS.ProcessEnv;
}

function start(args: string[], env: Record<string, string | undefined> = {}) {
  const result = spawnSync(process.execPath, [join(root, 'deploy/entrypoint.mjs'), ...args], { env: environment(env), encoding: 'utf8' });
  return { status: result.status, output: result.stdout + result.stderr };
}

function expectRefusal(result: { status: number | null; output: string }, reason: string | RegExp) {
  expect(result.output).toMatch(reason);
  expect(result.output).not.toContain(MARK);
  expect(result.output).not.toContain('server started');
  expect(result.status).toBe(78);
}

describe('container entrypoint: app', () => {
  function given(): Record<string, string> {
    return JSON.parse(readFileSync(join(root, 'started.json'), 'utf8')) as Record<string, string>;
  }

  it('gives the server each secret exactly, and prints none', () => {
    write({ CRON_SECRET: `${MARK} with $HOME, 'quotes' and é` });
    expect(start(['app'])).toEqual({ status: 0, output: 'key: no ciphertext\nserver started\n' });
    expect(given()).toMatchObject({
      DATABASE_URL: DATABASE,
      CREDENTIAL_ENCRYPTION_KEY: KEY,
      SESSION_SIGNING_SECRET: SESSION,
      CRON_SECRET: `${MARK} with $HOME, 'quotes' and é`,
    });
    /* Never under the names that win over them. */
    expect(given()).not.toHaveProperty('ADMIN_SECRET_KEY');
    expect(given()).not.toHaveProperty('AUTH_SECRET');
  });

  it.each([
    ['one newline at the end', `${KEY}\n`],
    ['several newlines at the end', `${KEY}\n\n\n`],
    ['a Windows line ending', `${KEY}\r\n`],
    ['spaces and tabs at both ends', ` \t${KEY} \t `],
    ['a line break inside', `${KEY}\n${KEY}`],
    ['a byte order mark', `\uFEFF${KEY}`],
    ['shell and quote characters', `${KEY}$HOME\`id\`"'\\`],
    ['composed and combining letters', `${KEY}é e\u0301 密钥`],
  ])('passes on a key with %s byte for byte', (_, value) => {
    writeKey(value);
    write({ SESSION_SIGNING_SECRET: value });
    expect(start(['app'])).toEqual({ status: 0, output: 'key: no ciphertext\nserver started\n' });
    for (const name of ['CREDENTIAL_ENCRYPTION_KEY', 'SESSION_SIGNING_SECRET']) {
      expect(Buffer.from(given()[name]!, 'utf8').equals(Buffer.from(value, 'utf8'))).toBe(true);
    }
  });

  it.each(['DATABASE_URL', 'SESSION_SIGNING_SECRET'])('stops without %s', (name) => {
    rmSync(join(secrets, name));
    expectRefusal(start(['app']), `missing secret: ${name}`);
  });

  it('takes the encryption key only from its own mount, alone there, and makes none', () => {
    rmSync(join(encryption, 'CREDENTIAL_ENCRYPTION_KEY'));
    expectRefusal(start(['app']), 'missing secret: CREDENTIAL_ENCRYPTION_KEY');
    expect(readdirSync(encryption)).toEqual([]);
    write({ CREDENTIAL_ENCRYPTION_KEY: KEY });
    expectRefusal(start(['app']), 'CREDENTIAL_ENCRYPTION_KEY is not a secret the app container takes');
    rmSync(join(secrets, 'CREDENTIAL_ENCRYPTION_KEY'));
    writeKey(KEY);
    writeFileSync(join(encryption, 'ADMIN_SECRET_KEY'), KEY);
    expectRefusal(start(['app']), 'something besides CREDENTIAL_ENCRYPTION_KEY');
    rmSync(encryption, { recursive: true });
    expectRefusal(start(['app']), 'missing secret: CREDENTIAL_ENCRYPTION_KEY');
  });

  it('keeps test keys and all others apart', () => {
    const test = { RE0_ENV: 'test', APP_BASE_URL: 'https://re0-test.localhost:8443', PADDLE_ENVIRONMENT: 'sandbox' };
    expectRefusal(start(['app'], test), 'must start with "fake-test-only-"');
    write({ SESSION_SIGNING_SECRET: TEST_KEY });
    expectRefusal(start(['app'], test), 'secret CREDENTIAL_ENCRYPTION_KEY must start with');
    expectRefusal(start(['app']), "secret SESSION_SIGNING_SECRET is a test deployment's");
    writeKey(TEST_KEY);
    expect(start(['app'], test).status).toBe(0);
    write({ SESSION_SIGNING_SECRET: SESSION });
    expectRefusal(start(['app']), "secret CREDENTIAL_ENCRYPTION_KEY is a test deployment's");
  });

  it('stops without the secrets directory', () => {
    rmSync(secrets, { recursive: true });
    expectRefusal(start(['app']), 'secrets directory is missing');
  });

  it.each([
    ['nothing in it', '', 'is empty'],
    ['only white space', ' \n'.repeat(40), 'is empty'],
    ['too few characters', MARK, 'at least 32 characters'],
    ['a NUL', `${KEY}\0`, 'has a NUL'],
    ['bytes that are not UTF-8', Buffer.concat([Buffer.from(KEY), Buffer.from([0xff])]), 'not valid UTF-8'],
    ['a huge value', MARK.repeat(10_000), 'too large'],
  ])('refuses a key with %s instead of changing it', (_, value, reason) => {
    writeKey(value);
    expectRefusal(start(['app']), reason);
  });

  it.each(['\n', '\r\n', ' ', '\t'])('refuses another secret that ends with %j instead of removing it', (end) => {
    write({ DATABASE_URL: `${DATABASE}${end}` });
    expectRefusal(start(['app']), 'secret DATABASE_URL has a line break, a control character, or a space');
  });

  it('refuses a link, a name the app does not take, and never repeats a file name that could be a value', () => {
    rmSync(join(secrets, 'SESSION_SIGNING_SECRET'));
    symlinkSync(join(secrets, 'DATABASE_URL'), join(secrets, 'SESSION_SIGNING_SECRET'));
    expectRefusal(start(['app']), 'not a regular file');
    write({ AUTH_SECRET: SESSION });
    expectRefusal(start(['app']), 'AUTH_SECRET is not a secret the app container takes');
    rmSync(join(secrets, 'AUTH_SECRET'));
    write({ [`${MARK}-pasted`]: 'x' });
    expectRefusal(start(['app']), 'something that is not a supported name');
  });

  it.each(['ADMIN_SECRET_KEY', 'AUTH_SECRET', 'E2E_LOGIN_SECRET', 'DATABASE_WS_PROXY', 'BLOB_READ_WRITE_TOKEN'])('refuses %s in the environment, even empty', (name) => {
    expectRefusal(start(['app'], { [name]: SESSION }), `${name} must not be set`);
    expectRefusal(start(['app'], { [name]: '' }), `${name} must not be set`);
  });

  it('refuses Vercel variables and secrets passed as environment variables', () => {
    expectRefusal(start(['app'], { VERCEL: '1' }), 'start with VERCEL');
    expectRefusal(start(['app'], { VERCEL_ENV: 'production' }), 'start with VERCEL');
    expectRefusal(start(['app'], { CREDENTIAL_ENCRYPTION_KEY: KEY }), 'must be a secret file');
    expectRefusal(start(['app'], { DATABASE_URL_UNPOOLED: DATABASE }), 'must be a secret file');
  });

  it.each([undefined, '', 'prod', 'Production', 'rehearsal', 'production '])('refuses RE0_ENV=%j', (value) => {
    expectRefusal(start(['app'], { RE0_ENV: value }), 'RE0_ENV must be');
  });

  it.each([undefined, '', 'neon'])('refuses DB_DRIVER=%j', (value) => {
    expectRefusal(start(['app'], { DB_DRIVER: value }), 'DB_DRIVER must be');
  });

  it.each([undefined, '', 're0.example', 'http://re0.example', 'https://re0.example/', 'https://re0.example/path', 'https://RE0.example', `https://user:${MARK}@re0.example`])('refuses APP_BASE_URL=%j', (value) => {
    expectRefusal(start(['app'], { APP_BASE_URL: value }), 'APP_BASE_URL');
  });

  it('takes a local address only for a test, which must use the payment sandbox', () => {
    const local = { APP_BASE_URL: 'https://re0-test.localhost:8443' };
    expectRefusal(start(['app'], local), 'not be this computer');
    writeKey(TEST_KEY);
    write({ SESSION_SIGNING_SECRET: TEST_KEY });
    expectRefusal(start(['app'], { ...local, RE0_ENV: 'test', PADDLE_ENVIRONMENT: undefined }), 'PADDLE_ENVIRONMENT');
    expectRefusal(start(['app'], { ...local, RE0_ENV: 'test', PADDLE_ENVIRONMENT: 'production' }), 'PADDLE_ENVIRONMENT');
    expect(start(['app'], { ...local, RE0_ENV: 'test', PADDLE_ENVIRONMENT: 'sandbox' }).status).toBe(0);
  });

  it.each([undefined, '', 'Sandbox', 'prod', ' production', 'sandbox ', 'live'])('refuses PADDLE_ENVIRONMENT=%j in production', (value) => {
    expectRefusal(start(['app'], { PADDLE_ENVIRONMENT: value }), 'PADDLE_ENVIRONMENT must be exactly');
  });

  it('leaves no Vercel sign-in to find', () => {
    expect(start(['app'], { HOME: root, XDG_DATA_HOME: root }).status).toBe(0);
    expect(given()).toMatchObject({ HOME: '/nonexistent', XDG_DATA_HOME: '/nonexistent' });
    mkdirSync(join(root, '.vercel'));
    expectRefusal(start(['app']), 'there is a .vercel directory');
  });

  it('refuses key files it cannot read', () => {
    chmodSync(join(encryption, 'CREDENTIAL_ENCRYPTION_KEY'), 0o000);
    expectRefusal(start(['app']), "secret CREDENTIAL_ENCRYPTION_KEY cannot be read by this container's user");
  });

  it.each([`${MARK} not an address`, `postgres://re0:${MARK}@db.example.com/re0`, `postgres://re0:${MARK}@postgres.example.com/re0`, `https://${MARK}@postgres/re0`])('refuses a database that is not the deployment\'s own', (value) => {
    write({ DATABASE_URL: value });
    expectRefusal(start(['app']), 'secret DATABASE_URL');
  });

  it('takes no command, and needs to be told what to start', () => {
    expectRefusal(start(['app', 'sh']), 'takes no command');
    expectRefusal(start([]), 'say what to start');
    expectRefusal(start(['toString']), 'say what to start');
  });
});

describe('container entrypoint: encryption key check', () => {
  const PROVIDER = 're0/provider-credential/v1';
  const GITHUB = 're0/github-connection/v1';

  it('starts the app when the key opens what is stored, and says only that', async () => {
    database({ model_config: await sealed(KEY, PROVIDER, `${MARK}-model-key`), github_connection: await sealed(KEY, GITHUB, `${MARK}-token`) });
    expect(start(['app'])).toEqual({ status: 0, output: 'key: correct\nserver started\n' });
  });

  it('refuses to start the app with another key, and prints neither key nor value', async () => {
    database({ model_config: await sealed(`${MARK}-another-key-0123456789abcdef`, PROVIDER, `${MARK}-model-key`) });
    const result = start(['app']);
    expectRefusal(result, 'key: wrong');
    expect(result.output).toContain('encryption key does not open the stored data');
  });

  it('refuses when only one kind of value does not open', async () => {
    database({ model_config: await sealed(KEY, PROVIDER, 'a'), github_connection: await sealed(`${MARK}-another-key-0123456789abcdef`, GITHUB, 'b') });
    expectRefusal(start(['app']), 'key: wrong');
  });

  it('refuses when the database cannot be read', () => {
    database({ down: true });
    expectRefusal(start(['app']), 'could not read the database');
  });

  it('check-key: one line and an exit code for each answer, and never starts the app', async () => {
    database({});
    expect(start(['check-key'])).toEqual({ status: 2, output: 'key: no ciphertext\n' });
    database({ redeem_code: await sealed(KEY, 're0/redeem-code/v1', `${MARK}-code`) });
    expect(start(['check-key'])).toEqual({ status: 0, output: 'key: correct\n' });
    writeKey(`${MARK}-another-key-0123456789abcdef`);
    expect(start(['check-key'])).toEqual({ status: 1, output: 'key: wrong\n' });
    database({ down: true });
    expect(start(['check-key'])).toEqual({ status: 3, output: 're0: the key check could not read the database\n' });
    expect(readdirSync(root)).not.toContain('started.json');
  });
});

describe('container entrypoint: cron', () => {
  beforeEach(() => {
    rmSync(secrets, { recursive: true });
    mkdirSync(secrets);
  });

  it('needs CRON_SECRET and nothing else, and no database settings', () => {
    expectRefusal(start(['cron'], { DB_DRIVER: undefined }), 'missing secret: CRON_SECRET');
    write({ DATABASE_URL: DATABASE });
    expectRefusal(start(['cron']), 'not a secret the cron container takes');
  });
});

describe('container entrypoint: migrate', () => {
  const PRINT = 'console.log(process.env.DATABASE_URL_UNPOOLED === process.env.EXPECTED, Object.keys(process.env).includes("SESSION_SIGNING_SECRET"))';

  beforeEach(() => {
    rmSync(secrets, { recursive: true });
    mkdirSync(secrets);
    write({ DATABASE_URL_UNPOOLED: DATABASE });
  });

  it('runs nothing by itself', () => {
    expectRefusal(start(['migrate']), 'no migration command was given');
  });

  it('runs the command it was given with only its own secret, and passes on its exit code', () => {
    expect(start(['migrate', process.execPath, '-e', PRINT], { EXPECTED: DATABASE })).toEqual({ status: 0, output: 'true false\n' });
    expect(start(['migrate', process.execPath, '-e', 'process.exit(7)']).status).toBe(7);
    const missing = start(['migrate', join(root, 'no-such-command')]);
    expect(missing).toEqual({ status: 127, output: 're0: the command could not be started\n' });
  });

  it('refuses the app\'s secrets, and stops without its own', () => {
    write({ SESSION_SIGNING_SECRET: SESSION });
    expectRefusal(start(['migrate', process.execPath, '-e', PRINT]), 'not a secret the migrate container takes');
    rmSync(join(secrets, 'SESSION_SIGNING_SECRET'));
    rmSync(join(secrets, 'DATABASE_URL_UNPOOLED'));
    expectRefusal(start(['migrate', process.execPath, '-e', PRINT]), 'missing secret: DATABASE_URL_UNPOOLED');
  });

  it('passes a stop signal on to the command', async () => {
    const script = 'process.on("SIGTERM", () => process.exit(9)); console.log("up"); setTimeout(() => process.exit(1), 5000)';
    const child = spawn(process.execPath, [join(root, 'deploy/entrypoint.mjs'), 'migrate', process.execPath, '-e', script], { env: environment({}), stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((resolve) => child.stdout.once('data', resolve));
    child.kill('SIGTERM');
    expect(await new Promise((resolve) => child.once('exit', resolve))).toBe(9);
  });
});
