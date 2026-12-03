import type { NextRequest } from 'next/server';
import { REE_IMAGE_EXTENSIONS } from '@/lib/constants';
import { isAvatarPath, isReeCoverPath } from '@/lib/domain/ree';
import { streamBlob, streamBlobRange } from '@/lib/infra/blob';
import { discard, storageFailure, storedBody } from '@/lib/http/storage';
import { currentUser } from '@/lib/http/session';
import { currentAdministrator } from '@/lib/http/admin';
import { visiblePostImage } from '@/lib/services/post-images';
import { coverVisibleTo } from '@/lib/services/public-rees';
import { exportVisibleTo, narrationVisibleTo } from '@/lib/services/video';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Only images are served; anything else is left unread. */
async function served(request: NextRequest, blob: Awaited<ReturnType<typeof streamBlob>>): Promise<{ stream: ReadableStream<Uint8Array> | null; contentType: string } | null> {
  if (!blob) return null;
  if (!blob.contentType || !Object.hasOwn(REE_IMAGE_EXTENSIONS, blob.contentType)) {
    await discard(blob.stream);
    return null;
  }
  return { stream: await storedBody(request, blob.stream), contentType: blob.contentType };
}

/** Storage that cannot answer is a plain 503, after every check below, and never a 404. */
export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  try {
    return await media(request, context);
  } catch (error) {
    return storageFailure(error);
  }
}

/**
 * Files out of the private store that are meant to be seen: avatars,
 * shown to anyone who sees the Ree or the user, and (step 7) exported
 * introduction MP4s, which the owner downloads and shares. Both pathnames
 * carry random ids. Video access follows the Ree’s current publication status. Videos pass
 * byte ranges through for seeking; `?download=1` saves instead of playing.
 */
async function media(request: NextRequest, context: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const segments = (await context.params).path;
  /* Route params arrive decoded; decoding again would throw on a literal '%'. */
  const pathname = segments.join('/');
  /*
   * A post's image: `/media/post-images/<post_image id>` -- the row, not the
   * stored pathname (it names the author), to whoever may read the post
   * (lib/services/post-images.ts); never cached for long, nor at all
   * with a console session, whose every request is checked. `?size=thumb`
   * is its small copy for the feed, behind the same check, or the image
   * itself when it has none (older posts) or that copy cannot be read.
   */
  if (segments[0] === 'post-images') {
    if (segments.length !== 2 || !ID.test(segments[1]!)) return new Response(null, { status: 404 });
    const [viewer, administrator] = await Promise.all([currentUser(), currentAdministrator()]);
    const image = await visiblePostImage(segments[1]!, viewer?.id ?? null, Boolean(administrator));
    if (!image) return new Response(null, { status: 404 });
    const thumb = request.nextUrl.searchParams.get('size') === 'thumb' && image.thumbPathname ? await streamBlob(image.thumbPathname, request.signal) : null;
    const blob = await served(request, thumb ?? (await streamBlob(image.pathname, request.signal)));
    if (!blob) return new Response(null, { status: 404 });
    return new Response(blob.stream, {
      headers: {
        'content-type': blob.contentType,
        /* Briefly: a post taken down stops showing its images within minutes, even in a browser that saw them. An administrator's copy is not kept. */
        'cache-control': administrator ? 'private, no-store' : 'private, max-age=300',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'",
      },
    });
  }
  /*
   * Each segment must be a plain name: the Blob SDK pastes the pathname into
   * a URL, where a decoded `%2e%2e`, `/`, `\\`, `?` or `#` would address a
   * different object than the one checked below.
   */
  if (segments.length !== 3 || segments.some((segment) => /[%/\\?#]/.test(segment)) || pathname.includes('..')) {
    return new Response(null, { status: 404 });
  }

  if (segments[0] === 'ree-covers') {
    const reeId = segments[1]!;
    if (!isReeCoverPath(pathname, reeId)) return new Response(null, { status: 404 });
    const viewer = await currentUser();
    if (!(await coverVisibleTo(reeId, pathname, viewer?.id ?? null))) return new Response(null, { status: 404 });
    const blob = await served(request, await streamBlob(pathname, request.signal));
    if (!blob) return new Response(null, { status: 404 });
    return new Response(blob.stream, {
      headers: {
        'content-type': blob.contentType,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  if (segments[0] === 'video-narration') {
    const [, reeId, file] = segments;
    if (!ID.test(reeId!) || !file!.endsWith('.wav') || !ID.test(file!.slice(0, -4))) return new Response(null, { status: 404 });
    const viewer = await currentUser();
    if (!(await narrationVisibleTo(reeId!, file!.slice(0, -4), viewer?.id ?? null))) return new Response(null, { status: 404 });
    const blob = await streamBlobRange(pathname, request.headers.get('range'), request.signal);
    if (!blob) return new Response(null, { status: 404 });
    blob.headers.set('content-type', 'audio/wav');
    blob.headers.set('cache-control', 'private, no-store');
    blob.headers.set('x-content-type-options', 'nosniff');
    return new Response(blob.body, { status: blob.status, headers: blob.headers });
  }

  if (segments[0] === 'videos') {
    const [, reeId, file] = segments;
    if (!ID.test(reeId!) || !file!.endsWith('.mp4') || !ID.test(file!.slice(0, -4))) return new Response(null, { status: 404 });
    /* Only a finished export: an upload that landed after its export was cancelled or abandoned is never served. */
    const viewer = await currentUser();
    if (!(await exportVisibleTo(reeId!, file!.slice(0, -4), viewer?.id ?? null))) return new Response(null, { status: 404 });
    const blob = await streamBlobRange(pathname, request.headers.get('range'), request.signal);
    if (!blob) return new Response(null, { status: 404 });
    blob.headers.set('content-type', 'video/mp4');
    blob.headers.set('cache-control', 'private, no-store');
    blob.headers.set('x-content-type-options', 'nosniff');
    if (request.nextUrl.searchParams.get('download') === '1') blob.headers.set('content-disposition', 'attachment; filename="re0-introduction.mp4"');
    return new Response(blob.body, { status: blob.status, headers: blob.headers });
  }

  /* Public on purpose (avatars show to anyone who sees the Ree), so only the exact uploader shape and only images. */
  if (segments[0] !== 'avatars' || !isAvatarPath(pathname)) return new Response(null, { status: 404 });
  const blob = await served(request, await streamBlob(pathname, request.signal));
  if (!blob) return new Response(null, { status: 404 });
  return new Response(blob.stream, {
    headers: {
      'content-type': blob.contentType,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    },
  });
}
