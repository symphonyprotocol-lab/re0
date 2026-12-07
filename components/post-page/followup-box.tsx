'use client';

import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { isImeKey, isSendKey } from '@/lib/client/ime';
import { AI_ANSWER_FEE, FOLLOWUP_MAX_MENTIONS, POST_QUESTION_MAX, PRIVATE_POST_MAX_REES, type FollowupCandidate, type PrivateReeOption } from '@/lib/domain/post';
import { ReePicker } from '@/components/post-page/ree-picker';
import { followupToken, type FollowupToken } from '@/components/post-page/rules';
import { useOneAtATime } from '@/components/content/one-at-a-time';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { buttonClass, Note, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';

export interface FollowupBoxHandle {
  /** 继续问 X: @ that Ree, and go to the box. */
  mention: (reeId: string) => void;
  focus: () => void;
  /** 加 Ree, open (a private thread only). */
  addRee: () => void;
}

const markOf = (entry: FollowupCandidate) => ({ id: entry.reeId, name: entry.reeName, avatar: entry.reeAvatar, color: entry.reeColor });

/**
 * The box at the end of a thread (追问). "@" or its button picks from the
 * Rees that can be asked on; the line under it says who answers and what
 * that costs whoever asks (谁问谁出钱). A visitor gets the way to sign in.
 *
 * On a private post any of its Rees can be picked, and 加 Ree brings in new
 * ones. Every price goes along as it was shown, so a raised one comes back
 * to be agreed to, with nothing taken.
 *
 * `aiOnly` (继续问 AI): no Ree has answered this public post, so the AI
 * answers, at the base fee. A private thread without a Ree is the same.
 */
export const FollowupBox = forwardRef<FollowupBoxHandle, {
  postId: string;
  isPrivate: boolean;
  aiOnly: boolean;
  candidates: FollowupCandidate[];
  signedIn: boolean;
  loginHref: string;
  blocked: 'full' | null;
  onAsked: () => void;
}>(function FollowupBox({ postId, isPrivate, aiOnly: publicAi, candidates: threadRees, signedIn, loginHref, blocked, onAsked }, ref) {
  const { t, locale } = useI18n();
  const f = t.posts.followupComposer;
  const w = t.postPage;
  const n = (value: number) => formatNumber(value, locale);
  const id = useId();
  const [question, setQuestion] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  /* 加 Ree: Rees new to the thread. */
  const [added, setAdded] = useState<PrivateReeOption[]>([]);
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [active, setActive] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  /* Prices the server said had changed. */
  const [prices, setPrices] = useState<ReadonlyMap<string, number>>(() => new Map());
  const { busy, run } = useOneAtATime();
  const token = useRef<FollowupToken | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    fetch('/api/posts/allowance', { headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? (response.json() as Promise<{ balance: number }>) : null))
      .then((body) => live && body && setBalance(body.balance))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [signedIn]);

  const priced = <T extends FollowupCandidate>(entry: T): T => (prices.has(entry.reeId) ? { ...entry, price: prices.get(entry.reeId)! } : entry);
  const candidates = threadRees.map(priced);
  const newRees = added.map(priced);
  const open = candidates.filter((entry) => !mentions.includes(entry.reeId));
  const picked = mentions.flatMap((reeId) => candidates.find((entry) => entry.reeId === reeId) ?? []);

  function goTo() {
    form.current?.scrollIntoView({ block: 'center' });
    input.current?.focus({ preventScroll: true });
  }
  useImperativeHandle(ref, () => ({
    mention(reeId) {
      if (threadRees.some((entry) => entry.reeId === reeId)) setMentions((current) => (current.includes(reeId) ? current : [...current, reeId].slice(-FOLLOWUP_MAX_MENTIONS)));
      goTo();
    },
    focus: goTo,
    addRee() {
      if (!isPrivate) return;
      setAdding(true);
      form.current?.scrollIntoView({ block: 'center' });
    },
  }));

  if (!signedIn) {
    return (
      <div id="followup" className="postpg-visitor">
        <div className="postpg-sug">
          <span className="postpg-sug-ic" aria-hidden="true">
            <Icon name="door" className="" />
          </span>
          <div>
            <b>{w.visitorTitle}</b>
            <p>{publicAi && threadRees.length === 0 ? f.visitorBodyAi : w.visitorBody}</p>
          </div>
        </div>
        <Link rel="nofollow" href={loginHref} className={buttonClass('primary')}>
          <Icon name="door" className="" />
          {w.visitorGo}
        </Link>
      </div>
    );
  }
  if (blocked === 'full') {
    return (
      <div id="followup">
        <Note>{f.full}</Note>
      </div>
    );
  }
  if (candidates.length === 0 && !isPrivate && !publicAi) return null;

  /* Who answers: the ones named; on a private post with none named, the relevant ones of the thread. */
  const named = [...picked, ...newRees];
  const aiOnly = candidates.length === 0 && (publicAi || (isPrivate && named.length === 0));
  const names = (entries: readonly FollowupCandidate[]) => entries.map((entry) => entry.reeName).join(locale === 'zh' ? '、' : ', ');
  const sum = (entries: readonly FollowupCandidate[]) => n(entries.reduce((total, entry) => total + entry.price, 0));
  const paid = picked.filter((entry) => entry.paid);
  const cost = aiOnly
    ? fill(w.price, { n: n(AI_ANSWER_FEE) })
    : isPrivate
      ? named.length > 0
        ? fill(f.privateCostNamed, { names: names(named), total: sum(named) })
        : fill(w.costPrivate, { n: sum(candidates) })
      : picked.length > 0
        ? [fill(w.costNamed, { names: names(picked), fee: QUERY_BASE_FEE }), ...(paid.length > 0 ? [fill(f.costPaid, { names: names(paid) })] : [])].join(' · ')
        : fill(plural(candidates.length, locale, { one: w.costAllOne, other: w.costAll }), { n: n(candidates.length), fee: QUERY_BASE_FEE });
  const short = balance !== null && balance < QUERY_BASE_FEE;
  const full = candidates.length + added.length >= PRIVATE_POST_MAX_REES;

  const pick = (reeId: string) => {
    setMentions((current) => (current.includes(reeId) || current.length >= FOLLOWUP_MAX_MENTIONS ? current : [...current, reeId]));
    /* The "@" that opened the list. */
    setQuestion((current) => current.replace(/(^|\s)@$/, '$1'));
    setPicking(false);
    input.current?.focus();
  };

  async function send() {
    const text = question.trim();
    if (!text) return setProblem(f.errors.empty);
    if (text.length > POST_QUESTION_MAX) return setProblem(fill(f.errors.too_long, { n: POST_QUESTION_MAX }));
    if (short) return;
    const addedIds = added.map((entry) => entry.reeId);
    token.current = followupToken(token.current, { question, mentions, added: addedIds }, () => crypto.randomUUID());
    setProblem(null);
    setPicking(false);
    setAdding(false);
    try {
      const response = await fetch(`/api/posts/${postId}/followups`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          question,
          mentionReeIds: mentions,
          ...(isPrivate ? { addReeIds: addedIds, fees: Object.fromEntries([...candidates, ...newRees].map((entry) => [entry.reeId, entry.price])) } : {}),
          clientToken: token.current.token,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; balance?: number; needed?: number; prices?: { reeId: string; price: number }[] };
      if (response.status === 402) {
        setBalance(Number(body.balance) || 0);
        return setProblem(fill(t.posts.composer.insufficient, { needed: n(Number(body.needed) || 0), balance: n(Number(body.balance) || 0) }));
      }
      if (body.error === 'price_changed' && Array.isArray(body.prices)) {
        /* Nothing was taken: the prices are shown, to send again. */
        const changed = body.prices;
        setPrices((current) => new Map([...current, ...changed.map((entry): [string, number] => [entry.reeId, entry.price])]));
        return setProblem(f.errors.price_changed);
      }
      if (!response.ok) {
        const errors: Record<string, string> = f.errors;
        return setProblem(fill(errors[body.error ?? ''] ?? f.errors.failed, { n: POST_QUESTION_MAX }));
      }
      setQuestion('');
      setMentions([]);
      setAdded([]);
      setPrices(new Map());
      token.current = null;
      onAsked();
    } catch {
      setProblem(f.errors.failed);
    }
  }

  const chip = (entry: FollowupCandidate, at: boolean, remove: () => void) => (
    <span key={entry.reeId} className="postpg-chip">
      <ReeMarkAvatar ree={markOf(entry)} size={20} />
      <span>
        {at && '@'}
        {entry.reeName}
      </span>
      {!at && <small>{n(entry.price)}</small>}
      <button
        type="button"
        aria-label={fill(f.remove, { name: entry.reeName })}
        title={fill(f.remove, { name: entry.reeName })}
        disabled={busy}
        onClick={() => {
          remove();
          /* The button is about to go. */
          input.current?.focus();
        }}
      >
        <Icon name="close" className="" />
      </button>
    </span>
  );

  return (
    <form
      ref={form}
      id="followup"
      className="postpg-box"
      aria-label={f.label}
      aria-busy={busy || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        void run(send);
      }}
    >
      {named.length > 0 && (
        <div className="postpg-chips">
          {newRees.map((entry) => chip(entry, false, () => setAdded((current) => current.filter((other) => other.reeId !== entry.reeId))))}
          {picked.map((entry) => chip(entry, true, () => setMentions((current) => current.filter((other) => other !== entry.reeId))))}
        </div>
      )}
      <div className="postpg-box-row">
        <Icon name="chat" className="" />
        <textarea
          ref={input}
          aria-label={f.label}
          placeholder={isPrivate ? w.placeholderPrivate : aiOnly ? w.placeholderAi : w.placeholder}
          value={question}
          rows={1}
          maxLength={POST_QUESTION_MAX + 50}
          readOnly={busy}
          aria-controls={picking ? `${id}-at` : undefined}
          aria-activedescendant={picking && open.length > 0 ? `${id}-at-${Math.min(active, open.length - 1)}` : undefined}
          onChange={(event) => {
            const { value } = event.target;
            setQuestion(value);
            setProblem(null);
            /* "@" at the start, or after a space, opens the list. */
            const at = /(^|\s)@$/.test(value) && open.length > 0 && mentions.length < FOLLOWUP_MAX_MENTIONS;
            if (at) setActive(0);
            setPicking(at);
          }}
          onKeyDown={(event) => {
            /* The Enter that ends a word neither picks a Ree nor sends. */
            if (isImeKey(event)) return;
            if (picking && event.key === 'Escape') {
              event.preventDefault();
              return setPicking(false);
            }
            if (picking && open.length > 0) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                return setActive((current) => (current + (event.key === 'ArrowDown' ? 1 : open.length - 1)) % open.length);
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                return pick(open[Math.min(active, open.length - 1)]!.reeId);
              }
            }
            if (isSendKey(event)) {
              event.preventDefault();
              void run(send);
            }
          }}
        />
        <button type="submit" className="postpg-go" disabled={busy || short} aria-label={busy ? f.sending : w.send}>
          <Icon name="send" className="" />
          <span>{busy ? f.sending : w.send}</span>
        </button>
      </div>
      {picking && (
        <div className="postpg-picker">
          <p className="ui-small">{isPrivate ? f.pickerTitlePrivate : f.pickerTitle}</p>
          {open.length === 0 && <p className="ui-small">{f.pickerEmpty}</p>}
          <div id={`${id}-at`} role="listbox" aria-label={f.at} className="postpg-picks">
            {open.map((entry, index) => (
              <button key={entry.reeId} id={`${id}-at-${index}`} type="button" role="option" aria-selected={index === active} className="postpg-pick" onPointerEnter={() => setActive(index)} onClick={() => pick(entry.reeId)}>
                <ReeMarkAvatar ree={markOf(entry)} size={26} />
                <span>{entry.reeName}</span>
                <small>{fill(entry.paid ? f.pricePaid : f.priceFree, { n: n(entry.price) })}</small>
              </button>
            ))}
          </div>
        </div>
      )}
      {adding && (
        <ReePicker
          id={`${id}-add`}
          title={fill(f.addPickerTitle, { max: PRIVATE_POST_MAX_REES })}
          exclude={[...candidates, ...added].map((entry) => entry.reeId)}
          onPick={(option) => {
            setAdded((current) => (current.some((entry) => entry.reeId === option.reeId) || candidates.length + current.length >= PRIVATE_POST_MAX_REES ? current : [...current, option]));
            setAdding(false);
            input.current?.focus();
          }}
          onClose={() => {
            setAdding(false);
            addButton.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {problem && (
        <Note tone="err" role="alert">
          {problem}
        </Note>
      )}
      {short && (
        <Note tone="warn" icon="wallet">
          {fill(f.topUp, { fee: QUERY_BASE_FEE })} <Link href="/settings?tab=balance">{f.topUpGo}</Link>
        </Note>
      )}
      <div className="postpg-box-bar">
        {candidates.length > 0 && (
          <button
            type="button"
            className="postpg-sm-chip"
            aria-expanded={picking}
            disabled={busy || open.length === 0 || mentions.length >= FOLLOWUP_MAX_MENTIONS}
            onClick={() => {
              setActive(0);
              setPicking((current) => !current);
              /* The arrows and Enter work from the box. */
              input.current?.focus();
            }}
          >
            {w.at}
          </button>
        )}
        {isPrivate && (
          <button
            ref={addButton}
            type="button"
            className="postpg-sm-chip"
            data-ree-picker=""
            aria-expanded={adding}
            aria-controls={adding ? `${id}-add` : undefined}
            disabled={busy || full}
            title={full ? f.errors.too_many_rees : undefined}
            onClick={() => setAdding((current) => !current)}
          >
            <Icon name="plus" className="" />
            {w.addRee}
          </button>
        )}
        {/* Who answers and what it costs; when no Ree can, the AI does, at its fee. */}
        <small title={aiOnly ? undefined : fill(t.posts.ai.followupCost, { fee: n(AI_ANSWER_FEE) })}>{cost}</small>
      </div>
    </form>
  );
});
