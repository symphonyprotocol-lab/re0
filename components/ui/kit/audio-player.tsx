'use client';

import { useCallback, useState, type ComponentProps, type CSSProperties, type Ref } from 'react';
import { Icon } from '@/components/ui/icons';
import { useI18n } from '@/i18n/client';
import './audio-player.css';

/** 「6:21」, 「1:02:09」: a recording's place, whole seconds. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * A recording's player, the mock-up's `.player` (design v47 知识库, audio
 * preview): play / pause, a seek bar, and 「6:21 / 18:42」. It draws its own
 * controls over a plain `<audio>`, which stays the one thing that plays:
 * `ref` reaches it, so a page can still seek it (a transcript's timestamps)
 * and listen to its events. `label` names the player for a screen reader.
 * Page-neutral: any recording, no page's words.
 */
export function AudioPlayer({
  ref,
  label,
  className,
  onTimeUpdate,
  onLoadedMetadata,
  onDurationChange,
  onPlay,
  onPause,
  onEnded,
  ...rest
}: Omit<ComponentProps<'audio'>, 'controls'> & { ref?: Ref<HTMLAudioElement>; label: string }) {
  const { t } = useI18n();
  const a = t.ui.audio;
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const attach = useCallback(
    (element: HTMLAudioElement | null) => {
      setAudio(element);
      if (typeof ref === 'function') ref(element);
      else if (ref) ref.current = element;
      /* Metadata may have arrived before React listened. */
      if (element && Number.isFinite(element.duration)) setDuration(element.duration);
    },
    [ref],
  );
  const known = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

  const share = duration > 0 ? Math.min(100, (time / duration) * 100) : 0;
  return (
    <div className={`ui-audio${className ? ` ${className}` : ''}`} role="group" aria-label={label}>
      <audio
        {...rest}
        ref={attach}
        onLoadedMetadata={(event) => {
          setDuration(known(event.currentTarget.duration));
          onLoadedMetadata?.(event);
        }}
        onDurationChange={(event) => {
          setDuration(known(event.currentTarget.duration));
          onDurationChange?.(event);
        }}
        onTimeUpdate={(event) => {
          setTime(event.currentTarget.currentTime);
          onTimeUpdate?.(event);
        }}
        onPlay={(event) => {
          setPlaying(true);
          onPlay?.(event);
        }}
        onPause={(event) => {
          setPlaying(false);
          onPause?.(event);
        }}
        onEnded={(event) => {
          setPlaying(false);
          onEnded?.(event);
        }}
      />
      <button
        type="button"
        className="ui-audio-btn"
        aria-label={playing ? a.pause : a.play}
        title={playing ? a.pause : a.play}
        onClick={() => {
          if (!audio) return;
          if (audio.paused) void audio.play().catch(() => undefined);
          else audio.pause();
        }}
      >
        <Icon name={playing ? 'pause' : 'play'} className="" />
      </button>
      <input
        type="range"
        className="ui-audio-bar"
        aria-label={a.seek}
        aria-valuetext={`${clock(time)} / ${clock(duration)}`}
        min={0}
        max={duration || 1}
        step="any"
        value={Math.min(time, duration || 0)}
        disabled={!duration}
        style={{ '--ui-audio-at': `${share}%` } as CSSProperties}
        onChange={(event) => {
          const next = Number(event.target.value);
          setTime(next);
          if (audio) audio.currentTime = next;
        }}
      />
      <span className="ui-audio-time">
        {clock(time)} / {clock(duration)}
      </span>
    </div>
  );
}
