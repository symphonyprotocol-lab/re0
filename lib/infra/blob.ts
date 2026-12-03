/**
 * The private file store: Vercel Blob, or an S3-compatible one with
 * STORAGE_DRIVER=s3 (storage-settings.ts, docs/storage.md).
 *
 * Browsers upload with a ticket scoped to one pathname, type and size
 * (`uploadTicket`). With Vercel Blob the bytes go straight to it, which keeps
 * files off the 4.5 MB function body limit. With S3 they go to the app
 * (`uploadUrl`, app/api/storage/upload), which writes them to the store: the
 * store itself is never reachable from outside.
 */
import { BlobNotFoundError, del, get, head, put } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import { assertBlobPathname } from '@/lib/domain/blob-path';
import { seal, unseal } from '@/lib/infra/crypto/sealed';
import { byteRange, s3Delete, s3Describe, s3Read, s3Write } from '@/lib/infra/s3';
import { assertStorageWritable, storageDriver, vercelBlobToken as token } from '@/lib/infra/storage-settings';

/* Every pathname this module and `blob-access.ts` touch passes `assertBlobPathname`. */
export { assertBlobPathname };

export interface UploadTicket {
  pathname: string;
  token: string;
  /** STORAGE_DRIVER=s3: where the browser PUTs the file instead (lib/client/put-file.ts). */
  uploadUrl?: string;
}

/** What an S3 upload ticket holds, sealed: pathname, types, size limit, expiry. */
export interface StorageUploadGrant {
  pathname: string;
  contentTypes: string[];
  maxBytes: number;
  expiresAt: number;
}

export async function uploadTicket(
  pathname: string,
  options: { contentTypes: string[]; maxBytes: number; ttlSeconds?: number },
): Promise<UploadTicket> {
  assertStorageWritable();
  assertBlobPathname(pathname);
  const validUntil = Date.now() + (options.ttlSeconds ?? 15 * 60) * 1000;
  if (storageDriver() === 's3') {
    const grant: StorageUploadGrant = { pathname, contentTypes: options.contentTypes, maxBytes: options.maxBytes, expiresAt: validUntil };
    const token = await seal('storage-upload', grant);
    return { pathname, token, uploadUrl: `/api/storage/upload?ticket=${encodeURIComponent(token)}` };
  }
  const clientToken = await generateClientTokenFromReadWriteToken({
    token: token(),
    pathname,
    allowedContentTypes: options.contentTypes,
    maximumSizeInBytes: options.maxBytes,
    validUntil,
    addRandomSuffix: false,
    allowOverwrite: false,
  });
  return { pathname, token: clientToken };
}

export async function readBlob(pathname: string): Promise<Uint8Array | null> {
  assertBlobPathname(pathname);
  if (storageDriver() === 's3') {
    const found = await s3Read(pathname);
    return found && found !== 'unsatisfiable' ? new Uint8Array(await new Response(found.stream).arrayBuffer()) : null;
  }
  const result = await get(pathname, { access: 'private', token: token(), useCache: false });
  if (!result || result.statusCode !== 200) return null;
  return new Uint8Array(await new Response(result.stream).arrayBuffer());
}

/** An S3 upload ticket's grant, or null when it is not one, was altered or has expired. */
export async function openUploadTicket(token: string | null, now = Date.now()): Promise<StorageUploadGrant | null> {
  const grant = await unseal<StorageUploadGrant>('storage-upload', token);
  if (!grant || typeof grant.pathname !== 'string' || !Array.isArray(grant.contentTypes) || !Number.isSafeInteger(grant.maxBytes)) return null;
  if (typeof grant.expiresAt !== 'number' || grant.expiresAt < now) return null;
  assertBlobPathname(grant.pathname);
  return grant;
}

/**
 * The bytes of an S3 upload, from the app's upload route: never over a file
 * that is already there (as Vercel's tickets, `allowOverwrite: false`), and
 * never more than the ticket allows. Resolves to false when the file exists.
 */
