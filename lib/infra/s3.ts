/**
 * Files in an S3-compatible store (STORAGE_DRIVER=s3). Only blob.ts and
 * blob-access.ts use it, for pathnames they have checked. It reads,
 * describes, lists, writes and deletes; it never makes a link to the store,
 * whose network stays private (browsers go through the app, lib/infra/blob.ts).
 *
 * - A file is missing only when the store says `NoSuchKey`. A missing
 *   bucket, a refusal, a timeout or an answer that does not add up is a
 *   `StorageError`.
 * - Errors are rebuilt from a status and a known code. The SDK's own carry
 *   the request, whose headers are signed, so they are dropped, not wrapped.
 * - A read ends when its caller cancels the stream or aborts `signal`, when
 *   the store stops sending, or when nothing reads it, so it cannot hold a
 *   connection for good.
 */
import type { Readable } from 'node:stream';
import type { GetObjectCommandOutput, S3Client } from '@aws-sdk/client-s3';
import { s3Settings, StorageError, type S3Settings } from '@/lib/infra/storage-settings';

/** Connecting, sending the request and any retry, up to the answer's headers. */
export const S3_ANSWER_TIMEOUT_MS = 20_000;
/** The store sends nothing while more is wanted. */
export const S3_STALL_TIMEOUT_MS = 30_000;
/** Nothing asks for more: the reader went away unnoticed, or is paused. A player asks again, with a range. */
export const S3_UNREAD_TIMEOUT_MS = 120_000;
const S3_CONNECT_TIMEOUT_MS = 5_000;
const S3_MAX_SOCKETS = 100;

/** The caller went away; nothing is wrong with the store. */
export class StorageCancelledError extends StorageError {
  override name = 'StorageCancelledError';
}

type Sdk = typeof import('@aws-sdk/client-s3');
interface Connection {
  sdk: Sdk;
  client: S3Client;
  bucket: string;
}
let connected: { key: string; connection: Connection } | null = null;

/**
 * Loaded only when used. Every option the SDK would otherwise look up in
 * AWS_* variables or ~/.aws files is given here, so it never reads either;
 * tests/unit/storage-s3.test.ts checks that. Look through the SDK's
 * `getRuntimeConfig` again when upgrading it.
 */
async function connect(): Promise<Connection> {
  const settings: S3Settings = s3Settings();
  const key = JSON.stringify(settings);
  if (connected?.key === key) return connected.connection;
  const sdk = await import('@aws-sdk/client-s3');
  const client = new sdk.S3Client({
    endpoint: settings.endpoint,
    region: settings.region,
    credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
    forcePathStyle: settings.forcePathStyle,
    defaultsMode: 'standard',
    retryMode: 'standard',
    maxAttempts: 2,
    /* Not every S3-compatible store has the newer checksums. Lengths are checked here. */
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    useArnRegion: false,
    useDualstackEndpoint: false,
    useFipsEndpoint: false,
    useAccelerateEndpoint: false,
    disableMultiregionAccessPoints: true,
    disableS3ExpressSessionAuth: true,
    followRegionRedirects: false,
    ignoreConfiguredEndpointUrls: true,
    sigv4aSigningRegionSet: [settings.region],
    authSchemePreference: [],
    userAgentAppId: '',
    /* It would print requests. */
    logger: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    requestHandler: {
      connectionTimeout: S3_CONNECT_TIMEOUT_MS,
      requestTimeout: S3_ANSWER_TIMEOUT_MS,
      throwOnRequestTimeout: true,
      /* Off: it would also end a body whose reader is only slow (`stream` has its own limits). */
      socketTimeout: 0,
      httpAgent: { keepAlive: true, maxSockets: S3_MAX_SOCKETS },
      httpsAgent: { keepAlive: true, maxSockets: S3_MAX_SOCKETS },
    },
  });
  const connection = { sdk, client, bucket: settings.bucket };
  connected = { key, connection };
  return connection;
}

