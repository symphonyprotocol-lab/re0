'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isWaiting, refusedBecause, visitorAskBody, visitorAskUrl, visitorAskView, type VisitorAskError } from '@/components/posts/visitor-ask-flow';
import { useI18n } from '@/i18n/client';
import { browserFingerprint } from '@/lib/client/fingerprint';
import { FINGERPRINT_HEADER, type VisitorAskStatus } from '@/lib/domain/visitor-ask';

/** How often the box looks again while a question is in review or being answered, and for how long at most. */
const POLL_MS = 4_000;
const POLL_FOR_MS = 5 * 60_000;

/**
 * 免登录提问 without its look: this browser's questions and what it has left
 * today, looking again while one may still change, and sending. `text` is
 * the caller's draft; `onSent` empties it.
 */
export function useVisitorAsk({ slug, text, onSent }: { slug: string; text: string; onSent: () => void }) {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState<VisitorAskStatus | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<VisitorAskError | null>(null);
  const [unloaded, setUnloaded] = useState(false);
  const pollUntil = useRef(0);
  const url = visitorAskUrl(slug);

  const load = useCallback(async () => {
    try {
      const fingerprint = await browserFingerprint();
      const response = await fetch(url, { headers: { accept: 'application/json', [FINGERPRINT_HEADER]: fingerprint }, cache: 'no-store' });
      if (response.ok) {
        setStatus((await response.json()) as VisitorAskStatus);
        setUnloaded(false);
      } else setUnloaded(true);
    } catch {
      /* The box stays as it was; the next look may work. */
      setUnloaded(true);
    }
  }, [url]);

  useEffect(() => {
    void load();
  }, [load]);

  const waiting = isWaiting(status);
  useEffect(() => {
    if (!waiting) return;
    if (!pollUntil.current) pollUntil.current = Date.now() + POLL_FOR_MS;
    const timer = setInterval(() => {
      if (Date.now() > pollUntil.current) {
        clearInterval(timer);
        return;
      }
      void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  const send = async () => {
    if (sending) return;
    if (!text.trim()) {
      setError('empty');
      return;
    }
    setSending(true);
    setError(null);
    try {
      const fingerprint = await browserFingerprint();
      const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(visitorAskBody(text, fingerprint, locale)) });
      const body = (await response.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!response.ok) {
        setError(refusedBecause(t, body.error));
        await load();
        return;
      }
      onSent();
      pollUntil.current = Date.now() + POLL_FOR_MS;
      await load();
    } catch {
      setError('generic');
    } finally {
      setSending(false);
    }
  };

  return { status, sending, send, clearError: () => setError(null), ...visitorAskView({ status, error, unloaded, sending }) };
}
