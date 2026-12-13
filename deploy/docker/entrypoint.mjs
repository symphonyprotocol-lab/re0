/**
 * Starts a re0 container (docs/self-hosting.md):
 *
 *   entrypoint.mjs app                     the site, once the encryption key is checked
 *   entrypoint.mjs check-key               only that check (key-check.mjs)
 *   entrypoint.mjs cron                    the scheduled jobs (cron.mjs)
 *   entrypoint.mjs migrate <command ...>   one command a person chose; there is no default
 *
 * Secrets are files, one per name, in a directory mounted for this container
 * only; the encryption key is mounted on its own. They become environment
 * variables here, because that is what the app reads. This process sets them
 * itself: a shell would drop newlines at the end of a value. Anything
 * missing, misplaced or unexpected stops the start. Nothing here ever prints
 * a value, or a file name that could be one, and nothing here makes a key.
 *
 * The encryption and session keys have two possible names in the app, and
 * the newer name wins. Only the older names are taken here. The newer ones
 * are refused whatever they hold, so there is never a second key to choose.
 *
 * A key that is present and long enough can still be the wrong one, so the
 * app starts only when the key opens what the database already holds, or
 * when it holds nothing sealed yet (key-check.mjs). Starting the app is never
 * the way to find out.
 */
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { constants } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDatabase, checkPaddle, ENCRYPTION_KEY, passOn, readSecret, Refused, refuse, withoutVercelSignIn } from './settings.mjs';
import { startCron } from './cron.mjs';
import { drainOnStop } from './drain.mjs';
import { runKeyCheck } from './key-check.mjs';

const SECRETS = {
  app: {
    required: ['DATABASE_URL', 'SESSION_SIGNING_SECRET'],
    optional: [
      'CRON_SECRET',
      'AI_GATEWAY_API_KEY',
      'GENERATION_API_KEY',
      'EMBEDDING_API_KEY',
      'TRANSCRIPTION_API_KEY',
      'SPEECH_API_KEY',
      'OPENAI_API_KEY',
      'LLM_API_KEY',
      'EMBEDDING_PROVIDER_API_KEY',
      'FIRECRAWL_API_KEY',
      'GITHUB_READ_TOKEN',
      'GOOGLE_OAUTH_CLIENT_SECRET',
      'GITHUB_OAUTH_CLIENT_SECRET',
      'GITHUB_APP_CLIENT_SECRET',
      'PADDLE_API_KEY',
      'PADDLE_WEBHOOK_SECRET',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
    ],
  },
  migrate: { required: ['DATABASE_URL_UNPOOLED'], optional: [] },
  cron: { required: ['CRON_SECRET'], optional: [] },
};
/** check-key reads the app's secrets, and needs only these of them. */
SECRETS['check-key'] = SECRETS.app;
/** Roles that take the encryption key. */
const WITH_KEY = ['app', 'check-key'];
/** Never set here: a name that would win over a key, local development's, and Vercel's own. */
const REFUSED = ['ADMIN_SECRET_KEY', 'AUTH_SECRET', 'E2E_LOGIN_SECRET', 'DATABASE_WS_PROXY', 'BLOB_READ_WRITE_TOKEN'];

function readSecrets(role) {
  const directory = process.env.RE0_SECRETS_PATH || '/run/secrets/re0';
  const { required, optional } = SECRETS[role];
  let found;
  try {
    found = readdirSync(directory);
  } catch {
    refuse('the secrets directory is missing, or this container\'s user cannot open it');
  }
  for (const name of found) {
    if (required.includes(name) || optional.includes(name)) continue;
    refuse(/^[A-Z][A-Z_]{2,40}$/.test(name) ? `${name} is not a secret the ${role} container takes` : 'the secrets directory holds something that is not a supported name');
  }
  const missing = required.filter((name) => !found.includes(name));
  if (missing.length) refuse(`missing secret: ${missing.join(', ')}`);
  const secrets = new Map(found.map((name) => [name, readSecret(directory, name, process.env.RE0_ENV)]));
  if (WITH_KEY.includes(role)) secrets.set(ENCRYPTION_KEY, readEncryptionKey());
  return secrets;
}

