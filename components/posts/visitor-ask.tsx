'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { POST_QUESTION_MAX } from '@/lib/domain/post';
import { FINGERPRINT_HEADER, VISITOR_ASK_LIST_DAYS, VISITOR_ASK_LIST_MAX, type VisitorAskStatus, type VisitorAskView } from '@/lib/domain/visitor-ask';
import { browserFingerprint } from '@/lib/client/fingerprint';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { Icon } from '@/components/ui/icons';
import { Badge, Button, buttonClass, Note, Textarea, type Tone } from '@/components/ui/kit/parts';

/** How often the box looks again while a question is in review or being answered, and for how long at most. */
const POLL_MS = 4_000;
const POLL_FOR_MS = 5 * 60_000;

type ErrorCode = keyof ReturnType<typeof useI18n>['t']['posts']['visitorAsk']['errors'];

/** What only says the question was not right, shown under the box; anything else stops the visitor and is said over it. */
const ABOUT_THE_QUESTION = new Set<ErrorCode>(['empty', 'too_long', 'generic', 'invalid_visitor', 'signed_in']);

export interface VisitorAskState {
  status: VisitorAskStatus | null;
  sending: boolean;
  error: ErrorCode | null;
  unloaded: boolean;
  send: (text: string) => Promise<boolean>;
  clearError: () => void;
}

/**
 * 免登录提问 on a share page whose owner lets visitors ask (lib/domain/
 * visitor-ask.ts): this browser's questions left today, the questions it
 * asked in the last days, and sending one. It looks again while one is in
 * review or being answered.
 */
export function useVisitorAsk(slug: string): VisitorAskState {
  const { locale } = useI18n();
  const [status, setStatus] = useState<VisitorAskStatus | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);
  /* The first look failed: the box says so and still lets them send (the send says what stops it, if anything). */
  const [unloaded, setUnloaded] = useState(false);
  const pollUntil = useRef(0);
  const url = `/api/share/${encodeURIComponent(slug)}/ask`;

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

  const waiting = status?.asked.some((entry) => entry.state === 'reviewing' || entry.state === 'answering') ?? false;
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

  const send = async (text: string): Promise<boolean> => {
    if (sending) return false;
    if (!text.trim()) {
      setError('empty');
      return false;
    }
    setSending(true);
    setError(null);
    try {
      const fingerprint = await browserFingerprint();
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: text, fingerprint, lang: locale === 'en' ? 'en' : 'zh' }),
      });
      const body = (await response.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!response.ok) {
        setError(body.error && body.error in ERROR_CODES ? (body.error as ErrorCode) : 'generic');
        await load();
        return false;
      }
      pollUntil.current = Date.now() + POLL_FOR_MS;
      await load();
      return true;
    } catch {
      setError('generic');
      return false;
    } finally {
      setSending(false);
    }
  };

  return { status, sending, error, unloaded, send, clearError: () => setError(null) };
}

/* The codes the server may answer with: the zh messages hold every one. */
const ERROR_CODES: Record<string, true> = { closed: true, not_ready: true, visitor_limit: true, network_limit: true, capacity: true, owner_credits: true, empty: true, too_long: true, invalid_visitor: true, signed_in: true, generic: true };

/**
 * The box itself (the mock-up's visitor states): what goes in is said first
 * -- a public post by 访客, the owner paying -- with this browser's questions
 * left today. Whatever stops the visitor (their limit, the network's, the
 * owner's balance, the owner turning it off) is said over the box, with
 * 登录后提问 to carry on -- except a Ree with nothing ready to answer from,
 * where signing in would not help. A problem with the question itself is
 * said under it. The text is the page's draft (`text`), so signing in
 * keeps it.
 */
export function VisitorAskForm({ ask, id, name, text, onTextChange, loginHref, onSignIn }: {
  ask: VisitorAskState;
  id: string;
  name: string;
  text: string;
  onTextChange: (value: string) => void;
  loginHref: string;
  onSignIn: () => void;
}) {
  const { t, locale } = useI18n();
  const v = t.posts.visitorAsk;
  const { status, sending, error, unloaded } = ask;
  const late = error && !ABOUT_THE_QUESTION.has(error) ? error : null;
  const block: ErrorCode | null = status?.blocked ?? late;
  const problem = error && ABOUT_THE_QUESTION.has(error) ? error : !block && unloaded && !status ? 'generic' : null;

  return (
    <>
      <Badge tone="info" icon="door">
        {v.badge}
      </Badge>
      <Note tone="info" icon="globe">
        {fill(v.notice, { name })}
      </Note>
      {block && (
        <Note tone="warn" role="alert">
          {v.errors[block]}
        </Note>
      )}
      <label className="ui-sr" htmlFor={id}>
        {fill(t.posts.ask.heading, { name })}
      </label>
      <Textarea
        id={id}
        rows={3}
        placeholder={fill(t.posts.ask.placeholder, { name })}
        value={text}
        maxLength={POST_QUESTION_MAX + 50}
        disabled={Boolean(block) || sending}
        onChange={(event) => {
          onTextChange(event.target.value);
          if (error) ask.clearError();
        }}
      />
      {problem && (
        <Note tone="err" role="alert">
          {v.errors[problem]}
        </Note>
      )}
      {block ? (
        block !== 'not_ready' && (
          <div className="shp-row">
            <Link rel="nofollow" href={loginHref} className={buttonClass('primary')} onClick={onSignIn}>
              <Icon name="door" className="" />
              {v.signIn}
            </Link>
          </div>
        )
      ) : (
        <>
          <div className="shp-row">
            {status && <span className="pub-fine">{fill(v.remaining, { n: formatNumber(status.remaining, locale) })}</span>}
            <Button look="primary" icon="send" busy={sending} disabled={sending || (!status && !unloaded)} onClick={() => void ask.send(text).then((sent) => sent && onTextChange(''))}>
              {sending ? v.sending : v.send}
            </Button>
          </div>
          <Link rel="nofollow" href={loginHref} className="ui-link" onClick={onSignIn}>
            {v.signInInstead}
          </Link>
        </>
      )}
    </>
  );
}

const STATE_TONE: Partial<Record<VisitorAskView['state'], Tone>> = { reviewing: 'info', answering: 'info', answered: 'ok', rejected: 'err' };

/** 你的提问: this browser's questions of the last days, each with where it stands and, once given, this Ree's answer. */
export function VisitorAsked({ ask, name }: { ask: VisitorAskState; name: string }) {
  const { t } = useI18n();
  const v = t.posts.visitorAsk;
  const asked = ask.status?.asked ?? [];
  if (!asked.length) return null;
  return (
    <section className="shp-card" aria-labelledby="shp-mine">
      <h3 id="shp-mine">{v.mine}</h3>
      <p className="pub-fine">{fill(v.mineHint, { days: VISITOR_ASK_LIST_DAYS, n: VISITOR_ASK_LIST_MAX })}</p>
      {asked.map((entry) => (
        <div key={entry.id} className="shp-q">
          <Badge tone={STATE_TONE[entry.state]}>{v.states[entry.state]}</Badge>
          <b>{entry.question}</b>
          {entry.state === 'answered' && entry.answer && (
            <>
              <p>{entry.answer}</p>
              <Link href={`/p/${entry.id}`} className="ui-link">
                {v.readAll}
                <Icon name="arrow" className="" />
              </Link>
            </>
          )}
          {entry.state === 'no_answer' && <p>{fill(v.noAnswer, { name })}</p>}
          {entry.state === 'rejected' && <p>{v.rejected}</p>}
        </div>
      ))}
    </section>
  );
}