/* ------------------------------------------------------------------ errors */

type Operation = 'read' | 'describe' | 'list' | 'write' | 'delete';

/** Codes worth naming in a log. Any other is left out: an error's text comes from the other end. */
const KNOWN_CODES = new Set([
  'AccessDenied',
  'EntityTooLarge',
  'NoSuchUpload',
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'RequestTimeTooSkewed',
  'NoSuchBucket',
  'NoSuchKey',
  'InvalidRange',
  'KeyTooLongError',
  'SlowDown',
  'ServiceUnavailable',
  'InternalError',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
]);

function answerOf(error: unknown): { status: number | null; code: string | null } {
  const { name, code, $metadata } = (typeof error === 'object' && error !== null ? error : {}) as { name?: unknown; code?: unknown; $metadata?: { httpStatusCode?: unknown } };
  const status = $metadata?.httpStatusCode;
  return {
    status: typeof status === 'number' && Number.isInteger(status) ? status : null,
    code: [name, code].find((value): value is string => typeof value === 'string' && KNOWN_CODES.has(value)) ?? null,
  };
}

function failure(operation: Operation, error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  const { status, code } = answerOf(error);
  return new StorageError(`storage ${operation} failed (${[status && `HTTP ${status}`, code].filter(Boolean).join(', ') || 'no usable answer'})`);
}

const unusable = (operation: Operation, what: string) => new StorageError(`storage ${operation} failed (${what})`);

/** Only the store naming the key as missing counts: a bare 404 could be a wrong bucket, address or proxy. */
const isMissingKey = (error: unknown) => {
  const { status, code } = answerOf(error);
  return status === 404 && code === 'NoSuchKey';
};

/* ---------------------------------------------------------------- requests */

interface Call {
  connection: Connection;
  signal: AbortSignal;
}

/**
 * One request. Its time limit ends with the answer: the SDK keeps listening
 * to `abortSignal` while the body arrives, and a limit still running then
 * would cut off a long download. `outer` goes on counting until `release`.
 */
async function call<T>(operation: Operation, outer: AbortSignal | undefined, run: (call: Call) => Promise<T>): Promise<{ result: T; release: () => void }> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  const release = () => outer?.removeEventListener('abort', onAbort);
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const connection = await connect();
    if (outer?.aborted) throw new StorageCancelledError(`storage ${operation} cancelled`);
    outer?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, S3_ANSWER_TIMEOUT_MS);
    return { result: await run({ connection, signal: controller.signal }), release };
  } catch (error) {
    release();
    if (timedOut) throw unusable(operation, 'timed out');
    if (outer?.aborted) throw new StorageCancelledError(`storage ${operation} cancelled`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** A length the store must give with every object. */
function lengthOf(operation: Operation, value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw unusable(operation, 'no valid length');
  return value;
}

/** The body as a web stream of exactly `length` bytes. `done` runs once, however it ends. */
function stream(body: Readable, length: number, outer: AbortSignal | undefined, done: () => void): ReadableStream<Uint8Array> {
  const chunks = body[Symbol.asyncIterator]() as AsyncIterator<Uint8Array>;
  let seen = 0;
  let ended = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    outer?.removeEventListener('abort', onAbort);
    body.destroy();
    done();
  };
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stop = (error: StorageError) => {
    if (ended) return;
    end();
    controller.error(error);
  };
  const onAbort = () => stop(new StorageCancelledError('storage read cancelled'));
  const limit = (ms: number, what: string) => {
    clearTimeout(timer);
    timer = setTimeout(() => stop(unusable('read', what)), ms);
    timer.unref?.();
  };
  /* Without a listener, an error that arrives between reads would end the process. */
  body.on('error', () => undefined);
  return new ReadableStream<Uint8Array>(
    {
      start(value) {
        controller = value;
        limit(S3_UNREAD_TIMEOUT_MS, 'not read in time');
        outer?.addEventListener('abort', onAbort, { once: true });
        if (outer?.aborted) onAbort();
      },
      async pull() {
        if (ended) return;
        limit(S3_STALL_TIMEOUT_MS, 'the store stopped sending');
        try {
          const next = await chunks.next();
          if (ended) return;
          if (!next.done) {
            seen += next.value.byteLength;
            if (seen > length) return stop(unusable('read', 'more bytes than announced'));
            limit(S3_UNREAD_TIMEOUT_MS, 'not read in time');
            controller.enqueue(next.value);
            return;
          }
          if (seen !== length) return stop(unusable('read', 'fewer bytes than announced'));
          end();
          controller.close();
        } catch (error) {
          stop(failure('read', error));
        }
      },
      cancel: end,
    },
    /* Nothing is read ahead of the reader. */
    { highWaterMark: 0 },
  );
}

/* ------------------------------------------------------------------ ranges */

export type ByteRange = { first: number; last: number | null } | { suffix: number };

/** A number of bytes; what is larger than any file stays larger. */
const bytes = (digits: string) => Number(BigInt(digits) > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : BigInt(digits));

/**
 * One byte range, or null for a header to ignore (RFC 9110, 14.2): several
 * ranges, another unit, `bytes=-`, or one that ends before it starts.
 */
export function byteRange(header: string | null): ByteRange | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match) return null;
  const [, first, last] = match as unknown as [string, string, string];
  if (!first) return last ? { suffix: bytes(last) } : null;
  if (last && BigInt(first) > BigInt(last)) return null;
  return { first: bytes(first), last: last ? bytes(last) : null };
}

