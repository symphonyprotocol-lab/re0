import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* scripts/dev/online.mjs: what `npm run dev` takes from .env.local, and what it refuses. Every value is made up. */

const load = () => import(/* @vite-ignore */ pathToFileURL(resolve('scripts/dev/online.mjs')).href);

let dir = '';
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 're0 online ')));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const stopped = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('it did not stop');
};

const TARGET = { port: 3000 };
const KEYS = {
  GOOGLE_OAUTH_CLIENT_ID: 'madeup-google-id',
  GOOGLE_OAUTH_CLIENT_SECRET: 'madeup-google-secret',
  GITHUB_OAUTH_CLIENT_ID: 'madeup-github-id',
  GITHUB_OAUTH_CLIENT_SECRET: 'madeup-github-secret',
  AI_GATEWAY_API_KEY: 'madeup-gateway-key',
  FIRECRAWL_API_KEY: 'madeup-firecrawl-key',
  PADDLE_ENVIRONMENT: 'sandbox',
  PADDLE_API_KEY: 'pdl_sdbx_apikey_madeup',
  PADDLE_CLIENT_TOKEN: 'test_madeup',
  PADDLE_WEBHOOK_SECRET: 'madeup-webhook-secret',
  PADDLE_PLAN_PRICE_ID: 'pri_madeup',
  PADDLE_PACK_PRICE_ID: 'pri_madeup2',
};

