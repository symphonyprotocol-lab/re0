'use client';

import { useCallback, useEffect, useRef, useState, type ComponentProps, type Ref } from 'react';
import { canRead } from '@/components/knowledge/can-read';
import { AudioPlayer } from '@/components/ui/kit/audio-player';
import { Button, Loading, Note, StateCard } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import './ree-knowledge.css';

/**
 * A source's recording, in the kit's player. When it cannot be played that is
 * said, and may be tried again; its transcript is not affected.
 */
export function SourceAudio({ ref, onError, label, ...rest }: Omit<ComponentProps<'audio'>, 'controls'> & { ref?: Ref<HTMLAudioElement>; label: string }) {
  const { t } = useI18n();
  const f = t.myRees.knowledge.file;
  const own = useRef<HTMLAudioElement | null>(null);
  const [failed, setFailed] = useState(false);
  const attach = useCallback(
    (audio: HTMLAudioElement | null) => {
      own.current = audio;
      if (typeof ref === 'function') ref(audio);
      else if (ref) ref.current = audio;
      /* It may have failed before React listened for it. */
      if (audio?.error) setFailed(true);
    },
    [ref],
  );
  return (
    <>
      <AudioPlayer
        label={label}
        {...rest}
        ref={attach}
        onError={(event) => {
          setFailed(true);
          onError?.(event);
        }}
      />
      {failed && (
        <Note tone="err" role="alert">
          {f.audioFailed}{' '}
          <button
            type="button"
            className="ui-link"
            onClick={() => {
              setFailed(false);
              own.current?.load();
            }}
          >
            {t.common.actions.retry}
          </button>
        </Note>
      )}
    </>
  );
}

/** A source's PDF. A frame cannot say that its file failed, so one byte is asked for first. */
export function SourcePdf({ src, title }: { src: string; title: string }) {
  const { t } = useI18n();
  const f = t.myRees.knowledge.file;
  const [tries, setTries] = useState(0);
  const [result, setResult] = useState<{ key: string; ok: boolean } | null>(null);
  const key = `${tries}|${src}`;
  useEffect(() => {
    const controller = new AbortController();
    void canRead(src, controller.signal).then((ok) => {
      if (!controller.signal.aborted) setResult({ key, ok });
    });
    return () => controller.abort();
  }, [src, key]);
  if (result?.key !== key) return <Loading>{t.common.actions.loading}</Loading>;
  if (result.ok) return <iframe src={src} title={title} className="rkn-pdf" />;
  return (
    <StateCard
      error
      icon="alert"
      title={f.failed}
      body={f.failedBody}
      actions={
        <Button icon="refresh" onClick={() => setTries((n) => n + 1)}>
          {t.common.actions.retry}
        </Button>
      }
    />
  );
}
