/**
 * Storage's refusals and failures as responses. Always a 503 that is not
 * cached, never a 404: the file may well be there. The code says only which
 * kind it was; the log line holds no key, link or path.
 */
import type { NextResponse } from 'next/server';
import { fail } from '@/lib/http/respond';
import { StorageCancelledError } from '@/lib/infra/s3';
import { assertStorageWritable, StorageError, StorageReadOnlyError, StorageUnsupportedError } from '@/lib/infra/storage-settings';

/** The response for a `StorageError`; anything else is rethrown. */
export function storageFailure(error: unknown): NextResponse {
  if (!(error instanceof StorageError)) throw error;
  if (!(error instanceof StorageCancelledError)) console.error(`${error.name}: ${error.message}`);
  if (error instanceof StorageReadOnlyError) return fail('storage_read_only', 503);
  if (error instanceof StorageUnsupportedError) return fail('storage_unsupported', 503);
  return fail('storage_unavailable', 503);
}

/** For a route about to change files: the response that refuses it, or null. Asked before anything is written, rate limits included. */
export function storageRefusal(): NextResponse | null {
  try {
    assertStorageWritable();
    return null;
  } catch (error) {
    return storageFailure(error);
  }
}

/** Lets go of a body nobody will read. Cancelling one that has already failed throws, which changes nothing here. */
export async function discard(stream: ReadableStream<Uint8Array> | null): Promise<void> {
  await stream?.cancel().catch(() => undefined);
}

/**
 * A stored file as a response body. Next answers HEAD with the GET handler
 * and drops the body without cancelling it, which would leave the read open.
 */
export async function storedBody(request: Request, stream: ReadableStream<Uint8Array> | null): Promise<ReadableStream<Uint8Array> | null> {
  if (request.method !== 'HEAD') return stream;
  await discard(stream);
  return null;
}