export async function writeUpload(grant: StorageUploadGrant, body: ReadableStream<Uint8Array>, contentType: string, signal?: AbortSignal): Promise<boolean> {
  assertStorageWritable();
  assertBlobPathname(grant.pathname);
  if (await s3Describe(grant.pathname, signal)) return false;
  await s3Write(grant.pathname, body, { contentType, maxBytes: grant.maxBytes, signal });
  return true;
}

export async function writeNarration(pathname: string, wav: Buffer): Promise<void> {
  assertStorageWritable();
  assertBlobPathname(pathname);
  if (storageDriver() === 's3') {
    await s3Write(pathname, new Uint8Array(wav.buffer, wav.byteOffset, wav.byteLength), { contentType: 'audio/wav' });
    return;
  }
  await put(pathname, wav, { access: 'private', contentType: 'audio/wav', addRandomSuffix: false, token: token() });
}

/** Streamed, for serving avatars without buffering them. Cancel `stream` if it will not be read. With S3, `signal` ends the read. */
export async function streamBlob(
  pathname: string,
  signal?: AbortSignal,
): Promise<{ stream: ReadableStream<Uint8Array>; contentType: string | null } | null> {
  assertBlobPathname(pathname);
  if (storageDriver() === 's3') {
    const found = await s3Read(pathname, { signal });
    return found && found !== 'unsatisfiable' ? { stream: found.stream, contentType: found.contentType } : null;
  }
  const result = await get(pathname, { access: 'private', token: token() });
  if (!result || result.statusCode !== 200) return null;
  return { stream: result.stream, contentType: result.blob.contentType ?? null };
}

/**
 * A private blob with a byte range passed through (audio seeking): status
 * 206 and `content-range` when the store honoured the range, else 200.
 * With S3, a range past the end of the file is a 416 without a body, and
 * `signal` ends the read.
 */
export async function streamBlobRange(
  pathname: string,
  range: string | null,
  signal?: AbortSignal,
): Promise<{ body: ReadableStream<Uint8Array> | null; status: number; headers: Headers } | null> {
  assertBlobPathname(pathname);
  if (storageDriver() === 's3') return s3Range(pathname, range, signal);
  const safeRange = range && /^bytes=\d*-\d*$/.test(range) ? range : null;
  const result = await get(pathname, { access: 'private', token: token(), ...(safeRange ? { headers: { range: safeRange } } : {}) });
  if (!result || result.statusCode !== 200) return null;
  const headers = new Headers({ 'accept-ranges': 'bytes', 'content-type': result.blob.contentType ?? 'application/octet-stream' });
  for (const name of ['content-length', 'content-range']) {
    const value = result.headers.get(name);
    if (value) headers.set(name, value);
  }
  return { body: result.stream, status: result.headers.get('content-range') ? 206 : 200, headers };
}

async function s3Range(pathname: string, range: string | null, signal?: AbortSignal): Promise<{ body: ReadableStream<Uint8Array> | null; status: number; headers: Headers } | null> {
  const found = await s3Read(pathname, { range: byteRange(range), signal });
  if (!found) return null;
  if (found === 'unsatisfiable') {
    /* The size the answer must give; also whether the file is there at all. */
    const info = await s3Describe(pathname, signal);
    return info && { body: null, status: 416, headers: new Headers({ 'accept-ranges': 'bytes', 'content-range': `bytes */${info.size}` }) };
  }
  const headers = new Headers({ 'accept-ranges': 'bytes', 'content-type': found.contentType ?? 'application/octet-stream', 'content-length': String(found.length) });
  if (found.contentRange) headers.set('content-range', found.contentRange);
  return { body: found.stream, status: found.contentRange ? 206 : 200, headers };
}

export async function blobSize(pathname: string): Promise<number | null> {
  assertBlobPathname(pathname);
  if (storageDriver() === 's3') return (await s3Describe(pathname))?.size ?? null;
  try {
    return (await head(pathname, { token: token() })).size;
  } catch (error) {
    if (error instanceof BlobNotFoundError) return null;
    throw error;
  }
}

export async function deleteBlob(pathname: string): Promise<void> {
  assertStorageWritable();
  assertBlobPathname(pathname);
  if (storageDriver() === 's3') return s3Delete([pathname]);
  await del(pathname, { token: token() });
}
