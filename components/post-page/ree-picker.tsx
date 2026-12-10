'use client';

import { useEffect, useRef, useState } from 'react';
import type { PrivateReeOption } from '@/lib/domain/post';
import { Button, Input, Loading, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';

/**
 * Finds a Ree to bring in, each with what one answer costs: for a private
 * thread (加 Ree), or with `scope: 'post'` one that takes posts (请它回答).
 * Escape, or a press outside it, closes it; what opened it carries
 * `data-ree-picker`, so a second press there closes it too.
 */
export function ReePicker({ id, title, exclude, scope = 'private', onPick, onClose }: {
  id?: string;
  title: string;
  exclude: readonly string[];
  scope?: 'private' | 'post';
  onPick: (option: PrivateReeOption) => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const c = t.posts.composer;
  const [q, setQ] = useState('');
  /* null: still looking. */
  const [found, setFound] = useState<PrivateReeOption[] | 'failed' | null>(null);
  const [tries, setTries] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/posts/private/rees?${new URLSearchParams(scope === 'post' ? { q, scope } : { q })}`, { signal: controller.signal });
        if (!response.ok) throw new Error(String(response.status));
        const { items } = (await response.json()) as { items: PrivateReeOption[] };
        if (!controller.signal.aborted) setFound(items);
      } catch {
        if (!controller.signal.aborted) setFound('failed');
      }
    }, q ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, scope, tries]);

  useEffect(() => {
    const away = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!panel.current?.contains(target) && !target.closest('[data-ree-picker]')) close.current();
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, []);

  const shown = Array.isArray(found) ? found.filter((entry) => !exclude.includes(entry.reeId)) : [];
  return (
    <div
      ref={panel}
      id={id}
      role="group"
      aria-label={title}
      className="postpg-picker"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <p className="ui-small">{title}</p>
      <Input round type="search" aria-label={c.pickerSearch} placeholder={c.pickerSearch} value={q} autoFocus onChange={(event) => setQ(event.target.value)} />
      <div className="postpg-picks">
        {found === null ? (
          <Loading>{t.common.actions.loading}</Loading>
        ) : found === 'failed' ? (
          <p role="alert">
            {t.common.errors.generic}{' '}
            <Button
              look="white"
              small
              onClick={() => {
                setFound(null);
                setTries((count) => count + 1);
              }}
            >
              {t.common.actions.retry}
            </Button>
          </p>
        ) : shown.length === 0 ? (
          <p className="ui-small" role="status">
            {c.pickerEmpty}
          </p>
        ) : (
          shown.map((entry) => (
            <button key={entry.reeId} type="button" className="postpg-pick" onClick={() => onPick(entry)}>
              <ReeMarkAvatar ree={{ id: entry.reeId, name: entry.reeName, avatar: entry.reeAvatar, color: entry.reeColor }} size={26} />
              <span>{entry.reeName}</span>
              <small>{fill(c.reePrice, { n: formatNumber(entry.price, locale) })}</small>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