/** Whether a 206's `Content-Range` is the part that was asked for, with as many bytes. */
function isAskedFor(range: ByteRange, contentRange: string | undefined, length: number): boolean {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange ?? '');
  if (!match) return false;
  const [start, end, size] = match.slice(1).map(Number) as [number, number, number];
  const wanted = 'suffix' in range ? [Math.max(0, size - range.suffix), size - 1] : [range.first, Math.min(range.last ?? size - 1, size - 1)];
  return start === wanted[0] && end === wanted[1] && length === end - start + 1;
}

/* ------------------------------------------------------------------- reads */

export interface S3Read {
  stream: ReadableStream<Uint8Array>;
  contentType: string | null;
  length: number;
  /** Set for a part of the file (206). */
  contentRange: string | null;
}

/** The whole file, or `range` of it. Null when it is missing, `unsatisfiable` when it has no such bytes. */
export async function s3Read(pathname: string, options: { range?: ByteRange | null; signal?: AbortSignal } = {}): Promise<S3Read | 'unsatisfiable' | null> {
  const { range = null, signal: outer } = options;
  /* Stores disagree about an empty suffix; the RFC does not. */
  if (range && 'suffix' in range && range.suffix === 0) return 'unsatisfiable';
  const header = range && ('suffix' in range ? `bytes=-${range.suffix}` : `bytes=${range.first}-${range.last ?? ''}`);
  let answer: { result: GetObjectCommandOutput; release: () => void };
  try {
    answer = await call('read', outer, ({ connection: { sdk, client, bucket }, signal }) =>
      client.send(new sdk.GetObjectCommand({ Bucket: bucket, Key: pathname, ...(header ? { Range: header } : {}) }), { abortSignal: signal }),
    );
  } catch (error) {
    if (isMissingKey(error)) return null;
    if (range && answerOf(error).status === 416) return 'unsatisfiable';
    throw failure('read', error);
  }
  const { result, release } = answer;
  const body = result.Body as Readable | undefined;
  try {
    if (!body) throw unusable('read', 'no body');
    const length = lengthOf('read', result.ContentLength);
    const status = result.$metadata.httpStatusCode;
    if (status === 206) {
      if (!range || !isAskedFor(range, result.ContentRange, length)) throw unusable('read', 'not the range asked for');
    } else if (status !== 200 || result.ContentRange !== undefined) {
      throw unusable('read', 'unexpected answer');
    }
    return { stream: stream(body, length, outer, release), contentType: result.ContentType ?? null, length, contentRange: status === 206 ? result.ContentRange! : null };
  } catch (error) {
    body?.on('error', () => undefined);
    body?.destroy();
    release();
    throw failure('read', error);
  }
}

