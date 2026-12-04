'use client';

import { useCallback, useState, type ReactNode } from 'react';

/** Whether an image has finished loading without a picture. One not started yet (`loading="lazy"`) has not. */
export const imageFailed = (image: Pick<HTMLImageElement, 'complete' | 'naturalWidth'>): boolean => image.complete && image.naturalWidth === 0;

/**
 * A Ree's cover, or `children` (its default cover) when it has none or the
 * file cannot be shown. A picture may fail before React listens for it, so
 * that is looked for once as well. Another `src` is tried afresh.
 */
export function CoverImage({ src, alt = '', lazy = false, children }: { src: string | null; alt?: string; lazy?: boolean; children: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null);
  const check = useCallback(
    (image: HTMLImageElement | null) => {
      if (image && src && imageFailed(image)) setFailed(src);
    },
    [src],
  );
  if (!src || failed === src) return <>{children}</>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- /media serves it at its own size, or it is a local file not uploaded yet
    <img key={src} ref={check} src={src} alt={alt} loading={lazy ? 'lazy' : undefined} decoding="async" onError={() => setFailed(src)} />
  );
}
