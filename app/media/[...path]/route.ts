import type { NextRequest } from 'next/server';
import { REE_IMAGE_EXTENSIONS } from '@/lib/constants';
import { isAvatarPath, isReeCoverPath } from '@/lib/domain/ree';
import { streamBlob } from '@/lib/infra/blob';
import { currentUser } from '@/lib/http/session';
import { currentAdministrator } from '@/lib/http/admin';
import { visiblePostImage } from '@/lib/services/post-images';
import { coverVisibleTo } from '@/lib/services/public-rees';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Files out of the private Blob store that are meant to be seen: avatars,
 * shown to anyone who sees the Ree or the user, Ree covers and post images,
 * each behind its own check. Everything else is a 404 for everyone, the kept
 * `videos/` and `video-narration/` files included.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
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
    const thumb = request.nextUrl.searchParams.get('size') === 'thumb' && image.thumbPathname ? await streamBlob(image.thumbPathname) : null;
    const blob = thumb ?? (await streamBlob(image.pathname));
    if (!blob?.contentType || !Object.hasOwn(REE_IMAGE_EXTENSIONS, blob.contentType)) return new Response(null, { status: 404 });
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
    const blob = await streamBlob(pathname);
    if (!blob?.contentType || !Object.hasOwn(REE_IMAGE_EXTENSIONS, blob.contentType)) return new Response(null, { status: 404 });
    return new Response(blob.stream, {
      headers: {
        'content-type': blob.contentType,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  /* Public on purpose (avatars show to anyone who sees the Ree), so only the exact uploader shape and only images. */
  if (segments[0] !== 'avatars' || !isAvatarPath(pathname)) return new Response(null, { status: 404 });
  const blob = await streamBlob(pathname);
  if (!blob?.contentType || !Object.hasOwn(REE_IMAGE_EXTENSIONS, blob.contentType)) return new Response(null, { status: 404 });
  return new Response(blob.stream, {
    headers: {
      'content-type': blob.contentType,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    },
  });
}
