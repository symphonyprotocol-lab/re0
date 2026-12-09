/*
 * The local file store's settings for the app: re0-dev-storage (RustFS),
 * reached as on the server, with STORAGE_DRIVER=s3 (docs/development.md).
 * The account's keys are read from the files `npm run db:up` made, and go to
 * the app only in its environment: never on a command line, in a log or in a
 * message.
 */
import fs from 'node:fs';
import path from 'node:path';
import { StopError } from './environment.mjs';

/* What deploy/storage/credentials.sh accepts. */
const SHAPE = { ACCESS: /^[A-Za-z0-9]{16,128}$/, SECRET: /^[A-Za-z0-9]{32,128}$/ };

/** One credential file: a normal file of yours that only you can read, in a folder only you can use. */
function credential(dir, name, kind, stopped) {
  const file = path.join(dir, `${name}_${kind}_KEY`);
  const run = 'If re0-dev is not set up yet, run:\n\n  npm run db:up';
  const folder = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!folder) throw new StopError(`${stopped}: the local file store's credentials are missing (${dir}). ${run}`);
  if (!folder.isDirectory() || folder.uid !== process.getuid() || (folder.mode & 0o077) !== 0) {
    throw new StopError(`${stopped}: ${dir} must be a folder that only you can use (chmod 700).`);
  }
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) throw new StopError(`${stopped}: ${file} is missing. ${run}`);
  if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) {
    throw new StopError(`${stopped}: ${file} must be a normal file that only you can read (chmod 600).`);
  }
  const value = fs.readFileSync(file, 'utf8');
  /* Not quoted: it is a key. */
  if (!SHAPE[kind].test(value)) throw new StopError(`${stopped}: ${file} is not a key that re0-dev-storage would accept. It was not changed.`);
  return value;
}

/** The app's S3_* settings for `target.storage`, as `npm run storage:env` writes them. */
export function storageEnv(target, stopped) {
  const { endpoint, bucket, account } = target.storage;
  return {
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: endpoint,
    S3_ALLOW_HTTP: 'true',
    S3_REGION: 'us-east-1',
    S3_BUCKET: bucket,
    S3_FORCE_PATH_STYLE: 'true',
    S3_ACCESS_KEY_ID: credential(target.storageSecrets, account, 'ACCESS', stopped),
    S3_SECRET_ACCESS_KEY: credential(target.storageSecrets, account, 'SECRET', stopped),
  };
}
