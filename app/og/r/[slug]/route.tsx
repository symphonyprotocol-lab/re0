import type { NextRequest } from 'next/server';
import { reeOpenGraphImage } from '@/lib/og/ree-image';

/**
 * A public Ree's link preview, `/og/r/<slug>?v=<version>` (lib/og/ree-image.tsx).
 * A plain route like a post's (app/og/p/[id]), not an `opengraph-image`
 * file beside each page: those gave the Ree page and the share page an
 * address each for one picture, named by a hash of the file rather than
 * of the Ree, and no way to answer a conditional request. The old
 * addresses move here (next.config.mjs).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  return reeOpenGraphImage((await params).slug, request.nextUrl.searchParams.get('v'), request.headers.get('if-none-match'));
}
