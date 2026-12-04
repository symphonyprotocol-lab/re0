import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

interface Secret {
  value: string;
  bytes: Buffer;
}
interface Settings {
  readSecret(directory: string, name: string, re0Env: string): Secret;
  passOn(name: string, secret: Secret, env: Record<string, string | undefined>): void;
  Refused: new (reason: string) => Error;
  checkDatabase(name: string, value: string): void;
  checkPaddle(re0Env: string, value: string | undefined): void;
  withoutVercelSignIn(directory: string, env: Record<string, string | undefined>): void;
}
/* The entrypoint's own checks, loaded rather than started. */
const path: string = pathToFileURL('deploy/docker/settings.mjs').href;
const { Refused, checkDatabase, checkPaddle, passOn, readSecret, withoutVercelSignIn } = (await import(/* @vite-ignore */ path)) as Settings;

const MARK = 'zq9fake';
function refusal(check: () => void): string {
  try {
    check();
  } catch (error) {
    expect(error).toBeInstanceOf(Refused);
    const { message } = error as Error;
    expect(message).not.toContain(MARK);
    return message;
  }
  return 'accepted';
}
const database = (value: string) => refusal(() => checkDatabase('DATABASE_URL', value));
const BASE = `postgres://re0_app:${MARK}@postgres:5432/re0`;

describe('container settings: the database address', () => {
  it.each([BASE, `${BASE}?sslmode=disable`, `${BASE}?sslmode=verify-full`, BASE.replace('postgres:', 'postgresql:'), BASE.replace(MARK, 'a%2Fb%3Fc%23d')])('takes %s', (value) => {
    expect(database(value)).toBe('accepted');
  });

  it.each(['host', 'hostaddr', 'port', 'user', 'password', 'dbname', 'database', 'options', 'sslcert', 'sslrootcert', 'HOST', 'SSLMODE', 'channel_binding', ''])('refuses %j in the query, which a driver might use instead', (key) => {
    for (const query of [`${key}=${MARK}.example.com`, `sslmode=disable&${key}=${MARK}`, `${key}=`]) {
      if (key === '' && query === '=') continue;
      expect([query, database(`${BASE}?${query}`)]).toEqual([query, expect.stringContaining('one setting, sslmode')]);
    }
  });

  it('refuses a host that only looks like its own, spelled out or not', () => {
    for (const host of ['db.example.com', 'postgres.example.com', 'postgres,db.example.com', '%70ostgres', 'POSTGRES', '', '127.0.0.1', '%2Fvar%2Frun']) {
      expect([host, database(`postgres://re0_app:${MARK}@${host}:5432/re0`)]).toEqual([host, expect.stringMatching(/on the host "postgres"|is not a connection string/)]);
    }
    expect(database(`postgres://postgres@${MARK}.example.com/re0`)).not.toBe('accepted');
  });

  it('refuses a repeated or unknown sslmode, a fragment, and anything missing', () => {
    expect(database(`${BASE}?sslmode=disable&sslmode=disable`)).toContain('one setting, sslmode');
    for (const mode of ['', 'prefer', 'allow', 'no-verify', 'Disable', 'disable ']) expect([mode, database(`${BASE}?sslmode=${encodeURIComponent(mode)}`)]).toEqual([mode, expect.stringContaining('an sslmode')]);
    for (const end of ['#', '#x', '?sslmode=disable#host=x']) expect([end, database(`${BASE}${end}`)]).toEqual([end, expect.stringContaining('"#"')]);
    for (const value of ['postgres://postgres:5432/re0', `postgres://re0_app@postgres/re0`, `postgres://:${MARK}@postgres/re0`, `postgres://re0_app:${MARK}@postgres`, `postgres://re0_app:${MARK}@postgres/`, `postgres://re0_app:${MARK}@postgres/a/b`]) {
      expect([value, database(value)]).toEqual([value, expect.stringContaining('user, password and database')]);
    }
    for (const value of [MARK, `https://re0:${MARK}@postgres/re0`, '']) expect(database(value)).not.toBe('accepted');
  });
});

describe('container settings: payments', () => {
  const paddle = (re0Env: string, value: string | undefined) => refusal(() => checkPaddle(re0Env, value));

  it('are one of two exact words, and only the sandbox in test', () => {
    expect(paddle('production', 'production')).toBe('accepted');
    expect(paddle('production', 'sandbox')).toBe('accepted');
    expect(paddle('test', 'sandbox')).toBe('accepted');
    for (const value of [undefined, '', 'Sandbox', 'SANDBOX', 'prod', 'live', ' production', 'production ', 'sandbox\n']) {
      expect([value, paddle('production', value)]).toEqual([value, expect.stringContaining('exactly "production" or "sandbox"')]);
      expect([value, paddle('test', value)]).toEqual([value, expect.stringContaining('must be "sandbox"')]);
    }
    expect(paddle('test', 'production')).toContain('must be "sandbox"');
  });
});

