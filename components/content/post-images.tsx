'use client';

import { useState } from 'react';
import { Dialog } from '@/components/ui/kit/dialog';
import { Button, buttonClass } from '@/components/ui/kit/parts';
import { Icon } from '@/components/ui/icons';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import './post-images.css';

/**
 * A post's images on its page. Each is a link to the image itself, which a
 * plain click opens here instead, in a window that goes through them all.
 */
export function PostImages({ images }: { images: readonly { url: string }[] }) {
  const { t } = useI18n();
  const m = t.posts.images;
  const [at, setAt] = useState<number | null>(null);
  if (images.length === 0) return null;
  const alt = (index: number) => fill(m.alt, { n: index + 1 });
  const step = (by: number) => setAt((current) => (current === null ? null : Math.min(images.length - 1, Math.max(0, current + by))));
  return (
    <>
      <ul className="pimg-grid" aria-label={fill(m.count, { n: images.length })}>
        {images.map((image, index) => (
          <li key={image.url}>
            <a
              href={image.url}
              target="_blank"
              rel="noopener"
              aria-label={`${alt(index)} · ${m.open}`}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                setAt(index);
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- private media, served per viewer */}
              <img src={image.url} alt={alt(index)} loading="lazy" />
            </a>
          </li>
        ))}
      </ul>
      <Dialog
        open={at !== null}
        onClose={() => setAt(null)}
        title={at === null ? '' : alt(at)}
        subtitle={at === null || images.length === 1 ? undefined : `${at + 1} / ${images.length}`}
        footer={
          at !== null && (
            <div className="pimg-foot">
              {images.length > 1 && (
                <>
                  <Button look="white" aria-disabled={at === 0} onClick={() => step(-1)}>
                    {t.content.images.previous}
                  </Button>
                  <Button look="white" aria-disabled={at === images.length - 1} onClick={() => step(1)}>
                    {t.content.images.next}
                  </Button>
                </>
              )}
              <a className={buttonClass('white')} href={images[at]!.url} target="_blank" rel="noopener">
                <Icon name="external" className="" />
                {m.open}
              </a>
            </div>
          )
        }
      >
        {at !== null && (
          <div className="pimg-full">
            {/* eslint-disable-next-line @next/next/no-img-element -- private media, served per viewer */}
            <img src={images[at]!.url} alt={alt(at)} />
          </div>
        )}
      </Dialog>
    </>
  );
}

/** A card's picture: the first image's small copy, and how many there are. */
export function PostImageThumb({ images }: { images: readonly { url: string; thumbUrl: string }[] }) {
  const { t } = useI18n();
  if (images.length === 0) return null;
  return (
    <span className="pimg-thumb" title={fill(t.posts.images.count, { n: images.length })}>
      {/* eslint-disable-next-line @next/next/no-img-element -- private media, served per viewer */}
      <img src={images[0]!.thumbUrl} alt={fill(t.posts.images.alt, { n: 1 })} loading="lazy" />
      {images.length > 1 && (
        <small>
          <span aria-hidden="true">{images.length}</span>
          <span className="ui-sr">{fill(t.posts.images.count, { n: images.length })}</span>
        </small>
      )}
    </span>
  );
}
