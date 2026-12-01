'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { uploadToBlob } from '@/lib/client/upload';
import { AVATAR_SIZE, AVATAR_SOURCE_MAX_BYTES } from '@/lib/constants';
import { imageCrop } from '@/lib/domain/image-crop';
import './ree-form.css';

const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * A Ree's avatar. A picked image is cropped to 512 × 512 here and uploaded
 * by 使用此头像; the form saves its pathname with everything else, so
 * leaving the form keeps the old one. `onCropping` says while a crop is
 * open: the form does not save past it.
 */
export function AvatarField({ value, ree, onChange, onCropping }: {
  value: string | null;
  ree: { id: string; name: string; color: string };
  onChange: (pathname: string | null) => void;
  onCropping: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const f = t.reeSetup.fields;
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  /* Zoom 1–3; position −100…100 of the room the zoom leaves. */
  const [crop, setCrop] = useState({ zoom: 1, x: 0, y: 0 });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const cropping = image !== null;
  const report = useRef(onCropping);
  useEffect(() => {
    report.current = onCropping;
  });
  useEffect(() => report.current(cropping), [cropping]);
  useEffect(() => () => report.current(false), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    const at = (x: number, y: number) => imageCrop(image.naturalWidth, image.naturalHeight, AVATAR_SIZE, AVATAR_SIZE, crop.zoom, x, y);
    const centered = at(0, 0);
    const rect = at((crop.x * (centered.width - AVATAR_SIZE)) / 200, (crop.y * (centered.height - AVATAR_SIZE)) / 200);
    const brush = canvas.getContext('2d')!;
    brush.clearRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    brush.drawImage(image, rect.left, rect.top, rect.width, rect.height);
  }, [image, crop]);

  function pick(file: File | undefined) {
    setError('');
    if (!file) return;
    if (!TYPES.includes(file.type) || file.size > AVATAR_SOURCE_MAX_BYTES) return setError(f.avatarInvalid);
    const url = URL.createObjectURL(file);
    const loaded = new Image();
    loaded.onload = () => {
      URL.revokeObjectURL(url);
      setImage(loaded);
      setCrop({ zoom: 1, x: 0, y: 0 });
    };
    loaded.onerror = () => {
      URL.revokeObjectURL(url);
      setError(f.avatarInvalid);
    };
    loaded.src = url;
  }

  function close() {
    setImage(null);
    requestAnimationFrame(() => uploadRef.current?.focus({ preventScroll: true }));
  }

  async function use() {
    const canvas = canvasRef.current;
    if (!canvas || busy) return;
    setBusy(true);
    setError('');
    const webp = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
    const file = webp?.type === 'image/webp' ? webp : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    const result = file ? await uploadToBlob(file, { purpose: 'avatar', contentType: file.type, size: file.size }) : { error: 'upload' };
    setBusy(false);
    if ('error' in result) return setError(f.avatarUploadFailed);
    onChange(result.pathname);
    close();
  }

  const sliders = [
    ['zoom', f.cropZoom, 1, 3, 0.01],
    ['x', f.cropX, -100, 100, 1],
    ['y', f.cropY, -100, 100, 1],
  ] as const;

  return (
    <div className="ui-field" role="group" aria-labelledby="ree-avatar-label">
      <span className="ui-field-label" id="ree-avatar-label">
        {f.avatar}
      </span>
      <div className="rform-row">
        <ReeMarkAvatar ree={{ ...ree, avatar: value }} size={64} />
        <Button small icon="upload" ref={uploadRef} disabled={busy} onClick={() => fileRef.current?.click()}>
          {value ? f.avatarChange : f.avatarUpload}
        </Button>
        {(value || cropping) && (
          <Button
            small
            look="white"
            disabled={busy}
            onClick={() => {
              setError('');
              onChange(null);
              close();
            }}
          >
            {f.avatarDefault}
          </Button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept={TYPES.join(',')}
        hidden
        onChange={(event) => {
          pick(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      {error && (
        <p className="ui-field-error" role="alert">
          {error}
        </p>
      )}
      {image && (
        <div className="rform-avatar-crop" role="group" aria-label={f.cropTitle}>
          <canvas ref={canvasRef} width={AVATAR_SIZE} height={AVATAR_SIZE} role="img" aria-label={f.reeCropPreview} />
          <div>
            {sliders.map(([key, label, min, max, step]) => (
              <label key={key} className="rform-slider">
                {label}
                <input type="range" min={min} max={max} step={step} value={crop[key]} disabled={busy} autoFocus={key === 'zoom'} onChange={(event) => setCrop((current) => ({ ...current, [key]: Number(event.target.value) }))} />
              </label>
            ))}
            <div className="rform-row">
              <Button small look="dark" busy={busy} onClick={() => void use()}>
                {f.cropUse}
              </Button>
              <Button small look="white" disabled={busy} onClick={close}>
                {f.cropCancel}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
