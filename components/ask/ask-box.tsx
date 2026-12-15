'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { POST_DETAIL_MAX, POST_MAX_ANSWERS, POST_QUESTION_MAX, PRIVATE_POST_MAX_REES, PRIVATE_POST_SUGGESTIONS, type PostView, type PrivateReeOption } from '@/lib/domain/post';
import { POST_IMAGE_MAX, POST_IMAGE_MAX_BYTES, POST_IMAGE_TYPES } from '@/lib/domain/post-images';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { usePostImages, type PostImagesState } from '@/components/posts/post-images';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Segmented } from '@/components/ui/kit/choices';
import { Button, buttonClass, Checkbox, Input, Note, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { keepAskDraft, readAskDraft, windowVisibility, type AskOwner } from '@/components/ask/drafts';
import { afterRefusal, canSend, quoteFrom, sendRequest, shouldLookUp, suggestRequest, tokenFor, tokenSpent, type AskForm, type AskTokens, type QuoteState } from '@/components/ask/flow';
import { askTextProblem, privateMaxCost, publishedPostHref, replacesSendingPage, type AskRefusal, type AskVisibility, type Mention } from '@/components/ask/rules';
import { isSendKey } from '@/lib/client/ime';
import './ask-box.css';

interface Allowance {
  balance: number;
  baseFee: number;
  maxAnswers: number;
  maxCost: number;
}

/** A Ree's own box (its page, its share page): it is named in a public post and chosen in a private one. */
export interface AskRee extends Mention {
  /** This Ree as a private question lists it, at the viewer's price. */
  option: PrivateReeOption;
  /** It answers public posts; when not, only 私密提问 is offered. */
  takesPosts: boolean;
}

export interface AskBoxProps {
  /** The account looking at the page, or null for a visitor: whose drafts the box may show. */
  owner: AskOwner;
  ree?: AskRee | null;
  /** The Ree a public post names, outside a Ree's own box. */
  mention?: Mention | null;
  /** "引用提问": the post, or the answer, that a public post quotes. */
  quote?: { postId: string; answerId: string | null } | null;
  /** The Rees a private question starts with, in place of the suggestions. */
  reeIds?: string[] | null;
  visibility?: AskVisibility;
  question?: string;
  /** Where what is typed waits in this tab (`HOME_DRAFT`, `askDraftKey(slug)`). It is put back over `question`, and dropped once sent. */
  draftKey?: string | null;
  /** A visitor: the same box with 登录后提问, which keeps the draft and goes here. It must come back to this page. */
  loginHref?: string | null;
  autoFocus?: boolean;
  /** Told the new post's id before its page opens (a share page's conversion). */
  onPublished?: (id: string) => void;
  /** How to leave for the new post's page (the post window has to know: `composerExit`). */
  leave?: (navigate: () => void) => void;
  /** The share page's box: its sides are 公开帖子 / Ask privately (v48 share page, `posts.ask`), not the composer's. */
  shareLabels?: boolean;
}

/** The question that, unchanged this long, asks for suggested Rees. */
const SUGGEST_DELAY_MS = 600;

export const PREFILL_EVENT = 're0:ask-box';

/** Put a question into the box with this draft key (a sample question on the same page) and bring it into focus. */
export function prefillAsk(draftKey: string, text: string): void {
  window.dispatchEvent(new CustomEvent(PREFILL_EVENT, { detail: { draftKey, text } }));
}

/**
 * The one ask box: 首页's post window now, a Ree's page and its share page
 * when they take the new design (docs/design/redesign-build.md). It only
 * asks. 公开 / 私密 is one switch over one form: the question, the detail
 * and the images stay as it moves, and what only a public post has -- the
 * mention, the quote, 匿名 -- is neither shown nor sent with a private one.
 *
 * Public: the most relevant Rees answer, the mentioned one first. Private:
 * the Rees chosen answer -- suggested from the question until the author
 * changes the list -- each at the price shown, all held at once; with none
 * chosen, the AI alone (只问 AI). A price raised meanwhile comes back to be
 * agreed to. Cmd/Ctrl+Enter sends. Sending the same thing again, after its
 * answer was lost, opens the post it made (`tokenFor`).
 *
 * The steps are flow.ts, the drafts drafts.ts. Another account looking at
 * the page gets a new box: nothing typed in this one is left on screen.
 *
 * Every rule is the server's (`/api/posts`, `/api/posts/private`); the box
 * only says them early. The question is only ever sent in a body.
 */
export function AskBox(props: AskBoxProps) {
  return <Box key={props.owner ?? 'visitor'} {...props} />;
}

function Box({ owner, ree = null, mention: initialMention = null, quote = null, reeIds = null, visibility: initialVisibility = 'public', question: initialQuestion = '', draftKey = null, loginHref = null, autoFocus = false, onPublished, leave, shareLabels = false }: AskBoxProps) {
  const { t, locale } = useI18n();
  const c = t.posts.composer;
  const router = useRouter();
  const id = useId();
  const closed = ree !== null && !ree.takesPosts;

  const [visibility, setVisibility] = useState<AskVisibility>(closed ? 'private' : initialVisibility);
  const [question, setQuestion] = useState(initialQuestion);
  const [detail, setDetail] = useState('');
  const [showDetail, setShowDetail] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [mention, setMention] = useState<Mention | null>(ree ?? initialMention);
  const [chosen, setChosen] = useState<PrivateReeOption[]>(ree ? [ree.option] : []);
  /* Once the author removes, adds or brings their own Rees, suggestions no longer replace their list. */
  const [touched, setTouched] = useState(Boolean(ree || reeIds?.length));
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; tone: 'err' | 'warn'; topUp?: boolean } | null>(null);
  const tokens = useRef<AskTokens>({});
  /* An input method is still composing a word. */
  const [composing, setComposing] = useState(false);
  const images = usePostImages();
  const questionBox = useRef<HTMLTextAreaElement>(null);
  const pickButton = useRef<HTMLButtonElement>(null);

  const isPrivate = visibility === 'private';
  const text = question.trim();
  const visitor = loginHref !== null;

  /* ---- The draft ---- */

  useEffect(() => {
    const kept = draftKey ? readAskDraft(draftKey, owner) : null;
    if (!draftKey || !kept) return;
    /* A Ree's box also remembers who it was for; the post window is opened on one or the other. */
    const next = ree ? (closed ? 'private' : kept.visibility) : windowVisibility(initialVisibility, kept);
    setQuestion(kept.text);
    setVisibility(next);
    /* Put back as private, it stays private from now on. */
    if (next === 'private') keepAskDraft(draftKey, owner, { text: kept.text, visibility: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the box opens
  }, [draftKey]);

  function write(value: string) {
    setQuestion(value);
    setProblem(null);
    if (draftKey) keepAskDraft(draftKey, owner, { text: value, visibility });
  }

  function turn(next: AskVisibility) {
    setVisibility(next);
    setProblem(null);
    setPicking(false);
    if (draftKey) keepAskDraft(draftKey, owner, { text: question, visibility: next });
  }

  const writeNow = useRef(write);
  writeNow.current = write;
  useEffect(() => {
    if (!draftKey) return;
    const prefill = (event: Event) => {
      const detail = (event as CustomEvent<{ draftKey?: string; text?: string }>).detail;
      if (detail?.draftKey !== draftKey || typeof detail.text !== 'string') return;
      writeNow.current(detail.text.slice(0, POST_QUESTION_MAX));
      questionBox.current?.scrollIntoView({ block: 'center' });
      questionBox.current?.focus({ preventScroll: true });
    };
    window.addEventListener(PREFILL_EVENT, prefill);
    return () => window.removeEventListener(PREFILL_EVENT, prefill);
  }, [draftKey]);

  /* ---- What it costs ---- */

  const [allowance, setAllowance] = useState<Allowance | null>(null);
  useEffect(() => {
    if (visitor) return;
    let live = true;
    fetch('/api/posts/allowance', { headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? (response.json() as Promise<Allowance>) : null))
      .then((value) => live && value && setAllowance(value))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [visitor]);

  /* ---- The quote ---- */

  const [quoted, setQuoted] = useState<QuoteState | null>(quote ? { state: 'loading' } : null);
  /* Counted up to load it again. */
  const [quoteTry, setQuoteTry] = useState(0);
  useEffect(() => {
    if (!quote) return;
    const controller = new AbortController();
    void (async () => {
      let next: QuoteState;
      try {
        const response = await fetch(`/api/posts/${quote.postId}`, { signal: controller.signal, headers: { accept: 'application/json' } });
        next = quoteFrom(response.status, response.ok ? ((await response.json()) as PostView) : null, quote.answerId);
      } catch {
        next = quoteFrom(null, null, quote.answerId);
      }
      if (controller.signal.aborted) return;
      setQuoted(next);
      if (next.state === 'shown' && next.mention) setMention(next.mention);
    })();
    return () => controller.abort();
  }, [quote, quoteTry]);

  /* ---- The Rees of a private question ---- */

  const preset = reeIds?.join(',') ?? '';
  useEffect(() => {
    if (!preset) return;
    let live = true;
    fetch(`/api/posts/private/rees?${new URLSearchParams({ ids: preset })}`, { headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? (response.json() as Promise<{ items: PrivateReeOption[] }>) : null))
      .then((body) => live && body && setChosen(body.items.slice(0, PRIVATE_POST_MAX_REES)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [preset]);

  /* The text the suggestions are for. Until they match the question they are still being found, and nothing can be sent: the list would not be the one seen. */
  const [suggestedFor, setSuggestedFor] = useState('');
  const suggests = isPrivate && !touched && !visitor;
  const finding = suggests && Boolean(text) && suggestedFor !== text;
  useEffect(() => {
    if (!suggests) return;
    if (!text) {
      setChosen([]);
      setSuggestedFor('');
      return;
    }
    if (!shouldLookUp({ text, composing, done: (done) => done === suggestedFor })) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { url, init } = suggestRequest(text);
        const response = await fetch(url, { ...init, signal: controller.signal });
        const found = response.ok ? ((await response.json()) as { items: PrivateReeOption[] }).items : [];
        if (controller.signal.aborted) return;
        setChosen(found.slice(0, PRIVATE_POST_SUGGESTIONS));
      } catch {
        /* Replaced by newer text, or offline. Offline, none are suggested: the author can still pick. */
        if (controller.signal.aborted) return;
        setChosen([]);
      }
      setSuggestedFor(text);
    }, SUGGEST_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [suggests, text, suggestedFor, composing]);

  function changeRees(change: (current: PrivateReeOption[]) => PrivateReeOption[]) {
    setTouched(true);
    setProblem(null);
    setChosen(change);
  }
  const full = chosen.length >= PRIVATE_POST_MAX_REES;
  const add = (option: PrivateReeOption) => {
    changeRees((current) => (current.some((entry) => entry.reeId === option.reeId) || current.length >= PRIVATE_POST_MAX_REES ? current : [...current, option]));
    /* The last one that fits closes the list. */
    if (chosen.length + 1 >= PRIVATE_POST_MAX_REES) {
      setPicking(false);
      questionBox.current?.focus();
    }
  };

  /* ---- Sending ---- */

  const aiOnly = isPrivate && chosen.length === 0;
  const total = privateMaxCost(chosen);
  /* Not even one answer is covered. Chosen Rees have their own total, which the server checks. */
  const low = allowance !== null && allowance.balance < allowance.baseFee && (!isPrivate || aiOnly);
  const form: AskForm = { visibility, question, detail, anonymous, mention, quote, rees: chosen, images: images.pathnames };
  const ready = { form, quote: quoted, finding, low, busy };

  async function send() {
    /* Cmd/Ctrl+Enter reaches here with the button disabled. What is wrong with the words or the images is said; the rest the form already shows. */
    if (!canSend({ ...ready, form: { visibility, question: 'any' }, imagesReady: true })) return;
    const wrong = askTextProblem(t, locale, { question, detail });
    if (wrong) return setProblem({ text: wrong, tone: 'err' });
    if (!images.ready) return;
    setBusy(true);
    setProblem(null);
    const taken = tokenFor(tokens.current, form, () => crypto.randomUUID());
    tokens.current = taken.tokens;
    const { url, init } = sendRequest(form, taken.token);
    try {
      const response = await fetch(url, init);
      const reply = (await response.json().catch(() => ({}))) as AskRefusal & { id?: string };
      if (response.ok && reply.id) {
        /* Sent: the form stays busy until the post's page opens, so nothing can send it twice. */
        tokens.current = tokenSpent(tokens.current, visibility);
        if (draftKey) keepAskDraft(draftKey, owner, null);
        onPublished?.(reply.id);
        const href = publishedPostHref(locale, reply.id);
        const go = () => (leave && replacesSendingPage(window.location.search) ? router.replace(href) : router.push(href));
        if (leave) leave(go);
        else go();
        return;
      }
      setBusy(false);
      /* The images are what is wrong: they say so themselves, and the post waits until they are removed. */
      if (reply.error === 'invalid_images') return images.expire(c.imageInvalid);
      const after = afterRefusal(t, locale, chosen, reply);
      setChosen(after.rees);
      setProblem(after.problem);
    } catch {
      setBusy(false);
      setProblem({ text: c.failed, tone: 'err' });
    }
  }

  const sendKey = (event: KeyboardEvent) => {
    if (!visitor && isSendKey(event)) {
      event.preventDefault();
      void send();
    }
  };

  /* ---- */

  const name = mention?.name ?? ree?.name;
  const label = name && (ree || !isPrivate) ? fill(t.posts.ask.heading, { name }) : isPrivate ? c.private : c.label;
  const placeholder = ree && (isPrivate || mention) ? fill(t.posts.ask.placeholder, { name: ree.name }) : isPrivate ? c.privatePlaceholder : c.placeholder;
  const n = (value: number) => formatNumber(value, locale);
  const cost = aiOnly
    ? { text: fill(t.posts.ai.askAiCost, { fee: n(QUERY_BASE_FEE) }), title: fill(t.posts.ai.askAiHint, { fee: QUERY_BASE_FEE }) }
    : isPrivate
      ? { text: fill(c.privateCost, { total: n(total) }), title: fill(c.privateCostTitle, { fee: QUERY_BASE_FEE }) }
      : allowance && { text: fill(c.costShort, { fee: allowance.baseFee, total: allowance.maxCost }), title: fill(c.cost, { max: allowance.maxAnswers, fee: allowance.baseFee, total: allowance.maxCost }) };

  /* The Ree it asks: under 补充说明 as 「会请 X 回答」 (design v47); a visitor's box, which has no 补充说明, keeps it over the question. */
  const mentionChip = mention && !isPrivate && (

        <div className="ask-rees">
          <span className="ask-ree" title={fill(c.mention, { name: mention.name })}>
            <ReeMarkAvatar ree={{ id: mention.id, name: mention.name, avatar: ree?.option.reeAvatar, color: ree?.option.reeColor }} size={20} />
            <span>{visitor ? mention.name : fill(c.mention, { name: mention.name })}</span>
            {/* A visitor's box stays its Ree's. */}
            {!visitor && (
              <button
                type="button"
                aria-label={fill(c.removeMention, { name: mention.name })}
                title={fill(c.removeMention, { name: mention.name })}
                disabled={busy}
                onClick={() => {
                  setMention(null);
                  questionBox.current?.focus();
                }}
              >
                <Icon name="close" className="" />
              </button>
            )}
          </span>
        </div>
  );

  return (
    <div className="ask-box" aria-busy={busy || undefined}>
      <Segmented
        label={t.posts.ask.visibility}
        value={visibility}
        onChange={turn}
        disabled={busy}
        items={[
          { key: 'public', label: shareLabels ? t.posts.ask.public : c.public, icon: 'globe', disabled: closed, title: closed ? fill(t.posts.ask.noPosts, { name: ree.name }) : undefined },
          { key: 'private', label: shareLabels ? t.posts.ask.private : c.private, icon: 'lock' },
        ]}
      />
      {closed && <p className="ui-small">{fill(t.posts.ask.noPosts, { name: ree.name })}</p>}

      {quoted && !isPrivate && (
        <AskQuote
          quote={quoted}
          onRetry={() => {
            setQuoted({ state: 'loading' });
            setQuoteTry((count) => count + 1);
            /* The button is about to go. */
            questionBox.current?.focus();
          }}
        />
      )}
      {visitor && mentionChip}

      <textarea
        ref={questionBox}
        className="ask-question"
        aria-label={label}
        placeholder={placeholder}
        rows={2}
        value={question}
        maxLength={POST_QUESTION_MAX + 50}
        autoFocus={autoFocus}
        readOnly={busy}
        onChange={(event) => write(event.target.value)}
        onPaste={visitor ? undefined : images.onPaste}
        onKeyDown={sendKey}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />

      {visitor ? (
        <>
          <p className="ui-small">{t.posts.ask.visitorHint}</p>
          <div className="ask-foot">
            <span className="ui-small">{fill(t.posts.ask.visitorCost, { fee: formatNumber(isPrivate && ree ? ree.option.price : QUERY_BASE_FEE, locale) })}</span>
            <Link rel="nofollow" href={loginHref} className={buttonClass('primary', { className: 'ask-send' })}>
              <Icon name="door" className="" />
              {t.posts.ask.signIn}
            </Link>
          </div>
        </>
      ) : (
        <>
          {showDetail ? (
            <textarea className="ask-detail" aria-label={c.detail} placeholder={c.detail} rows={2} value={detail} maxLength={POST_DETAIL_MAX + 50} autoFocus readOnly={busy} onPaste={images.onPaste} onKeyDown={sendKey} onChange={(event) => setDetail(event.target.value)} />
          ) : (
            <button type="button" className="ask-more" disabled={busy} onClick={() => setShowDetail(true)}>
              <Icon name="plus" className="" />
              {c.addDetail}
            </button>
          )}

          {mentionChip}

          {isPrivate && (
            <>
              <div className="ask-rees">
                <span className="ui-small" role="status">
                  {finding ? c.suggesting : chosen.length === 0 ? c.noSuggestion : touched ? c.chosen : c.suggested}
                </span>
                {chosen.map((entry) => (
                  <span key={entry.reeId} className="ask-ree">
                    <ReeMarkAvatar ree={{ id: entry.reeId, name: entry.reeName, avatar: entry.reeAvatar, color: entry.reeColor }} size={20} />
                    <span>{entry.reeName}</span>
                    <small>{fill(c.reePrice, { n: n(entry.price) })}</small>
                    <button
                      type="button"
                      aria-label={fill(c.removeRee, { name: entry.reeName })}
                      title={fill(c.removeRee, { name: entry.reeName })}
                      disabled={busy}
                      onClick={() => {
                        changeRees((current) => current.filter((other) => other.reeId !== entry.reeId));
                        pickButton.current?.focus();
                      }}
                    >
                      <Icon name="close" className="" />
                    </button>
                  </span>
                ))}
                <button ref={pickButton} type="button" className="ui-chip" aria-expanded={picking} aria-controls={`${id}-rees`} disabled={busy || full} onClick={() => setPicking((current) => !current)}>
                  <Icon name="plus" className="" />
                  {c.pickRee}
                </button>
              </div>
              {full && <p className="ui-small">{fill(c.pickerFull, { max: PRIVATE_POST_MAX_REES })}</p>}
              {picking && !full && (
                <ReePicker
                  id={`${id}-rees`}
                  exclude={chosen.map((entry) => entry.reeId)}
                  onPick={add}
                  onClose={() => {
                    setPicking(false);
                    pickButton.current?.focus();
                  }}
                />
              )}
            </>
          )}

          <Images images={images} disabled={busy} />
          {problem && (
            <Note tone={problem.tone} role="alert">
              {problem.text} {problem.topUp && <Link href="/settings?tab=balance">{c.topUpGo}</Link>}
            </Note>
          )}
          <p className="ui-small">{aiOnly ? fill(t.posts.ai.askAiHint, { fee: QUERY_BASE_FEE }) : isPrivate ? fill(c.privateHint, { max: PRIVATE_POST_MAX_REES }) : fill(c.publicHintShort, { max: POST_MAX_ANSWERS })}</p>
          {low && (
            <Note tone="warn" icon="wallet">
              {fill(c.topUp, { fee: allowance.baseFee })} <Link href="/settings?tab=balance">{c.topUpGo}</Link>
            </Note>
          )}
          <div className="ask-foot">
            <AddImage images={images} disabled={busy} />
            {!isPrivate && (
              <Checkbox checked={anonymous} disabled={busy} onChange={(event) => setAnonymous(event.target.checked)}>
                {c.anonymous}
              </Checkbox>
            )}
            {cost && (
              <span className="ui-small" title={cost.title}>
                {cost.text}
              </span>
            )}
            <Button look="primary" className="ask-send" icon="send" busy={busy} disabled={!canSend({ ...ready, imagesReady: images.ready })} onClick={() => void send()}>
              {busy ? (isPrivate ? c.privateSending : c.publishing) : aiOnly ? fill(t.posts.ai.askAi, { fee: n(QUERY_BASE_FEE) }) : isPrivate ? c.privateSend : c.publish}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** What a public post quotes: while it loads, once it has, that it could not be loaded (the post can still be sent), or that it is gone (it cannot). */
function AskQuote({ quote, onRetry }: { quote: QuoteState; onRetry: () => void }) {
  const { t } = useI18n();
  const q = t.posts.quote;
  if (quote.state === 'loading') {
    return (
      <p className="ask-quote" role="status">
        {q.loading}
      </p>
    );
  }
  if (quote.state === 'gone') {
    /* v48 c-gone: the quote's place says it is gone, and the note under it why the post cannot go. */
    return (
      <>
        <div className="ask-quote">
          <small>{q.quoting}</small>
          <span>{q.gone}</span>
        </div>
        <Note tone="err" role="alert">
          {q.unavailable}
        </Note>
      </>
    );
  }
  if (quote.state === 'failed') {
    return (
      <Note tone="warn" role="status">
        {t.ui.quoteFailed}{' '}
        <button type="button" className="ask-quote-retry" onClick={onRetry}>
          {t.common.actions.retry}
        </button>
      </Note>
    );
  }
  const { answer, question } = quote.quote.available ? quote.quote : { answer: null, question: '' };
  return (
    <div className="ask-quote">
      <small>
        {q.quoting}
        {answer && ` · ${answer.reeName}`}
      </small>
      <span>{answer ? answer.text : question}</span>
    </div>
  );
}

/** Rees the viewer may ask privately, matching what they type (`/api/posts/private/rees`), at what one answer costs them. Escape closes only this. */
function ReePicker({ id, exclude, onPick, onClose }: { id: string; exclude: readonly string[]; onPick: (option: PrivateReeOption) => void; onClose: () => void }) {
  const { t, locale } = useI18n();
  const c = t.posts.composer;
  const [q, setQ] = useState('');
  const [items, setItems] = useState<PrivateReeOption[] | null>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const response = await fetch(`/api/posts/private/rees?${new URLSearchParams({ q })}`, { signal: controller.signal }).catch(() => null);
      if (controller.signal.aborted) return;
      setItems(response?.ok ? ((await response.json()) as { items: PrivateReeOption[] }).items : []);
    }, q ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q]);
  const shown = items?.filter((entry) => !exclude.includes(entry.reeId));
  return (
    <div
      id={id}
      role="group"
      aria-label={c.pickRee}
      className="ask-picker"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <Input ref={search} round type="search" aria-label={c.pickerSearch} placeholder={c.pickerSearch} value={q} autoFocus onChange={(event) => setQ(event.target.value)} />
      <div className="ask-picker-list">
        {!shown ? (
          <p className="ui-loading" role="status">
            <i className="ui-spinner" aria-hidden="true" />
            {t.common.actions.loading}
          </p>
        ) : shown.length === 0 ? (
          <p className="ui-small" role="status">
            {c.pickerEmpty}
          </p>
        ) : (
          shown.map((entry) => (
            <button
              key={entry.reeId}
              type="button"
              onClick={() => {
                onPick(entry);
                /* Its row is about to go; back to the search for the next one. */
                search.current?.focus();
              }}
            >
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

function AddImage({ images, disabled }: { images: PostImagesState; disabled: boolean }) {
  const { t } = useI18n();
  const c = t.posts.composer;
  const input = useRef<HTMLInputElement>(null);
  const count = images.items.length;
  return (
    <>
      <button type="button" className="ui-chip" disabled={disabled || count >= POST_IMAGE_MAX} title={fill(c.addImageTitle, { max: POST_IMAGE_MAX, mb: POST_IMAGE_MAX_BYTES / 1024 / 1024 })} onClick={() => input.current?.click()}>
        <Icon name="camera" className="" />
        {c.addImage}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept={Object.keys(POST_IMAGE_TYPES).join(',')}
        onChange={(event) => {
          images.add(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
    </>
  );
}

/** The images so far, each removable, and what is happening to them. */
function Images({ images, disabled }: { images: PostImagesState; disabled: boolean }) {
  const { t } = useI18n();
  const c = t.posts.composer;
  if (images.items.length === 0 && !images.notice) return null;
  return (
    <div className="ask-images">
      {images.items.length > 0 && (
        <ul>
          {images.items.map((item, index) => (
            <li key={item.key} className={`is-${item.state}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, not an optimisable asset */}
              <img src={item.preview} alt={fill(t.posts.images.alt, { n: index + 1 })} />
              {item.state === 'uploading' && <i className="ui-spinner" aria-hidden="true" />}
              {item.state !== 'done' && <em>{item.state === 'uploading' ? c.imageUploadingTag : c.imageFailedTag}</em>}
              <button type="button" aria-label={`${c.removeImage} ${index + 1}`} title={c.removeImage} disabled={disabled} onClick={() => images.remove(item.key)}>
                <Icon name="close" className="" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* v48 keeps the hint, and says what went wrong under it. */}
      <p className="ui-small" role={images.uploading ? 'status' : undefined}>
        {images.uploading ? c.imageUploading : c.imageHint}
      </p>
      {images.notice && (
        <Note tone="err" role="alert">
          {images.notice}
        </Note>
      )}
    </div>
  );
}
