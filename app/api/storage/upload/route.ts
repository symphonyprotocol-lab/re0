import type { NextRequest } from 'next/server';
import { fail, json } from '@/lib/http/respond';
import { storageFailure } from '@/lib/http/storage';
import { openUploadTicket, writeUpload } from '@/lib/infra/blob';
import { StorageTooLargeError } from '@/lib/infra/s3';
import { storageDriver } from '@/lib/infra/storage-settings';

export const dynamic = 'force-dynamic';

/**
 * `PUT /api/storage/upload?ticket=…` with the file as the body: where a
 * browser sends an upload when STORAGE_DRIVER=s3 (lib/infra/blob.ts
 * `uploadTicket`). The sealed ticket is the permission, as Vercel's client
 * token is: one pathname, its types and size, for a limited time. The file
 * is never written over one that is there, and a body larger than the
 * ticket allows is refused and not kept. With Vercel Blob this is a 404.
 */
export async function PUT(request: NextRequest) {
  if (storageDriver() !== 's3') return fail('not_found', 404);
  const grant = await openUploadTicket(request.nextUrl.searchParams.get('ticket'));
  if (!grant) return fail('invalid_ticket', 403);
  const contentType = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!grant.contentTypes.includes(contentType)) return fail('invalid_content_type', 415);
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > grant.maxBytes) return fail('too_large', 413);
  if (!request.body) return fail('empty', 400);
  try {
    if (!(await writeUpload(grant, request.body, contentType, request.signal))) return fail('exists', 409);
    return json({ pathname: grant.pathname });
  } catch (error) {
    if (error instanceof StorageTooLargeError) return fail('too_large', 413);
    return storageFailure(error);
  }
}