/** A mount of its own, which Compose requires by name. */
function readEncryptionKey() {
  const directory = process.env.RE0_ENCRYPTION_KEY_PATH || '/run/secrets/re0-encryption';
  let found;
  try {
    found = readdirSync(directory);
  } catch {
    found = [];
  }
  if (!found.includes(ENCRYPTION_KEY)) refuse(`missing secret: ${ENCRYPTION_KEY}`);
  if (found.length > 1) refuse(`there is something besides ${ENCRYPTION_KEY} in its directory`);
  return readSecret(directory, ENCRYPTION_KEY, process.env.RE0_ENV);
}

function checkSettings(role) {
  const { env } = process;
  for (const name of REFUSED) if (env[name] !== undefined) refuse(`${name} must not be set`);
  if (Object.keys(env).some((name) => /^VERCEL(_|$)/.test(name))) refuse('variables that start with VERCEL must not be set');
  for (const { required, optional } of [...Object.values(SECRETS), { required: [ENCRYPTION_KEY], optional: [] }]) {
    for (const name of [...required, ...optional]) {
      if (env[name] !== undefined) refuse(`${name} must be a secret file, not an environment variable`);
    }
  }
  if (role === 'cron') return;
  if (env.DB_DRIVER !== 'pg') refuse('DB_DRIVER must be "pg"');
  if (role !== 'app') return;

  if (env.RE0_ENV !== 'production' && env.RE0_ENV !== 'test') refuse('RE0_ENV must be "production" or "test"');
  let base;
  try {
    base = new URL(env.APP_BASE_URL ?? '');
  } catch {
    refuse('APP_BASE_URL is not set, or is not an address');
  }
  if (base.protocol !== 'https:' || base.origin !== env.APP_BASE_URL) {
    refuse('APP_BASE_URL must be https:// and a host, in lower case, with nothing after it');
  }
  const local = base.hostname === 'localhost' || base.hostname.endsWith('.localhost') || base.hostname === '[::1]' || base.hostname.startsWith('127.');
  if (env.RE0_ENV === 'production' && local) refuse('APP_BASE_URL must not be this computer in production');
  checkPaddle(env.RE0_ENV, env.PADDLE_ENVIRONMENT);
}

/** Runs the command in this one's place: its signals, and its exit code. */
function run([command, ...args]) {
  const child = spawn(command, args, { stdio: 'inherit' });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
  child.on('error', () => {
    console.error('re0: the command could not be started');
    process.exit(127);
  });
  child.on('exit', (code, signal) => process.exit(code ?? 128 + (constants.signals[signal] ?? 0)));
}

const [role, ...command] = process.argv.slice(2);
const home = dirname(dirname(fileURLToPath(import.meta.url)));
try {
  if (!Object.hasOwn(SECRETS, role ?? '')) refuse('say what to start: app, check-key, cron or migrate');
  if (role !== 'migrate' && command.length) refuse(`${role} takes no command`);
  if (role === 'migrate' && !command.length) {
    refuse('no migration command was given, and there is no default: migrations never run by themselves (docs/self-hosting.md)');
  }
  checkSettings(role === 'check-key' ? 'app' : role);
  const secrets = readSecrets(role);
  for (const name of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED']) if (secrets.has(name)) checkDatabase(name, secrets.get(name).value);
  for (const [name, secret] of secrets) passOn(name, secret, process.env);
  if (role === 'app') withoutVercelSignIn(home, process.env);
} catch (error) {
  console.error(error instanceof Refused ? `re0 did not start: ${error.message}` : 're0 did not start: unexpected error while reading its settings');
  process.exit(78);
}

if (WITH_KEY.includes(role)) {
  const code = await runKeyCheck(process.env, home);
  if (role === 'check-key') process.exit(code);
  /* Wrong, or not checked: the app would treat what it cannot open as missing, and remove GitHub connections. */
  if (code !== 0 && code !== 2) {
    console.error('re0 did not start: the encryption key does not open the stored data, or could not be checked (docs/self-hosting.md)');
    process.exit(78);
  }
}

if (role === 'cron') {
  await startCron(process.env, new URL('./vercel.json', import.meta.url)).catch((error) => {
    console.error(`re0 cron stopped: ${error instanceof Error ? error.message : 'unexpected error'}`);
    process.exit(1);
  });
} else if (role === 'app') {
  /* The server runs in this process, so it gets the signals itself and can finish its work. */
  drainOnStop();
  await import(new URL('../server.js', import.meta.url).href);
} else {
  run(command);
}
