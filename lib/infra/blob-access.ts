/**
 * The private store beyond `blob.ts`'s reads (step 6, identity images): what an
 * uploaded object is, short-lived signed links an administrator's browser
 * opens directly, and listing / deleting by prefix for the retention purge.
 *
 * A signed link is a presigned GET scoped to one pathname that the Blob CDN
 * refuses (403) once `validUntil` passes; `useCache: false` reads origin,
 * so a deleted image is gone at once rather than served from cache. With
 * STORAGE_DRIVER=s3 the link is to the app (app/api/storage/file), with a
 * sealed ticket for that one pathname and time, and never to the bucket.
 */
import { BlobNotFoundError, del, head, issueSignedToken, list, presignUrl } from '@vercel/blob';
import { assertBlobPathname } from '@/lib/domain/blob-path';
import { seal, unseal } from '@/lib/infra/crypto/sealed';
import { s3Delete, s3Describe, s3List } from '@/lib/infra/s3';
import { assertStorageWritable, storageDriver, vercelBlobToken as token } from '@/lib/infra/storage-settings';

export async function blobInfo(pathname: string): Promise<{ size: number; contentType: string } | null> {
  assertBlobPathname(pathname);
  if (storageDriver() === 's3') {
    const info = await s3Describe(pathname);
    return info && { size: info.size, contentType: info.contentType ?? '' };
  }
  try {
    const info = await head(pathname, { token: token() });
    return { size: info.size, contentType: info.contentType };
  } catch (error) {
    if (error instanceof BlobNotFoundError) return null;
    throw error;
  }
}

export async function signedReadUrl(pathname: string, ttlSeconds: number, now = Date.now()): Promise<{ url: string; expiresAt: Date }> {
  assertBlobPathname(pathname);
  const validUntil = now + ttlSeconds * 1000;
  if (storageDriver() === 's3') {
    const ticket = await seal('storage-read', { pathname, expiresAt: validUntil });
    return { url: `/api/storage/file?ticket=${encodeURIComponent(ticket)}`, expiresAt: new Date(validUntil) };
  }
  const signed = await issueSignedToken({ token: token(), pathname, operations: ['get'], validUntil });
  const { presignedUrl } = await presignUrl(signed, { operation: 'get', pathname, validUntil, access: 'private', useCache: false });
  return { url: presignedUrl, expiresAt: new Date(validUntil) };
}

export async function listByPrefix(prefix: string, options: { cursor?: string; limit?: number } = {}) {
  if (storageDriver() === 's3') return s3List(prefix, options);
  const page = await list({ prefix, cursor: options.cursor, limit: options.limit, token: token() });
  return {
    blobs: page.blobs.map((blob) => ({ pathname: blob.pathname, uploadedAt: blob.uploadedAt })),
    cursor: page.hasMore ? page.cursor : null,
  };
}

/** The pathname a `signedReadUrl` ticket names, or null when it is not one, was altered or has expired. */
export async function openReadTicket(token: string | null, now = Date.now()): Promise<string | null> {
  const grant = await unseal<{ pathname: string; expiresAt: number }>('storage-read', token);
  if (!grant || typeof grant.pathname !== 'string' || typeof grant.expiresAt !== 'number' || grant.expiresAt < now) return null;
  assertBlobPathname(grant.pathname);
  return grant.pathname;
}

/** Deleting what is already gone is not an error. */
export async function deleteBlobs(pathnames: readonly string[]): Promise<void> {
  /* Before the empty list too: "nothing to delete" must not pass for a clean-up that ran. */
  assertStorageWritable();
  if (!pathnames.length) return;
  pathnames.forEach(assertBlobPathname);
  if (storageDriver() === 's3') return s3Delete(pathnames);
  await del([...pathnames], { token: token() });
}