/** A file's size and type, or null when it is missing. */
export async function s3Describe(pathname: string, signal?: AbortSignal): Promise<{ size: number; contentType: string | null } | null> {
  try {
    const { result, release } = await call('describe', signal, ({ connection: { sdk, client, bucket }, signal: inner }) =>
      client.send(new sdk.HeadObjectCommand({ Bucket: bucket, Key: pathname }), { abortSignal: inner }),
    );
    release();
    return { size: lengthOf('describe', result.ContentLength), contentType: result.ContentType ?? null };
  } catch (error) {
    if (answerOf(error).status !== 404) throw failure('describe', error);
  }
  /* A 404 to HEAD has no body to say whether the key or the bucket is missing. A GET's has. */
  const found = await s3Read(pathname, { signal });
  if (!found || found === 'unsatisfiable') return null;
  await found.stream.cancel().catch(() => undefined);
  return { size: found.length, contentType: found.contentType };
}

/** One page of the files whose pathname starts with `prefix`. */
export async function s3List(prefix: string, options: { cursor?: string; limit?: number }): Promise<{ blobs: { pathname: string; uploadedAt: Date }[]; cursor: string | null }> {
  try {
    const { result, release } = await call('list', undefined, ({ connection: { sdk, client, bucket }, signal }) =>
      client.send(new sdk.ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: options.cursor, MaxKeys: options.limit }), { abortSignal: signal }),
    );
    release();
    const blobs = (result.Contents ?? []).map(({ Key, LastModified }) => {
      if (!Key?.startsWith(prefix) || !(LastModified instanceof Date) || Number.isNaN(LastModified.getTime())) throw unusable('list', 'unexpected entry');
      return { pathname: Key, uploadedAt: LastModified };
    });
    /* A page that says there is more but not where must not look like the last one. */
    if (typeof result.IsTruncated !== 'boolean' || (result.IsTruncated && !result.NextContinuationToken)) throw unusable('list', 'incomplete page');
    return { blobs, cursor: result.IsTruncated ? result.NextContinuationToken! : null };
  } catch (error) {
    throw failure('list', error);
  }
}

/* ------------------------------------------------------------------ writes */

/** Parts of a large upload. Each is held in memory once, so this is also what one upload costs. */
export const S3_PART_BYTES = 8 * 1024 * 1024;

/** More bytes than the upload was allowed; nothing is kept. */
export class StorageTooLargeError extends StorageError {
  override name = 'StorageTooLargeError';
  constructor() {
    super('storage write refused (larger than allowed)');
  }
}

/** Fills `size` bytes from the reader, or fewer at its end. */
async function nextPart(reader: ReadableStreamDefaultReader<Uint8Array>, carry: { rest: Uint8Array | null }, size: number): Promise<Uint8Array> {
  const part = new Uint8Array(size);
  let filled = 0;
  while (filled < size) {
    let chunk = carry.rest;
    carry.rest = null;
    if (!chunk) {
      const next = await reader.read();
      if (next.done) break;
      chunk = next.value;
    }
    const take = Math.min(chunk.byteLength, size - filled);
    part.set(chunk.subarray(0, take), filled);
    filled += take;
    if (take < chunk.byteLength) carry.rest = chunk.subarray(take);
  }
  return part.subarray(0, filled);
}

/** Whether the reader has anything left; what it read is kept for `nextPart`. */
async function hasMore(reader: ReadableStreamDefaultReader<Uint8Array>, carry: { rest: Uint8Array | null }): Promise<boolean> {
  while (!carry.rest?.byteLength) {
    const next = await reader.read();
    if (next.done) return false;
    carry.rest = next.value;
  }
  return true;
}

