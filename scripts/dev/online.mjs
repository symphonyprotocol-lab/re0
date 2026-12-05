/*
 * `npm run dev:online`: the few settings that real sign-in, models and
 * Paddle's sandbox need, read from this checkout's `.env.local` by name.
 * Nothing else in that file is used: not the database, the file store or
 * any other address, and no value is ever printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, StopError } from './environment.mjs';

/** The only names read. APP_BASE_URL is read only to check it. */
export const ONLINE_VARIABLES = Object.freeze([
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'GITHUB_OAUTH_CLIENT_ID',
  'GITHUB_OAUTH_CLIENT_SECRET',
  'GITHUB_APP_CLIENT_ID',
  'GITHUB_APP_CLIENT_SECRET',
  'GITHUB_APP_SLUG',
  'GITHUB_READ_TOKEN',
  'AI_GATEWAY_API_KEY',
  'FIRECRAWL_API_KEY',
  'PADDLE_ENVIRONMENT',
  'PADDLE_API_KEY',
  'PADDLE_CLIENT_TOKEN',
  'PADDLE_WEBHOOK_SECRET',
  'PADDLE_PLAN_PRICE_ID',
  'PADDLE_PACK_PRICE_ID',
  'PADDLE_CHECKOUT_BASE_URL',
  'APP_BASE_URL',
]);

const PADDLE_KEYS = ['PADDLE_API_KEY', 'PADDLE_CLIENT_TOKEN', 'PADDLE_WEBHOOK_SECRET'];

/*
 * The line rule of dotenv 16, which Next's loader uses: `NAME=value`, with
 * optional `export`, quotes and comments. In double quotes, \n and \r are
 * line breaks.
 */
const LINE = /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm;

/** The listed names a `.env` text sets; a later line wins, as in dotenv. */
export function parseListed(text) {
  const found = {};
  const lines = text.replace(/\r\n?/gm, '\n');
  for (const [, name, raw = ''] of lines.matchAll(LINE)) {
    if (!ONLINE_VARIABLES.includes(name)) continue;
    let value = raw.trim();
    const quote = value[0];
    value = value.replace(/^(['"`])([\s\S]*)\1$/gm, '$2');
    if (quote === '"') value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
    found[name] = value;
  }
  return found;
}

/** Reads `.env.local`: a file of yours, found by name only in this checkout. */
export function readEnvLocal(file = path.join(ROOT, '.env.local'), stopped = 'Not started') {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat) {
    throw new StopError(`${stopped}: online mode reads its settings from ${file}, and there is none. Only these names are read from it:\n\n  ${ONLINE_VARIABLES.join('\n  ')}`);
  }
  if (!stat.isFile() || stat.uid !== process.getuid()) throw new StopError(`${stopped}: ${file} must be a file that belongs to you.`);
  return parseListed(fs.readFileSync(file, 'utf8'));
}

const pair = (values, a, b) => Boolean(values[a]?.trim() && values[b]?.trim());

/**
 * What the site gets in online mode, with the checks that must pass first.
 * Messages name variables, never their values.
 */
export function onlineEnv(values, target, stopped = 'Not started') {
  const site = `http://localhost:${target.port}`;
  const get = (name) => values[name]?.trim() ?? '';
  const refuse = (why) => {
    throw new StopError(`${stopped}: ${why}`);
  };

  for (const name of ONLINE_VARIABLES) {
    /* Next would expand it from other variables; here it would be taken as written. */
    if (get(name).includes('$')) refuse(`${name} in .env.local has a "$" in it, which online mode does not read. Write the value out in full.`);
  }

  const base = get('APP_BASE_URL');
  if (base && base.replace(/\/+$/, '') !== site) {
    refuse(`APP_BASE_URL in .env.local is not ${site}. Online mode runs the site there, and sign-in sends people back to it. Remove APP_BASE_URL or set it to ${site}; for a Paddle checkout tunnel, use PADDLE_CHECKOUT_BASE_URL.`);
  }

  if (!get('AI_GATEWAY_API_KEY')) refuse('AI_GATEWAY_API_KEY is not set in .env.local. Online mode needs it for models, and does not use any saved Vercel sign-in instead.');

  const paddle = PADDLE_KEYS.some((name) => get(name));
  if (paddle) {
    if (get('PADDLE_ENVIRONMENT') !== 'sandbox') refuse('PADDLE_ENVIRONMENT in .env.local must be "sandbox". Online mode uses only Paddle\'s sandbox.');
    if (!get('PADDLE_API_KEY').startsWith('pdl_sdbx_')) refuse('PADDLE_API_KEY in .env.local is not a sandbox key (pdl_sdbx_…). Online mode uses only Paddle\'s sandbox.');
    if (!get('PADDLE_CLIENT_TOKEN').startsWith('test_')) refuse('PADDLE_CLIENT_TOKEN in .env.local is not a sandbox token (test_…). Online mode uses only Paddle\'s sandbox.');
    const checkout = get('PADDLE_CHECKOUT_BASE_URL');
    if (checkout && !/^https:\/\/[^/?#\s]+\/?$/.test(checkout)) refuse('PADDLE_CHECKOUT_BASE_URL in .env.local must be an https:// address with no path, such as a tunnel to this site.');
  }

  const env = {};
  for (const name of ONLINE_VARIABLES) if (name !== 'APP_BASE_URL' && get(name)) env[name] = get(name);
  if (paddle) env.PADDLE_ENVIRONMENT = 'sandbox';

  const features = [
    ['Google sign-in', pair(values, 'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET')],
    ['GitHub sign-in', pair(values, 'GITHUB_OAUTH_CLIENT_ID', 'GITHUB_OAUTH_CLIENT_SECRET')],
    ['GitHub repositories (GitHub App)', pair(values, 'GITHUB_APP_CLIENT_ID', 'GITHUB_APP_CLIENT_SECRET')],
    ['Models (AI Gateway)', true],
    ['Document parsing (Firecrawl)', Boolean(get('FIRECRAWL_API_KEY'))],
    ['Payments (Paddle sandbox)', paddle && PADDLE_KEYS.every((name) => get(name))],
  ];
  return { env, features };
}
