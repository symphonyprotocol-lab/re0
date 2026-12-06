'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CoverImage } from '@/components/ree-form/cover-image';
import { DefaultCover } from '@/components/rees/default-cover';
import { Dialog } from '@/components/ui/kit/dialog';
import { Icon } from '@/components/ui/icons';
import { Button, Loading, Note } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { REE_COVER_MAX_BYTES, REE_IMAGE_EXTENSIONS } from '@/lib/constants';
import { imageCrop } from '@/lib/domain/image-crop';
import './ree-form.css';

const ACCEPT = Object.keys(REE_IMAGE_EXTENSIONS).join(',');
const WIDTH = 1280;
const HEIGHT = 720;
const CENTER = { zoom: 1, x: 0, y: 0 };
const DIRECTIONS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Where to show a cover from: its saved pathname, a picked file not uploaded yet, or nothing. */
export function useCoverSrc(value: File | string | null): string | null {
  const [local, setLocal] = useState<{ file: File; url: string } | null>(null);
  useEffect(() => {
    if (!(value instanceof File)) return;
    const url = URL.createObjectURL(value);
    setLocal({ file: value, url });
    return () => URL.revokeObjectURL(url);
  }, [value]);
  if (typeof value === 'string') return `/media/${value}`;
  return local && local.file === value ? local.url : null;
}

/**
 * A Ree's 16:9 cover. A picked image is cropped here first and uploaded
 * with the form; `value` is that file, the saved pathname, or null for the
 * default cover.
 */
export function CoverField({ id, value, name, color, disabled, onChange, page = false }: {
  /** 设置 (mock `.cov-up`): 更换封面 always. Without it, 新建 Ree's wizard: 上传封面 until there is one. Both: 移除封面 as a text button, the hint underneath. */
  page?: boolean;
  /** The Ree's own id: the default cover is drawn from it. */
  id: string;
  value: File | string | null;
  name: string;
  color: string;
  disabled: boolean;
  onChange: (file: File | null) => void;
}) {
  const { t } = useI18n();
  const c = t.reeSetup.settings.cover;
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [cropping, setCropping] = useState<File | null>(null);
  const src = useCoverSrc(value);

  function pick(file: File) {
    setError('');
    if (!Object.hasOwn(REE_IMAGE_EXTENSIONS, file.type) || !file.size || file.size > REE_COVER_MAX_BYTES) return setError(c.invalid);
    setCropping(file);
  }

  return (
    <div className="ui-field" role="group" aria-labelledby="ree-cover-label">
      <span className="ui-field-label" id="ree-cover-label">
        {t.reeSetup.page.cover} <small>16:9</small>
      </span>
      <div className="rform-cover">
        <CoverImage src={src} alt={c.label}>
          <DefaultCover id={id} name={name} color={color} alt={c.defaultLabel} />
        </CoverImage>
      </div>
      {page ? (
        <div className="rform-row">
          <Button small icon="image" disabled={disabled} onClick={() => input.current?.click()}>
            {t.reeSetup.page.coverChange}
          </Button>
          {value && (
            <button
              type="button"
              className="rform-text-btn"
              disabled={disabled}
              onClick={() => {
                setError('');
                onChange(null);
              }}
            >
              <Icon name="trash" className="" />
              {c.remove}
            </button>
          )}
        </div>
      ) : (
      <div className="rform-row">
        <Button small icon="image" disabled={disabled} onClick={() => input.current?.click()}>
          {value ? c.replace : c.upload}
        </Button>
        {value && (
          <button
            type="button"
            className="rform-text-btn"
            disabled={disabled}
            onClick={() => {
              setError('');
              onChange(null);
            }}
          >
            <Icon name="trash" className="" />
            {c.remove}
          </button>
        )}
      </div>
      )}
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) pick(file);
        }}
      />
      {error && (
        <p className="ui-field-error" role="alert">
          {error}
        </p>
      )}
      <p className="ui-field-hint">{page ? t.reeSetup.page.coverHint : t.reeCreate.wizard.coverHint}</p>
      <CoverCrop
        page={page}
        key={cropping ? `${cropping.name}-${cropping.lastModified}` : 'closed'}
        file={cropping}
        onCancel={() => setCropping(null)}
        onApply={(file) => {
          onChange(file);
          setCropping(null);
        }}
      />
    </div>
  );
}

