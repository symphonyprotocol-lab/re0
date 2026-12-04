import type { NextRequest } from 'next/server';
import { REE_IMAGE_EXTENSIONS } from '@/lib/constants';
import { discard, storageFailure, storedBody } from '@/lib/http/storage';
import { openReadTicket } from '@/lib/infra/blob-access';
import { streamBlob } from '@/lib/infra/blob';
import { storageDriver } from '@/lib/infra/storage-settings';

export const dynamic = 'force-dynamic';

/**
 * `GET /api/storage/file?ticket=…`: what a signed link (lib/infra/blob-access.ts
 * `signedReadUrl`) opens when STORAGE_DRIVER=s3, until the ticket expires.
 * Images only, never cached; a ticket that is wrong or old is a 404, the
 * same as a file that is gone. With Vercel Blob this is a 404.
 */
export async function GET(request: NextRequest) {
  if (storageDriver() !== 's3') return new Response(null, { status: 404 });
  const pathname = await openReadTicket(request.nextUrl.searchParams.get('ticket'));
  if (!pathname) return new Response(null, { status: 404 });
  try {
    const blob = await streamBlob(pathname, request.signal);
    if (!blob) return new Response(null, { status: 404 });
    if (!blob.contentType || !Object.hasOwn(REE_IMAGE_EXTENSIONS, blob.contentType)) {
      await discard(blob.stream);
      return new Response(null, { status: 404 });
    }
    return new Response(await storedBody(request, blob.stream), {
      headers: { 'content-type': blob.contentType, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' },
    });
  } catch (error) {
    return storageFailure(error);
  }
}