describe('container settings: the Vercel sign-in', () => {
  it('is nowhere to be found: no linked project here or above, and no home to keep one in', () => {
    const root = mkdtempSync(join(tmpdir(), 're0-signin-'));
    try {
      const app = join(root, 'a', 'b');
      mkdirSync(app, { recursive: true });
      const env: Record<string, string | undefined> = { HOME: root, XDG_DATA_HOME: root, OTHER: 'kept' };
      expect(refusal(() => withoutVercelSignIn(app, env))).toBe('accepted');
      expect(env).toEqual({ HOME: '/nonexistent', XDG_DATA_HOME: '/nonexistent', OTHER: 'kept' });
      for (const at of [app, join(root, 'a'), root]) {
        mkdirSync(join(at, '.vercel'));
        expect(refusal(() => withoutVercelSignIn(app, {}))).toContain('a .vercel directory here or above');
        rmSync(join(at, '.vercel'), { recursive: true });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('container settings: secrets', () => {
  const KEYS = ['CREDENTIAL_ENCRYPTION_KEY', 'SESSION_SIGNING_SECRET'];
  const KEY = `${MARK}-key-0123456789abcdef0123456789`;
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 're0-secrets-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function read(name: string, content: string | Buffer, re0Env = 'production') {
    writeFileSync(join(root, name), content);
    const env: Record<string, string | undefined> = {};
    const result = refusal(() => passOn(name, readSecret(root, name, re0Env), env));
    return { result, given: env[name] };
  }

  it.each(['', '\n', '\n\n\n', '\r\n', ' ', '\t ', '\uFEFF', 'é e\u0301 密钥', '$HOME`id`"\'\\'])('keeps every byte of a key that ends with %j', (end) => {
    for (const name of KEYS) {
      for (const value of [`${KEY}${end}`, `${end}${KEY}`, `${end}${KEY}${end}${KEY}${end}`]) {
        const { result, given } = read(name, value);
        expect(result).toBe('accepted');
        expect(Buffer.from(given!, 'utf8').equals(Buffer.from(value, 'utf8'))).toBe(true);
      }
    }
  });

  it('refuses a key it cannot keep, or that is no key', () => {
    for (const name of KEYS) {
      for (const [content, reason] of [['', 'is empty'], [' \n'.repeat(40), 'is empty'], [MARK, 'at least 32'], [`${KEY}\0`, 'NUL'], [Buffer.concat([Buffer.from(KEY), Buffer.from([0xff])]), 'UTF-8'], [MARK.repeat(10_000), 'too large']] as const) {
        expect(read(name, content)).toEqual({ result: expect.stringContaining(reason), given: undefined });
      }
    }
  });

  it('compares what it set with the file, and refuses any difference', () => {
    const secret = { value: KEY, bytes: Buffer.from(KEY) };
    expect(refusal(() => passOn(KEYS[0]!, secret, {}))).toBe('accepted');
    /* An environment that changes what it is given, and bytes that differ by one at the end. */
    const trims = new Proxy<Record<string, string | undefined>>({}, { set: (target, name, value: string) => Reflect.set(target, name, value.trim()) });
    expect(refusal(() => passOn(KEYS[0]!, { value: `${KEY}\n`, bytes: Buffer.from(`${KEY}\n`) }, trims))).toContain('cannot be passed on exactly');
    for (const bytes of [Buffer.from(`${KEY}\n`), Buffer.from(KEY.slice(0, -1)), Buffer.from(KEY.replace('0', '1'))]) {
      expect(refusal(() => passOn(KEYS[0]!, { value: KEY, bytes }, {}))).toContain('cannot be passed on exactly');
    }
  });

  it('refuses a missing, unreadable or linked key', () => {
    const missing = () => refusal(() => readSecret(root, KEYS[0]!, 'production'));
    expect(missing()).toContain('cannot be read');
    writeFileSync(join(root, KEYS[0]!), KEY);
    chmodSync(join(root, KEYS[0]!), 0o000);
    expect(missing()).toContain('cannot be read');
    rmSync(join(root, KEYS[0]!));
    writeFileSync(join(root, 'other'), KEY);
    symlinkSync(join(root, 'other'), join(root, KEYS[0]!));
    expect(missing()).toContain('not a regular file');
    rmSync(join(root, KEYS[0]!));
    mkdirSync(join(root, KEYS[0]!));
    expect(missing()).toContain('not a regular file');
  });

  it('keeps test keys and all others apart', () => {
    for (const name of KEYS) {
      const fake = `fake-test-only-${KEY}`;
      expect(read(name, fake, 'test').result).toBe('accepted');
      expect(read(name, KEY, 'test').result).toContain('must start with "fake-test-only-"');
      expect(read(name, fake, 'production').result).toContain("a test deployment's");
      expect(read(name, ` ${fake}`, 'test').result).toContain('must start with');
    }
  });

  it('refuses a line break or a space at the end of any other secret', () => {
    for (const end of ['\n', '\r\n', ' ', '\t', '\0']) expect(read('CRON_SECRET', `${MARK}${end}`)).toEqual({ result: expect.stringContaining('CRON_SECRET has a line break'), given: undefined });
    expect(read('CRON_SECRET', `${MARK} with $HOME and é`).given).toBe(`${MARK} with $HOME and é`);
  });
});