/** Drag, arrow keys (Shift for bigger steps) or the slider; what is in the frame becomes a 1280 × 720 file. */
function CoverCrop({ file, onApply, onCancel, page = false }: { file: File | null; onApply: (file: File) => void; onCancel: () => void; page?: boolean }) {
  const { t } = useI18n();
  const c = t.reeSetup.settings.cover;
  const f = t.reeSetup.fields;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; clientX: number; clientY: number; x: number; y: number } | null>(null);
  const live = useRef(true);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [crop, setCrop] = useState(CENTER);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'read' | 'export' | null>(null);
  const zoomLabel = `${Math.round(crop.zoom * 100)}%`;

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const loaded = new Image();
    loaded.onload = () => {
      if (loaded.naturalWidth && loaded.naturalHeight) setImage(loaded);
      else setError('read');
    };
    loaded.onerror = () => setError('read');
    loaded.src = url;
    return () => {
      loaded.onload = loaded.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useLayoutEffect(() => {
    const brush = canvasRef.current?.getContext('2d');
    if (!brush || !image) return;
    const { left, top, width, height } = imageCrop(image.naturalWidth, image.naturalHeight, WIDTH, HEIGHT, crop.zoom, crop.x, crop.y);
    brush.clearRect(0, 0, WIDTH, HEIGHT);
    brush.drawImage(image, left, top, width, height);
  }, [image, crop]);

  function place(zoom: number, x: number, y: number) {
    if (!image || busy) return;
    const rect = imageCrop(image.naturalWidth, image.naturalHeight, WIDTH, HEIGHT, zoom, x, y);
    setCrop({ zoom, x: rect.x, y: rect.y });
  }

  async function apply() {
    const canvas = canvasRef.current;
    if (!canvas || !image || busy) return;
    setBusy(true);
    setError(null);
    try {
      /* A browser that cannot write WebP answers PNG, which still fits the limit at this size. */
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.92));
      /* Closed meanwhile: the cover stays as it was. */
      if (!live.current) return;
      if (!blob?.size || blob.size > REE_COVER_MAX_BYTES || !Object.hasOwn(REE_IMAGE_EXTENSIONS, blob.type)) {
        setError('export');
        return;
      }
      onApply(new File([blob], `cover.${REE_IMAGE_EXTENSIONS[blob.type as keyof typeof REE_IMAGE_EXTENSIONS]}`, { type: blob.type }));
    } catch {
      if (live.current) setError('export');
    } finally {
      if (live.current) setBusy(false);
    }
  }

  return (
    <Dialog
      open={file !== null}
      onClose={onCancel}
      icon="image"
      title={c.cropTitle}
      subtitle={page ? t.reeSetup.page.cropHint : c.cropHint}
      footer={
        <>
          <Button look={page ? 'secondary' : 'white'} onClick={onCancel}>
            {t.common.actions.cancel}
          </Button>
          <Button look="primary" busy={busy} disabled={!image} onClick={() => void apply()}>
            {page ? t.reeSetup.page.cropUse : c.cropUse}
          </Button>
        </>
      }
    >
      <div className={page ? 'rform-crop is-page' : 'rform-crop'}>
        <div className="rform-cropbox">
        <canvas
          ref={canvasRef}
          width={WIDTH}
          height={HEIGHT}
          tabIndex={image ? 0 : undefined}
          role="img"
          aria-label={c.cropPreview}
          className={image ? 'rform-movable' : undefined}
          onPointerDown={(event) => {
            if (event.button !== 0 || drag.current || !image || busy) return;
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: crop.x, y: crop.y };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start || start.id !== event.pointerId) return;
            const scale = WIDTH / event.currentTarget.getBoundingClientRect().width;
            place(crop.zoom, start.x + (event.clientX - start.clientX) * scale, start.y + (event.clientY - start.clientY) * scale);
          }}
          onLostPointerCapture={(event) => {
            if (drag.current?.id === event.pointerId) drag.current = null;
          }}
          onKeyDown={(event) => {
            const direction = DIRECTIONS[event.key];
            if (!direction) return;
            event.preventDefault();
            const step = event.shiftKey ? 32 : 8;
            place(crop.zoom, crop.x + direction[0] * step, crop.y + direction[1] * step);
          }}
        />
        </div>
        {image && page ? (
          <label className="ui-field">
            <span className="ui-field-label">
              {f.cropZoom} <small>{zoomLabel}</small>
            </span>
            <input type="range" className="rform-range" min={1} max={3} step={0.01} value={crop.zoom} aria-valuetext={zoomLabel} disabled={busy} onChange={(event) => place(Number(event.target.value), crop.x, crop.y)} />
          </label>
        ) : image ? (
          <div className="rform-row">
            <label className="rform-slider">
              {f.cropZoom}
              <input type="range" min={1} max={3} step={0.01} value={crop.zoom} aria-valuetext={zoomLabel} disabled={busy} onChange={(event) => place(Number(event.target.value), crop.x, crop.y)} />
              <span aria-hidden="true">{zoomLabel}</span>
            </label>
            <Button small disabled={busy} onClick={() => setCrop(CENTER)}>
              {f.cropReset}
            </Button>
          </div>
        ) : (
          !error && <Loading>{c.cropLoading}</Loading>
        )}
        {error && (
          <Note tone="err" role="alert">
            {error === 'read' ? c.cropUnreadable : c.cropFailed}
          </Note>
        )}
      </div>
    </Dialog>
  );
}
