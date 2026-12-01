'use client';

import { useEffect, useId, useState } from 'react';
import { askDraftKey, keepAskDraft, readAskDraft } from '@/components/ask/drafts';
import { useVisitorAsk } from '@/components/posts/use-visitor-ask';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Badge, Button, buttonClass, Note, Textarea, type Tone } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { POST_QUESTION_MAX } from '@/lib/domain/post';
import { VISITOR_ASK_LIST_DAYS, VISITOR_ASK_LIST_MAX, type VisitorAskState, type VisitorAskView } from '@/lib/domain/visitor-ask';
import './visitor-ask-box.css';

const PREFILL_EVENT = 're0:visitor-ask';

/** Put a question into the visitor's box on this page and bring it into focus. Not the ask box's `prefillAsk`: that would load all of it for someone who cannot use it. */
export function prefillVisitorAsk(slug: string, text: string): void {
  window.dispatchEvent(new CustomEvent(PREFILL_EVENT, { detail: { slug, text } }));
}

/**
 * 免登录提问 on the new share page, for a visitor of a Ree whose owner lets
 * visitors ask. Everything it does is use-visitor-ask.ts, and the rules are
 * the server's: a public post by 访客, reviewed first, answered by this Ree
 * alone, paid by the owner. The text is kept in this tab (drafts.ts).
 */
export function VisitorAskBox({ slug, name, loginHref }: { slug: string; name: string; loginHref: string }) {
  const [text, setText] = useState('');
  const id = useId();
  const key = askDraftKey(slug);
  useEffect(() => {
    const kept = readAskDraft(key, null);
    if (kept) setText(kept.text);
  }, [key]);
  useEffect(() => {
    const prefill = (event: Event) => {
      const detail = (event as CustomEvent<{ slug?: string; text?: string }>).detail;
      const field = document.getElementById(id) as HTMLTextAreaElement | null;
      if (detail?.slug !== slug || typeof detail.text !== 'string' || !field || field.disabled) return;
      const next = detail.text.slice(0, POST_QUESTION_MAX);
      setText(next);
      keepAskDraft(key, null, { text: next, visibility: 'public' });
      field.focus();
    };
    window.addEventListener(PREFILL_EVENT, prefill);
    return () => window.removeEventListener(PREFILL_EVENT, prefill);
  }, [slug, key, id]);
  const change = (value: string) => {
    setText(value);
    keepAskDraft(key, null, { text: value, visibility: 'public' });
  };
  const ask = useVisitorAsk({ slug, text, onSent: () => change('') });
  return (
    <VisitorAskForm
      id={id}
      name={name}
      loginHref={loginHref}
      text={text}
      ask={ask}
      onText={(value) => {
        change(value);
        ask.clearError();
      }}
    />
  );
}

/** The box as it stands; it only shows what it is given. */
export function VisitorAskForm({ id, name, loginHref, text, ask, onText }: {
  id: string;
  name: string;
  loginHref: string;
  text: string;
  ask: Pick<ReturnType<typeof useVisitorAsk>, 'status' | 'sending' | 'send' | 'stop' | 'unknown' | 'blocked' | 'offersSignIn' | 'canSend' | 'remaining'>;
  onText: (value: string) => void;
}) {
  const { t, locale } = useI18n();
  const v = t.posts.visitorAsk;
  const { status, stop, blocked } = ask;
  const noteId = `${id}-notice`;
  return (
    <div className="vask">
      <Badge tone="info" icon="globe">
        {v.badge}
      </Badge>
      <div id={noteId}>
        <Note>{fill(v.notice, { name })}</Note>
      </div>
      <Textarea
        id={id}
        rows={3}
        aria-label={fill(t.posts.ask.heading, { name })}
        aria-describedby={noteId}
        placeholder={fill(t.posts.ask.placeholder, { name })}
        value={text}
        maxLength={POST_QUESTION_MAX + 50}
        disabled={blocked}
        onChange={(event) => onText(event.target.value)}
      />
      {ask.unknown ? (
        <Note tone="warn" role="status">
          {t.publicPages.share.unknown}
        </Note>
      ) : (
        stop && (
          <Note tone={blocked ? 'warn' : 'err'} role="alert">
            {v.errors[stop]}
          </Note>
        )
      )}
      <div className="vask-foot">
        {ask.remaining !== null && <span className="ui-small">{fill(v.remaining, { n: formatNumber(ask.remaining, locale) })}</span>}
        {ask.offersSignIn && (
          <Link rel="nofollow" href={loginHref} className={blocked ? buttonClass('primary') : 'ui-link'}>
            {blocked ? v.signIn : v.signInInstead}
          </Link>
        )}
        {!blocked && (
          <Button look="primary" icon="send" busy={ask.sending} disabled={!ask.canSend} onClick={() => void ask.send()}>
            {ask.sending ? v.sending : v.send}
          </Button>
        )}
      </div>
      {status && status.asked.length > 0 && (
        <section className="vask-mine" aria-label={v.mine}>
          <h3>{v.mine}</h3>
          <p className="ui-small">{fill(t.publicPages.share.mineNote, { days: VISITOR_ASK_LIST_DAYS, max: VISITOR_ASK_LIST_MAX })}</p>
          <ul>
            {status.asked.map((entry) => (
              <Asked key={entry.id} entry={entry} name={name} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const TONES: Partial<Record<VisitorAskState, Tone>> = { reviewing: 'info', answering: 'info', answered: 'ok', rejected: 'err' };

function Asked({ entry, name }: { entry: VisitorAskView; name: string }) {
  const { t } = useI18n();
  const v = t.posts.visitorAsk;
  const working = entry.state === 'reviewing' || entry.state === 'answering';
  return (
    <li>
      <Badge tone={TONES[entry.state]} icon={working ? 'clock' : undefined}>
        {v.states[entry.state]}
      </Badge>
      <p className="vask-question">{entry.question}</p>
      {entry.state === 'answered' && entry.answer && (
        <>
          <p className="vask-answer">{entry.answer}</p>
          <Link href={`/p/${entry.id}`} className="ui-link">
            {v.readAll}
            <Icon name="arrow" className="" />
          </Link>
        </>
      )}
      {entry.state === 'no_answer' && <p className="vask-answer">{fill(v.noAnswer, { name })}</p>}
      {entry.state === 'rejected' && <p className="vask-answer">{v.rejected}</p>}
    </li>
  );
}
