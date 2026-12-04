/**
 * Whether the encryption key is the one the stored data was sealed with,
 * checked before the app starts (entrypoint.mjs) and on its own:
 *
 *   entrypoint.mjs check-key
 *
 * It opens one stored value of each kind that has one (model and Firecrawl
 * keys, redeem codes, administrators' TOTP secrets, GitHub tokens) the way
 * lib/infra/crypto/credentials.ts does, with the key the app would use
 * (lib/infra/crypto/secrets.ts: ADMIN_SECRET_KEY first, then
 * CREDENTIAL_ENCRYPTION_KEY, each only with 32 characters or more). It prints
 * one line and nothing else: never a key, a value or what it opened to.
 *
 *   key: correct         every value tried opened        exit 0
 *   key: wrong           at least one did not            exit 1
 *   key: no ciphertext   there is nothing to try         exit 2
 *   (stderr only)        the check itself could not run  exit 3
 *
 * Why it matters: the app treats a value it cannot open as missing, and a
 * GitHub connection that is missing is removed. Starting the app with the
 * wrong key is never a way to find out.
 */
import { createRequire } from 'node:module';

/** Kept in step with lib/infra/crypto/credentials.ts. */
const KINDS = [
  { table: 'model_config', column: 'api_key_cipher', salt: 're0/provider-credential/v1' },
  { table: 'firecrawl_key', column: 'api_key_cipher', salt: 're0/provider-credential/v1' },
  { table: 'redeem_code', column: 'code_sealed', salt: 're0/redeem-code/v1' },
  { table: 'administrator', column: 'totp_secret_cipher', salt: 're0/admin-totp/v1' },
  { table: 'github_connection', column: 'encrypted_token', salt: 're0/github-connection/v1' },
];

export const KEY_CHECK = { correct: 0, wrong: 1, none: 2, failed: 3 };

const encoder = new TextEncoder();

/** The key the app would use, or null: lib/infra/crypto/secrets.ts `encryptionSecret`. */
export function appEncryptionKey(env) {
  for (const name of ['ADMIN_SECRET_KEY', 'CREDENTIAL_ENCRYPTION_KEY']) {
    const value = env[name];
    if (value && value.length >= 32) return value;
  }
  return null;
}

const fromBase64Url = (value) => new Uint8Array(Buffer.from(value, 'base64url'));

/** Whether `sealed` opens under `secret` for that salt, as `openCredential` would. */
export async function opens(secret, salt, sealed) {
  const [nonce, body] = String(sealed).split('.');
  if (!nonce || !body) return false;
  try {
    const material = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(salt), info: encoder.encode('aes-gcm') },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64Url(nonce) }, key, fromBase64Url(body));
    return true;
  } catch {
    return false;
  }
}

/**
 * `query(sql)` returns rows. One value per kind, the newest first, so a value
 * sealed again lately counts; a table that is not there counts as empty.
 */
export async function checkKey(secret, query) {
  if (!secret) return 'wrong';
  let tried = 0;
  for (const { table, column, salt } of KINDS) {
    const [present] = await query(`select to_regclass('public.${table}') is not null as present`);
    if (!present?.present) continue;
    const rows = await query(`select ${column} as sealed from public.${table} where ${column} is not null and ${column} <> '' limit 1`);
    if (!rows.length) continue;
    tried += 1;
    if (!(await opens(secret, salt, rows[0].sealed))) return 'wrong';
  }
  return tried ? 'correct' : 'none';
}

/** Run against DATABASE_URL with the `pg` the app itself uses. Resolves to the exit code. */
export async function runKeyCheck(env, appDirectory) {
  let client;
  let result;
  try {
    const pg = createRequire(`${appDirectory}/server.js`)('pg');
    client = new pg.Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 10_000, statement_timeout: 30_000 });
    await client.connect();
    result = await checkKey(appEncryptionKey(env), async (sql) => (await client.query(sql)).rows);
  } catch {
    console.error('re0: the key check could not read the database');
    return KEY_CHECK.failed;
  } finally {
    await client?.end().catch(() => undefined);
  }
  console.log(result === 'none' ? 'key: no ciphertext' : `key: ${result}`);
  return KEY_CHECK[result];
}
