/**
 * Where files are kept, and whether this process may change them. Read by
 * blob.ts and blob-access.ts, which reach the store, and by every job that
 * would otherwise change the database first. It imports no SDK.
 *
 * `STORAGE_DRIVER`:
 * - unset, or `vercel`: Vercel Blob, with BLOB_READ_WRITE_TOKEN;
 * - `s3`: an S3-compatible store, with the S3_* settings below;
 * - anything else, an empty value too, is an error. Nothing ever falls back
 *   from one to the other.
 *
 * `STORAGE_READ_ONLY=true` refuses every write, delete, upload ticket and
 * clean-up, with either driver (`assertStorageWritable`).
 *
 * No error here repeats a setting: it could be a key put in the wrong place.
 */
type Env = Record<string, string | undefined>;

export type StorageDriver = 'vercel' | 's3';

/** Anything storage itself refused or could not do: never "that file is missing". Messages hold no key, link or path. */
export class StorageError extends Error {
  override name = 'StorageError';
}

/** A setting is missing or wrong; the store was not contacted. */
export class StorageConfigError extends StorageError {
  override name = 'StorageConfigError';
}

/** STORAGE_READ_ONLY=true: nothing was changed, in the store or the database. */
export class StorageReadOnlyError extends StorageError {
  override name = 'StorageReadOnlyError';
  constructor() {
    super('storage is read-only (STORAGE_READ_ONLY=true)');
  }
}

/** The chosen driver cannot do this safely yet; the store was not contacted. */
export class StorageUnsupportedError extends StorageError {
  override name = 'StorageUnsupportedError';
  constructor(what: string) {
    super(`STORAGE_DRIVER=s3 does not support ${what}`);
  }
}

export function storageDriver(env: Env = process.env): StorageDriver {
  const value = env.STORAGE_DRIVER;
  if (value === undefined || value === 'vercel') return 'vercel';
  if (value === 's3') return 's3';
  throw new StorageConfigError('STORAGE_DRIVER must be "vercel" or "s3"; leave it unset for Vercel Blob');
}

function flag(env: Env, name: string): boolean | undefined {
  const value = env[name];
  if (value === undefined) return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new StorageConfigError(`${name} must be "true" or "false"`);
}

/** Only an explicit `true` turns it on; a value that is neither `true` nor `false` is an error, not "off". */
export function storageReadOnly(env: Env = process.env): boolean {
  return flag(env, 'STORAGE_READ_ONLY') ?? false;
}

/**
 * Throws unless this process may upload to, write to and delete from the
 * store. Called before anything else by whatever would: a job that changes
 * rows and then files must stop before the rows.
 */
export function assertStorageWritable(env: Env = process.env): void {
  const driver = storageDriver(env);
  if (storageReadOnly(env)) throw new StorageReadOnlyError();
  if (driver === 's3') {
    s3Settings(env);
    throw new StorageUnsupportedError('uploads, writes, deletes or clean-up');
  }
}

/** Vercel Blob's token, and the only thing that names it. */
export function vercelBlobToken(env: Env = process.env): string {
  const value = env.BLOB_READ_WRITE_TOKEN;
  if (!value) throw new StorageConfigError('BLOB_READ_WRITE_TOKEN is not set');
  return value;
}

export interface S3Settings {
  /** `http(s)://host[:port]`, nothing else. */
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** `https://host/bucket/key` rather than `https://bucket.host/key`. */
  forcePathStyle: boolean;
}

/**
 * A name only a private network resolves, or a private address. A check on
 * the setting, not on what the name resolves to: the network itself must
 * keep the store private.
 */
function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host.startsWith('[')) return host === '[::1]' || /^\[f[cd][0-9a-f]{2}:/.test(host);
  const ipv4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return !host.includes('.') || host.endsWith('.internal');
}

/**
 * Every S3 setting, required and checked. Nothing is taken from AWS_*
 * variables, profiles, metadata services or defaults (lib/infra/s3.ts).
 * Plain HTTP needs S3_ALLOW_HTTP=true and a private host.
 */
export function s3Settings(env: Env = process.env): S3Settings {
  const refuse = (problem: string): never => {
    throw new StorageConfigError(`STORAGE_DRIVER=s3: ${problem}`);
  };
  const need = (name: string, shape: RegExp, described: string): string => {
    const value = env[name];
    if (!value) return refuse(`${name} is not set`);
    return shape.test(value) ? value : refuse(`${name} must be ${described}`);
  };
  /* Checked as written: the URL parser would quietly trim, resolve or drop the rest. */
  const raw = need('S3_ENDPOINT', /^https?:\/\/[^\s/?#@\\]+\/?$/, 'http(s)://host[:port], with no user, path or query');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return refuse('S3_ENDPOINT must be http(s)://host[:port], with no user, path or query');
  }
  const allowHttp = flag(env, 'S3_ALLOW_HTTP') ?? false;
  if (url.protocol === 'http:') {
    if (!allowHttp) refuse('S3_ENDPOINT must be https, or set S3_ALLOW_HTTP=true for a store on a private network');
    if (!isPrivateHost(url.hostname)) refuse('S3_ALLOW_HTTP=true is only for a private host (a name without dots, *.internal, or a private address)');
  }
  const bucket = need('S3_BUCKET', /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, '3 to 63 lower-case letters, digits or hyphens');
  /* Suffixes S3 clients treat as another kind of bucket, with other hosts or sign-ins. */
  if (bucket.includes('--') || bucket.endsWith('-s3alias')) refuse('S3_BUCKET must be an ordinary bucket name');
  const forcePathStyle = flag(env, 'S3_FORCE_PATH_STYLE');
  if (forcePathStyle === undefined) return refuse('S3_FORCE_PATH_STYLE is not set');
  return {
    endpoint: url.origin,
    region: need('S3_REGION', /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, 'a region name, such as us-east-1'),
    bucket,
    accessKeyId: need('S3_ACCESS_KEY_ID', /^[\x21-\x7e]+$/, 'printable ASCII without spaces'),
    secretAccessKey: need('S3_SECRET_ACCESS_KEY', /^[\x21-\x7e]+$/, 'printable ASCII without spaces'),
    forcePathStyle,
  };
}
