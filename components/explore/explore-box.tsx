'use client';

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from '@/components/ui/icons';
import { isEnterKey } from '@/lib/client/ime';
import { useI18n } from '@/i18n/client';
import { fill, plural } from '@/i18n/format';
import './explore.css';

const PLACEHOLDER_MS = 3_500;

/** What the box says under itself: what it is for, or what the search shown found. */
export type BoxStatus = { kind: 'idle' } | { kind: 'found'; n: string; count: number } | { kind: 'none' };

/**
 * Explore's box, the same on both tabs (v47's compact box): a question goes
 * to the Rees that can answer it (`onSearch`; on the Rees tab, signed in,
 * that asks them: `exploreSend`). It follows `value` (back, forward,
 * another search) unless something was typed since.
 */
export function ExploreBox({ value, busy = false, locked = false, status, onSearch, sendLabel, problem }: {
  value: string;
  busy?: boolean;
  /** 发送 is asking: the text stays as it was sent. */
  locked?: boolean;
  status: BoxStatus;
  onSearch: (q: string) => void;
  /** What 发送 would do with this text, when it is more than a search: its name and tooltip. */
  sendLabel?: (q: string) => string | undefined;
  /** Why the last 发送 did not ask, under the box. */
  problem?: ReactNode;
}) {
  const { t } = useI18n();
  const h = t.home;
  const [q, setQ] = useState(value);
  const typed = useRef(false);
  useEffect(() => {
    if (!typed.current) setQ(value);
  }, [value]);

  /* The examples take turns while the box is empty. */
  const examples = Object.values(h.placeholders) as string[];
  const [placeholder, setPlaceholder] = useState(0);
  useEffect(() => {
    if (q) return;
    const timer = setInterval(() => setPlaceholder((before) => before + 1), PLACEHOLDER_MS);
    return () => clearInterval(timer);
  }, [q]);

  const text = q.trim();
  const named = sendLabel?.(q);
  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!text) return;
    typed.current = false;
    onSearch(text);
  }
  function key(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (isEnterKey(event) && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <form role="search" action="/explore" className="xpl-box" onSubmit={submit}>
      <div className="xpl-box-row">
        <Icon name="search" className="" />
        <label className="sr-only" htmlFor="explore-input">
          {h.label}
        </label>
        <textarea
          id="explore-input"
          name="q"
          rows={1}
          value={q}
          maxLength={4000}
          autoComplete="off"
          enterKeyHint={sendLabel ? 'send' : 'search'}
          readOnly={locked}
          placeholder={examples[placeholder % examples.length]}
          onKeyDown={key}
          onChange={(event) => {
            typed.current = true;
            setQ(event.target.value.replace(/\n/g, ' '));
          }}
        />
        <button type="submit" className="xpl-go" disabled={!text || busy} aria-busy={busy || undefined} aria-label={named ?? h.send} title={named}>
          <Icon name="send" className="" />
          <span className="xpl-go-t">{h.send}</span>
        </button>
      </div>
      <div className="xpl-box-bar">
        {status.kind === 'idle' ? (
          <span className="xpl-hint">{h.idle}</span>
        ) : (
          <span className="xpl-intent">
            <Icon name="search" className="" />
            {status.kind === 'found' ? fill(plural(status.count, t.explore.found), { n: status.n }) : h.none}
          </span>
        )}
      </div>
      {problem}
    </form>
  );
}
