'use client';

import { useCallback, useState, type ReactNode } from 'react';

/** Whether a picture has ended loading with nothing to show. One that has not started (`loading="lazy"`) or is on its way has not. */
export const pictureFailed = (image: Pick<HTMLImageElement, 'complete' | 'naturalWidth'>): boolean => image.complete && image.naturalWidth === 0;

/**
 * A picture, or `children` (the initials) when it cannot be shown: never
 * both, so nothing shows behind a transparent one. It is asked for once.
 * Each address starts afresh, so an old one's late error is not the new one's.
 */
export function AvatarPicture({ src, children }: { src: string; children: ReactNode }) {
  return (
    <Picture key={src} src={src}>
      {children}
    </Picture>
  );
}

function Picture({ src, children }: { src: string; children: ReactNode }) {
  const [failed, setFailed] = useState(false);
  /* It may have failed before React listened for it. */
  const check = useCallback((image: HTMLImageElement | null) => {
    if (image && pictureFailed(image)) setFailed(true);
  }, []);
  if (failed) return children;
  // eslint-disable-next-line @next/next/no-img-element -- /media serves it at its own size
  return <img ref={check} src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}