/**
 * Stores `body` at `pathname`, replacing what is there: up to one part in one
 * request, more as a multipart upload that is given up if anything fails.
 * More than `maxBytes` is refused and nothing is kept. Resolves to the size.
 */
export async function s3Write(
  pathname: string,
  body: Uint8Array | ReadableStream<Uint8Array>,
  options: { contentType: string; maxBytes?: number; signal?: AbortSignal },
): Promise<number> {
  const { contentType, maxBytes = Number.MAX_SAFE_INTEGER, signal } = options;
  const stream = body instanceof Uint8Array ? new Blob([body as Uint8Array<ArrayBuffer>]).stream() : body;
  const reader = stream.getReader();
  const carry = { rest: null as Uint8Array | null };
  const put = (operation: Operation, run: (call: Call) => Promise<unknown>) => call(operation, signal, run).then(({ release }) => release());
  let uploadId: string | undefined;
  try {
    let part = await nextPart(reader, carry, S3_PART_BYTES);
    let total = part.byteLength;
    if (total > maxBytes) throw new StorageTooLargeError();
    if (!(await hasMore(reader, carry))) {
      await put('write', ({ connection: { sdk, client, bucket }, signal: inner }) =>
        client.send(new sdk.PutObjectCommand({ Bucket: bucket, Key: pathname, Body: part, ContentLength: part.byteLength, ContentType: contentType }), { abortSignal: inner }),
      );
      return total;
    }
    const created = await call('write', signal, ({ connection: { sdk, client, bucket }, signal: inner }) =>
      client.send(new sdk.CreateMultipartUploadCommand({ Bucket: bucket, Key: pathname, ContentType: contentType }), { abortSignal: inner }),
    );
    created.release();
    uploadId = created.result.UploadId;
    if (!uploadId) throw unusable('write', 'no upload id');
    const parts: { ETag: string; PartNumber: number }[] = [];
    for (let number = 1; part.byteLength; number += 1) {
      const current = part;
      const { result, release } = await call('write', signal, ({ connection: { sdk, client, bucket }, signal: inner }) =>
        client.send(new sdk.UploadPartCommand({ Bucket: bucket, Key: pathname, UploadId: uploadId, PartNumber: number, Body: current, ContentLength: current.byteLength }), { abortSignal: inner }),
      );
      release();
      if (!result.ETag) throw unusable('write', 'a part has no ETag');
      parts.push({ ETag: result.ETag, PartNumber: number });
      part = await nextPart(reader, carry, S3_PART_BYTES);
      total += part.byteLength;
      if (total > maxBytes) throw new StorageTooLargeError();
    }
    await put('write', ({ connection: { sdk, client, bucket }, signal: inner }) =>
      client.send(new sdk.CompleteMultipartUploadCommand({ Bucket: bucket, Key: pathname, UploadId: uploadId, MultipartUpload: { Parts: parts } }), { abortSignal: inner }),
    );
    uploadId = undefined;
    return total;
  } catch (error) {
    if (uploadId) {
      const abandoned = uploadId;
      await call('delete', undefined, ({ connection: { sdk, client, bucket }, signal: inner }) =>
        client.send(new sdk.AbortMultipartUploadCommand({ Bucket: bucket, Key: pathname, UploadId: abandoned }), { abortSignal: inner }),
      ).then(({ release }) => release(), () => undefined);
    }
    throw failure('write', error);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Removes each file; one that is already gone is not an error. */
export async function s3Delete(pathnames: readonly string[]): Promise<void> {
  for (const pathname of pathnames) {
    try {
      const { release } = await call('delete', undefined, ({ connection: { sdk, client, bucket }, signal }) =>
        client.send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: pathname }), { abortSignal: signal }),
      );
      release();
    } catch (error) {
      if (isMissingKey(error)) continue;
      throw failure('delete', error);
    }
  }
}
