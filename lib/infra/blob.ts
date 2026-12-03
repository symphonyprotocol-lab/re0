/**
 * The private file store: Vercel Blob, or an S3-compatible one with
 * STORAGE_DRIVER=s3 (storage-settings.ts, docs/storage.md).
 *
 * With Vercel Blob, browsers upload straight to it with a token
 * scoped to one pathname, type and size (`uploadTicket`), which keeps files
 * off the 4.5 MB function body limit; the server reads them back with the
 * read-write token. With S3 only the reads work so far: whatever changes
 * files is refused first (`assertStorageWritable`).
 */
import { BlobNotFoundError, del, get, head, put } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import { assertBlobPathname } from '@/lib/domain/blob-path';
import { byteRange, s3Describe, s3Read } from '@/lib/infra/s3';
import { assertStorageWritable, storageDriver, vercelBlobToken as token } from '@/lib/infra/storage-settings';

/* Every pathname this module and `blob-access.ts` touch passes `assertBlobPathname`. */
export { assertBlobPathname };

export interface UploadTicket {
  pathname: string;
  token: string;
}

export async function uploadTicket(
  pathname: string,
  options: { contentTypes: string[]; maxBytes: number; ttlSeconds?: number },
): Promise<UploadTicket> {
  assertStorageWritable();
  assertBlobPathname(pathname);
  const clientToken = await generateClientTokenFromReadWriteToken({
    token: token(),
    pathname,
    allowedContentTypes: options.contentTypes,
    maximumSizeInBytes: options.maxBytes,
    validUntil: Date.now() + (options.ttlSeconds ?? 15 * 60) * 1000,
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

export async function writeNarration(pathname: string, wav: Buffer): Promise<void> {
  assertStorageWritable();
  assertBlobPathname(pathname);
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
  await del(pathname, { token: token() });
}
