/**
 * The container's checks that need only values, apart from the entrypoint so
 * that they can be tested without starting anything. They throw `Refused`,
 * whose message never repeats a value.
 */
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export class Refused extends Error {}
export function refuse(reason) {
  throw new Refused(reason);
}

export const ENCRYPTION_KEY = 'CREDENTIAL_ENCRYPTION_KEY';
/** Passed on byte for byte, spaces and newlines included. */
const KEYS = [ENCRYPTION_KEY, 'SESSION_SIGNING_SECRET'];
/** The app ignores shorter ones (lib/infra/crypto/secrets.ts). */
const KEY_MIN_LENGTH = 32;
/** How a test deployment's keys start, and no other's do. */
const FAKE_KEY_PREFIX = 'fake-test-only-';
const SECRET_MAX_BYTES = 64 * 1024;

/** One secret's file, as its value and its exact bytes. */
export function readSecret(directory, name, re0Env) {
  const path = join(directory, name);
  let bytes;
  try {
    const file = lstatSync(path);
    if (!file.isFile()) refuse(`secret ${name} is not a regular file`);
    if (file.size > SECRET_MAX_BYTES) refuse(`secret ${name} is too large`);
    bytes = readFileSync(path);
  } catch (error) {
    if (error instanceof Refused) throw error;
    refuse(`secret ${name} cannot be read by this container's user`);
  }
  let value;
  try {
    value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    refuse(`secret ${name} is not valid UTF-8`);
  }
  if (!value.trim()) refuse(`secret ${name} is empty`);
  if (KEYS.includes(name)) {
    /* Every byte may be part of the key, so nothing is trimmed. An environment variable cannot hold a NUL. */
    if (value.includes('\0')) refuse(`secret ${name} has a NUL, which cannot be passed on`);
    if (value.length < KEY_MIN_LENGTH) refuse(`secret ${name} needs at least ${KEY_MIN_LENGTH} characters`);
    const fake = value.startsWith(FAKE_KEY_PREFIX);
    if (re0Env === 'test' && !fake) refuse(`secret ${name} must start with "${FAKE_KEY_PREFIX}" in a test deployment, which never gets a real key`);
    if (re0Env !== 'test' && fake) refuse(`secret ${name} is a test deployment's`);
  } else if (/[\x00-\x1f\x7f]/.test(value) || value !== value.trim()) {
    /* Never a legitimate part of these, and never removed here. */
    refuse(`secret ${name} has a line break, a control character, or a space at one end; write it without one`);
  }
  return { value, bytes };
}

/** Sets the variable, then checks that what is there is the file, byte for byte. */
export function passOn(name, { value, bytes }, env) {
  env[name] = value;
  if (!Buffer.from(env[name], 'utf8').equals(bytes)) refuse(`secret ${name} cannot be passed on exactly`);
}

const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];

/**
 * Only the Postgres of the same Compose project, so no deployment can open
 * another's database. A driver may take its host, port, user or database from
 * the query instead, so the query may hold `sslmode` once and nothing else,
 * and every part must be spelled out.
 */
export function checkDatabase(name, value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    refuse(`secret ${name} is not a connection string`);
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== 'postgres') {
    refuse(`secret ${name} must be a postgres:// address on the host "postgres"`);
  }
  if (!url.username || !url.password || !/^\/[^/]+$/.test(url.pathname)) refuse(`secret ${name} must name the user, password and database`);
  if (url.hash || value.includes('#')) refuse(`secret ${name} has a "#"; write it as %23`);
  const settings = [...url.searchParams];
  if (settings.some(([key]) => key !== 'sslmode') || settings.length > 1) refuse(`secret ${name} may have one setting, sslmode, and no other`);
  if (settings.length && !SSL_MODES.includes(settings[0][1])) refuse(`secret ${name} has an sslmode that is not supported`);
}

/** Exactly one of two words; unset, like anything else, would mean live payments (lib/infra/paddle.ts). */
export function checkPaddle(re0Env, value) {
  if (re0Env === 'test' && value !== 'sandbox') refuse('PADDLE_ENVIRONMENT must be "sandbox" when RE0_ENV is "test"');
  if (value !== 'production' && value !== 'sandbox') refuse('PADDLE_ENVIRONMENT must be exactly "production" or "sandbox"');
}

/** A directory that does not exist in the image. */
export const NOWHERE = '/nonexistent';

/**
 * Without a key, the AI Gateway client looks for a Vercel sign-in: a token in
 * the environment (any VERCEL* variable is refused already), or else a linked
 * project (`.vercel`, here or in a directory above) together with the Vercel
 * CLI's own sign-in in the user's data directory. Without the first it fails
 * before it connects to anything. So neither may be found.
 */
export function withoutVercelSignIn(directory, env) {
  for (let at = resolve(directory); ; at = dirname(at)) {
    if (existsSync(join(at, '.vercel'))) refuse('there is a .vercel directory here or above; the image must not have one');
    if (at === dirname(at)) break;
  }
  env.HOME = NOWHERE;
  env.XDG_DATA_HOME = NOWHERE;
}