/** Not one of these may ever come from .env.local. */
const NEVER = ['DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'DB_DRIVER', 'POSTGRES_URL', 'POSTGRES_PASSWORD', 'PGHOST', 'PGPASSWORD', 'BLOB_READ_WRITE_TOKEN', 'STORAGE_DRIVER', 'S3_ENDPOINT', 'S3_SECRET_ACCESS_KEY', 'AUTH_SECRET', 'ADMIN_SECRET_KEY', 'VERCEL_OIDC_TOKEN', 'LLM_BASE_URL', 'FIRECRAWL_BASE_URL', 'NODE_OPTIONS', 'RE0_DEV_ONLINE'];

describe('reading .env.local', () => {
  const TEXT = [
    '# a comment',
    ...NEVER.map((name) => `${name}=madeup-never`),
    'export GOOGLE_OAUTH_CLIENT_ID=madeup-google-id',
    "GOOGLE_OAUTH_CLIENT_SECRET='madeup google secret'",
    'GITHUB_OAUTH_CLIENT_ID="madeup\\ngithub" # comment',
    'AI_GATEWAY_API_KEY = madeup-old',
    'AI_GATEWAY_API_KEY=madeup-new',
    'PADDLE_ENVIRONMENT=sandbox # sandbox',
    'FIRECRAWL_API_KEY=',
  ].join('\n');

  it('takes the listed names only, read as Next reads them', async () => {
    const { parseListed } = await load();
    const found = parseListed(TEXT);
    expect(found).toEqual({
      GOOGLE_OAUTH_CLIENT_ID: 'madeup-google-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'madeup google secret',
      GITHUB_OAUTH_CLIENT_ID: 'madeup\ngithub',
      AI_GATEWAY_API_KEY: 'madeup-new',
      PADDLE_ENVIRONMENT: 'sandbox',
      FIRECRAWL_API_KEY: '',
    });
    /* Next's own loader, in a process of its own, reads the same values. */
    const file = join(dir, 'next');
    mkdirSync(file, { recursive: true });
    writeFileSync(join(file, '.env.local'), TEXT);
    const next = spawnSync(process.execPath, ['-e', `require('@next/env').loadEnvConfig(${JSON.stringify(file)}, true, { info() {}, error() {} }); process.stdout.write(JSON.stringify(process.env))`], {
      encoding: 'utf8',
      env: { NODE_ENV: 'development', PATH: process.env.PATH ?? '', NODE_PATH: resolve('node_modules') },
    });
    const env = JSON.parse(next.stdout) as Record<string, string>;
    for (const [name, value] of Object.entries(found)) expect([name, env[name]]).toEqual([name, value]);
  });

  it('reads the file, and gives nothing when there is none', async () => {
    const { readEnvLocal, ONLINE_VARIABLES } = await load();
    const file = join(dir, '.env.local');
    writeFileSync(file, TEXT);
    expect(Object.keys(readEnvLocal(file)).sort()).toEqual(['AI_GATEWAY_API_KEY', 'FIRECRAWL_API_KEY', 'GITHUB_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'PADDLE_ENVIRONMENT']);
    expect(readEnvLocal(join(dir, 'missing', '.env.local'))).toEqual({});
    expect(stopped(() => readEnvLocal(dir))).toContain('must be a file that belongs to you');
    for (const name of NEVER) expect(ONLINE_VARIABLES).not.toContain(name);
  });
});

describe('the checks', () => {
  it('gives the listed keys, sandbox Paddle, and says what is on', async () => {
    const { onlineEnv } = await load();
    const { env, features } = onlineEnv({ ...KEYS, APP_BASE_URL: 'http://localhost:3000/' }, TARGET);
    expect(env).toEqual(KEYS);
    expect(Object.fromEntries(features)).toEqual({
      'Google sign-in': true,
      'GitHub sign-in': true,
      'GitHub repositories (GitHub App)': false,
      'Models (AI Gateway; calls are paid)': true,
      'Document parsing (Firecrawl)': true,
      'Payments (Paddle sandbox)': true,
    });
  });

  it('starts without Paddle, and without sign-in keys, with those off', async () => {
    const { onlineEnv } = await load();
    const { env, features } = onlineEnv({ AI_GATEWAY_API_KEY: 'madeup-gateway-key', GOOGLE_OAUTH_CLIENT_ID: 'madeup-google-id' }, TARGET);
    expect(env).toEqual({ AI_GATEWAY_API_KEY: 'madeup-gateway-key', GOOGLE_OAUTH_CLIENT_ID: 'madeup-google-id' });
    expect(features.filter(([, on]: [string, boolean]) => on).map(([name]: [string]) => name)).toEqual(['Models (AI Gateway; calls are paid)']);
  });

  it('starts with no keys at all, every feature off', async () => {
    const { onlineEnv } = await load();
    const { env, features } = onlineEnv({}, TARGET);
    expect(env).toEqual({});
    expect(features.every(([, on]: [string, boolean]) => !on)).toBe(true);
  });

  it.each([
    ['another site address', { APP_BASE_URL: 'https://madeup.invalid' }, 'APP_BASE_URL in .env.local is not http://localhost:3000'],
    ['another port', { APP_BASE_URL: 'http://localhost:3001' }, 'APP_BASE_URL'],
    ['Paddle without an environment', { PADDLE_ENVIRONMENT: '' }, 'must be "sandbox"'],
    ['Paddle in production', { PADDLE_ENVIRONMENT: 'production' }, 'must be "sandbox"'],
    ['a live Paddle key', { PADDLE_API_KEY: 'pdl_live_apikey_madeup' }, 'not a sandbox key'],
    ['a Paddle key of no known kind', { PADDLE_API_KEY: 'madeup0123456789' }, 'not a sandbox key'],
    ['a live Paddle token', { PADDLE_CLIENT_TOKEN: 'live_madeup' }, 'not a sandbox token'],
    ['only a webhook secret', { PADDLE_API_KEY: '', PADDLE_CLIENT_TOKEN: '', PADDLE_ENVIRONMENT: '' }, 'must be "sandbox"'],
    ['a checkout address that is not https', { PADDLE_CHECKOUT_BASE_URL: 'http://madeup.invalid' }, 'PADDLE_CHECKOUT_BASE_URL'],
    ['a checkout address with a path', { PADDLE_CHECKOUT_BASE_URL: 'https://madeup.invalid/x' }, 'PADDLE_CHECKOUT_BASE_URL'],
    ['a value Next would expand', { GITHUB_OAUTH_CLIENT_SECRET: 'madeup$OTHER' }, 'GITHUB_OAUTH_CLIENT_SECRET in .env.local has a "$"'],
  ])('refuses %s, without printing a value', async (_name, change, message) => {
    const { onlineEnv } = await load();
    const text = stopped(() => onlineEnv({ ...KEYS, ...change }, TARGET));
    expect(text).toContain(message);
    expect(text).toMatch(/^Not started: /);
    expect(text).not.toContain('madeup');
  });
});
