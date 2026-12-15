'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { POST_DETAIL_MAX, POST_MAX_ANSWERS, POST_QUESTION_MAX, PRIVATE_POST_MAX_REES, PRIVATE_POST_SUGGESTIONS, quotedAnswerIn, type PostQuote, type PostView, type PrivateReeOption } from '@/lib/domain/post';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { shouldLookUp, suggestRequest } from '@/components/ask/flow';
import { askRefusalText, askTextProblem, privateMaxCost, privatePostBody, publicPostBody, publishedPostHref, replacesSendingPage, withPrices, type AskRefusal, type Mention } from '@/components/ask/rules';
import { isSendKey } from '@/lib/client/ime';
import { QuoteCard } from '@/components/posts/post-card';
import { PrivateReePicker } from '@/components/posts/ree-picker';
import { ImageButton, ImageTray, usePostImages } from '@/components/posts/post-images';
import { ReeAvatar } from '@/components/ui/ree-avatar';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { Icon } from '@/components/ui/icons';
import { useToast } from '@/components/ui/toast';
import './posts.css';
import '@/components/ui/tabs.css';

/*
 * The old look's post forms: a Ree page's and a share page's box
 * (ree-ask.tsx) and the posts feed's (`HomeComposer`). The new one is
 * components/ask/ask-box.tsx, and what both send and say is
 * components/ask/rules.ts. These go when those pages take the new design.
 */
export { composeHref, composerExit, privateMaxCost, publicPostBody, publishedPostHref, type Mention } from '@/components/ask/rules';

interface Allowance {
  balance: number;
  baseFee: number;
  maxAnswers: number;
  maxCost: number;
}

/**
 * What a box that names one Ree (向 … 提问 on its share page and Ree page,
 * ree-ask.tsx) adds to either form: a line above the question (the 公开 /
 * 私密 switch), its own placeholder, the question it starts with and is
 * told of as it changes (the draft kept across signing in and switching),
 * and the new post's id before its page opens (the share page's conversion).
 */
export interface FormFrame {
  head?: ReactNode;
  placeholder?: string;
  question?: string;
  onQuestionChange?: (question: string) => void;
  onPublished?: (id: string) => void;
}

/**
 * The @Ree chip above a public question. Its × sits on the chip's top-right
 * corner: shown on hover and on keyboard focus, and always on a touch screen,
 * which has no hover (posts.css `.mention-remove`).
 */
export function MentionChip({ name, onRemove }: { name: string; onRemove: () => void }) {
  const { t } = useI18n();
  const c = t.posts.composer;
  const label = fill(c.removeMention, { name });
  return (
    <span className="fu-chip ask-chip mention-chip" title={fill(c.mention, { name })}>
      <Icon name="at" className="size-3.5" />
      {name}
      <button type="button" className="mention-remove" aria-label={label} title={label} onClick={onRemove}>
        <Icon name="close" className="" />
      </button>
    </span>
  );
}

/**
 * The public post form (v5 "发帖"): the question, an optional detail, 匿名发布,
 * the mentioned Ree, and what today's post costs. Publishing opens the
 * post's page, which shows the Rees answering. The mentioned Ree -- the
 * one a Ree page or share page box is for, the one 发帖问它 names, a quoted
 * answer's -- is a chip with its own ×: without it the post goes to the
 * most relevant Rees, as any other.
 */
export function PublicPostForm({ mention: initialMention = null, quote = null, autoFocus = false, leave, head, placeholder, question: initialQuestion = '', onQuestionChange, onPublished }: { mention?: Mention | null; quote?: { postId: string; answerId: string | null } | null; autoFocus?: boolean; leave?: (navigate: () => void) => void } & FormFrame) {
  const { t, locale } = useI18n();
  const c = t.posts.composer;
  const router = useRouter();
  const toast = useToast();
  const [question, setQuestion] = useState(initialQuestion);
  const [detail, setDetail] = useState('');
  const [showDetail, setShowDetail] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [mention, setMention] = useState(initialMention);
  const questionBox = useRef<HTMLTextAreaElement>(null);
  /* Taking the mention off: the question keeps the focus the × had. */
  const unmention = () => {
    setMention(null);
    questionBox.current?.focus();
  };
  const [allowance, setAllowance] = useState<Allowance | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* "引用提问": the quoted post (and answer) as the card will show it; quoting an answer names its Ree. */
  const [quoted, setQuoted] = useState<PostQuote | 'loading' | 'gone' | null>(quote ? 'loading' : null);
  useEffect(() => {
    if (!quote) return;
    let live = true;
    fetch(`/api/posts/${quote.postId}`, { headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? (response.json() as Promise<PostView>) : null))
      .then((view) => {
        if (!live) return;
        const shown = quote.answerId && view ? quotedAnswerIn(view, quote.answerId) : null;
        if (!view || view.status !== 'published' || view.deleted || (quote.answerId && !shown)) return setQuoted('gone');
        setQuoted({
          kind: shown ? 'answer' : 'post',
          available: true,
          postId: view.id,
          question: view.question,
          author: view.author,
          createdAt: view.createdAt,
          answer: shown ? { id: shown.id, reeId: shown.reeId, reeName: shown.reeName, reeSlug: shown.reeSlug, reeAvatar: shown.reeAvatar, reeColor: shown.reeColor, text: shown.text.replace(/ ?\[\d{1,2}\]/g, '').slice(0, 160) } : null,
        });
        if (shown) setMention({ id: shown.reeId, name: shown.reeName });
      })
      .catch(() => live && setQuoted('gone'));
    return () => {
      live = false;
    };
  }, [quote]);
  /* One token per post being written: a second submit of the same one returns the same post (S4). */
  const [token, setToken] = useState(() => crypto.randomUUID());
  const images = usePostImages();
  /* "图片上传中…" from an early Cmd/Ctrl+Enter goes once the uploads are done. */
  useEffect(() => {
    if (images.ready) setError((current) => (current === c.imageUploading ? null : current));
  }, [images.ready, c.imageUploading]);

  useEffect(() => {
    let live = true;
    fetch('/api/posts/allowance', { headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? (response.json() as Promise<Allowance>) : null))
      .then((value) => live && value && setAllowance(value))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  async function publish() {
    if (busy) return;
    const wrong = askTextProblem(t, locale, { question, detail });
    if (wrong) return setError(wrong);
    /* Cmd/Ctrl+Enter reaches here with uploads running or failed: say so rather than do nothing. */
    if (!images.ready) return setError(images.uploading ? c.imageUploading : c.imageFailed);
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/posts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(publicPostBody({ question, detail, anonymous, mention, quote, clientToken: token, images: images.pathnames })),
      });
      const body = (await response.json().catch(() => ({}))) as AskRefusal & { id?: string };
      if ((response.status === 201 || response.status === 200) && body.id) {
        /* Published: the form stays busy and empty until the post's page opens, so nothing can send it twice. */
        setQuestion('');
        setDetail('');
        images.clear();
        setToken(crypto.randomUUID());
        onPublished?.(body.id);
        const href = publishedPostHref(locale, body.id);
        const go = () => (leave && replacesSendingPage(window.location.search) ? router.replace(href) : router.push(href));
        if (leave) leave(go);
        else go();
        return;
      }
      setBusy(false);
      setError(askRefusalText(t, locale, body));
    } catch {
      toast(c.failed);
      setBusy(false);
    }
  }

  const write = (value: string) => {
    setQuestion(value);
    onQuestionChange?.(value);
  };

  return (
    <div className="post-form">
      {head}
      {quoted && (
        <div className="post-form-quote">
          <span className="post-hint">{t.posts.quote.quoting}</span>
          {quoted === 'loading' ? <p className="post-hint">{t.posts.quote.loading}</p> : <QuoteCard quote={quoted === 'gone' ? { kind: quote?.answerId ? 'answer' : 'post', available: false } : quoted} now={Date.now()} />}
        </div>
      )}
      {mention && (
        <div className="ree-pick">
          <MentionChip name={mention.name} onRemove={unmention} />
        </div>
      )}
      <textarea
        ref={questionBox}
        aria-label={c.label}
        placeholder={(initialMention && !mention ? null : placeholder) ?? c.placeholder}
        value={question}
        maxLength={POST_QUESTION_MAX + 50}
        autoFocus={autoFocus}
        onChange={(event) => write(event.target.value)}
        onPaste={images.onPaste}
        onKeyDown={(event) => {
          if (isSendKey(event)) void publish();
        }}
      />
      {showDetail && (
        <textarea className="post-detail" aria-label={c.detail} placeholder={c.detail} value={detail} maxLength={POST_DETAIL_MAX + 50} onPaste={images.onPaste} onChange={(event) => setDetail(event.target.value)} />
      )}
      <ImageTray images={images} />
      {error && (
        <p className="post-error" role="alert">
          {error}
        </p>
      )}
      {/* One line under the box (v6); the full sentence is the title of each short one. */}
      <p className="post-hint" title={fill(c.publicHint, { max: POST_MAX_ANSWERS })}>{fill(c.publicHintShort, { max: POST_MAX_ANSWERS })}</p>
      {/* A top-up when not even one answer is covered (2026-11-19). */}
      {allowance && allowance.balance < allowance.baseFee && (
        <p className="post-hint">
          <Link href="/settings?tab=balance" className="text-blue hover:underline">
            {fill(c.topUp, { fee: allowance.baseFee })} → {c.topUpGo}
          </Link>
        </p>
      )}
      <div className="post-composer-foot">
        {/* What posting costs, beside the buttons: nothing; each answer, and the most the automatic ones can cost. */}
        {allowance && (
          <small className="post-cost" title={fill(c.cost, { max: allowance.maxAnswers, fee: allowance.baseFee, total: allowance.maxCost })}>
            {fill(c.costShort, { fee: allowance.baseFee, total: allowance.maxCost })}
          </small>
        )}
        {!showDetail && (
          <button type="button" className="icon-btn" onClick={() => setShowDetail(true)}>
            <Icon name="plus" className="size-3.5" />
            {c.addDetail}
          </button>
        )}
        <ImageButton images={images} disabled={busy} />
        <label>
          <input type="checkbox" checked={anonymous} onChange={(event) => setAnonymous(event.target.checked)} />
          {c.anonymous}
        </label>
        <button type="button" className="btn btn-sm" disabled={busy || !question.trim() || !images.ready || (allowance !== null && allowance.balance < allowance.baseFee)} onClick={() => void publish()}>
          {busy ? <i className="spinner" /> : null}
          {busy ? c.publishing : c.publish}
        </button>
      </div>
    </div>
  );
}

/** The question that, unchanged this long, asks for suggested Rees. */
const SUGGEST_DELAY_MS = 600;

/**
 * 私密提问 (design 稿 2): the question, the Rees that answer it -- suggested
 * from the question (up to three, preselected), removable, more with
 * "选 Ree", at most five, each with its price -- and the most it can cost.
 * Sending holds every price shown at once and opens the private post; a
 * price raised meanwhile comes back to confirm again. `reeIds` (a link's
 * `&rees=`) preselects Rees instead of the suggestions; `rees` gives them
 * already resolved.
 */
export function PrivatePostForm({ reeIds = null, rees = null, question: initialQuestion = '', autoFocus = false, leave, head, placeholder, onQuestionChange, onPublished }: { reeIds?: string[] | null; rees?: PrivateReeOption[] | null; autoFocus?: boolean; leave?: (navigate: () => void) => void } & FormFrame) {
  const { t, locale } = useI18n();
  const c = t.posts.composer;
  const router = useRouter();
  const [question, setQuestion] = useState(initialQuestion);
  const [detail, setDetail] = useState('');
  const [showDetail, setShowDetail] = useState(false);
  const [chosen, setChosen] = useState<PrivateReeOption[]>(rees ?? []);
  /* Once the author removes, adds or brings their own Rees, suggestions no longer replace their list. */
  const [touched, setTouched] = useState(Boolean(rees?.length || reeIds?.length));
  const [suggesting, setSuggesting] = useState(false);
  /* An input method is still composing a word: suggestions wait for it. */
  const [composing, setComposing] = useState(false);
  const askedFor = useRef('');
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lacking, setLacking] = useState(false);
  /* One token per question being written: a second submit of the same one opens the same post. */
  const [token, setToken] = useState(() => crypto.randomUUID());
  const images = usePostImages();
  /* "图片上传中…" from an early Cmd/Ctrl+Enter goes once the uploads are done. */
  useEffect(() => {
    if (images.ready) setError((current) => (current === c.imageUploading ? null : current));
  }, [images.ready, c.imageUploading]);

  const preset = reeIds?.join(',') ?? '';
  useEffect(() => {
    if (!preset || rees?.length) return;
    let live = true;
    fetch(`/api/posts/private/rees?${new URLSearchParams({ ids: preset })}`, { headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? (response.json() as Promise<{ items: PrivateReeOption[] }>) : null))
      .then((body) => live && body && setChosen(body.items.slice(0, PRIVATE_POST_MAX_REES)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [preset, rees]);

  const text = question.trim();
  useEffect(() => {
    if (touched || !shouldLookUp({ text, composing, done: (done) => done === askedFor.current })) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSuggesting(true);
      try {
        const { url, init } = suggestRequest(text);
        const response = await fetch(url, { ...init, signal: controller.signal });
        if (response.ok) askedFor.current = text;
        if (response.ok) setChosen(((await response.json()) as { items: PrivateReeOption[] }).items.slice(0, PRIVATE_POST_SUGGESTIONS));
      } catch {
        /* aborted by newer text, or offline: the list stays as it was */
      } finally {
        if (!controller.signal.aborted) setSuggesting(false);
      }
    }, SUGGEST_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, touched, composing]);

  const total = privateMaxCost(chosen);
  const full = chosen.length >= PRIVATE_POST_MAX_REES;
  const remove = (reeId: string) => {
    setTouched(true);
    setChosen((current) => current.filter((entry) => entry.reeId !== reeId));
  };
  const add = (option: PrivateReeOption) => {
    setTouched(true);
    setChosen((current) => (current.some((entry) => entry.reeId === option.reeId) || current.length >= PRIVATE_POST_MAX_REES ? current : [...current, option]));
    setPicker(false);
  };

  async function send() {
    if (busy) return;
    const wrong = askTextProblem(t, locale, { question, detail });
    if (wrong) return setError(wrong);
    if (!images.ready) return setError(images.uploading ? c.imageUploading : c.imageFailed);
    setBusy(true);
    setError(null);
    setLacking(false);
    try {
      const response = await fetch('/api/posts/private', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(privatePostBody({ question, detail, rees: chosen, clientToken: token, images: images.pathnames })),
      });
      const body = (await response.json().catch(() => ({}))) as AskRefusal & { id?: string };
      if ((response.status === 201 || response.status === 200) && body.id) {
        /* Asked: the form stays busy until the post's page opens, so nothing is held twice. */
        setToken(crypto.randomUUID());
        onPublished?.(body.id);
        const href = publishedPostHref(locale, body.id);
        const go = () => (leave && replacesSendingPage(window.location.search) ? router.replace(href) : router.push(href));
        if (leave) leave(go);
        else go();
        return;
      }
      setBusy(false);
      if (body.error === 'price_changed' && body.prices) {
        /* Nothing was held: the new prices are shown and the author sends again to agree to them. */
        const prices = body.prices;
        setChosen((current) => withPrices(current, prices));
        return setError(c.priceChanged);
      }
      if (body.error === 'insufficient_credits') setLacking(true);
      setError(askRefusalText(t, locale, body));
    } catch {
      setError(c.failed);
      setBusy(false);
    }
  }

  return (
    <div className="post-form">
      {head}
      <textarea
        aria-label={c.private}
        placeholder={placeholder ?? c.privatePlaceholder}
        value={question}
        maxLength={POST_QUESTION_MAX + 50}
        autoFocus={autoFocus}
        onChange={(event) => {
          setQuestion(event.target.value);
          onQuestionChange?.(event.target.value);
        }}
        onPaste={images.onPaste}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={(event) => {
          if (isSendKey(event)) void send();
        }}
      />
      {showDetail && (
        <textarea className="post-detail" aria-label={c.detail} placeholder={c.detail} value={detail} maxLength={POST_DETAIL_MAX + 50} onPaste={images.onPaste} onChange={(event) => setDetail(event.target.value)} />
      )}
      <ImageTray images={images} />
      <div className="ree-pick">
        <span className="post-hint">{chosen.length === 0 ? (suggesting ? c.suggesting : c.noSuggestion) : touched ? c.chosen : c.suggested}</span>
        {chosen.map((entry) => (
          <span key={entry.reeId} className="fu-chip">
            <ReeAvatar avatar={entry.reeAvatar} color={entry.reeColor} size="sm" className="size-[18px]!" />
            {entry.reeName}
            <small>{formatNumber(entry.price, locale)}</small>
            <button type="button" aria-label={fill(c.removeRee, { name: entry.reeName })} title={fill(c.removeRee, { name: entry.reeName })} onClick={() => remove(entry.reeId)}>
              <Icon name="close" className="" />
            </button>
          </span>
        ))}
        <button type="button" className="icon-btn chip-btn" data-ree-picker="" aria-expanded={picker} disabled={full} title={full ? fill(c.pickerFull, { max: PRIVATE_POST_MAX_REES }) : undefined} onClick={() => setPicker((current) => !current)}>
          <Icon name="plus" className="" />
          {c.pickRee}
        </button>
      </div>
      {picker && <PrivateReePicker title={c.pickRee} exclude={chosen.map((entry) => entry.reeId)} inline onPick={add} onClose={() => setPicker(false)} />}
      {error && (
        <p className="post-error" role="alert">
          {error}
        </p>
      )}
      {lacking && (
        <p className="post-hint">
          <Link href="/settings?tab=balance" className="text-blue hover:underline">
            {c.topUpGo} →
          </Link>
        </p>
      )}
      <p className="post-hint">{fill(c.privateHint, { max: PRIVATE_POST_MAX_REES })}</p>
      <div className="post-composer-foot">
        <small className="post-cost" title={fill(c.privateCostTitle, { fee: QUERY_BASE_FEE })}>
          {chosen.length === 0 ? fill(t.posts.ai.askAiCost, { fee: formatNumber(QUERY_BASE_FEE, locale) }) : fill(c.privateCost, { total: formatNumber(total, locale) })}
        </small>
        {!showDetail && (
          <button type="button" className="icon-btn" onClick={() => setShowDetail(true)}>
            <Icon name="plus" className="size-3.5" />
            {c.addDetail}
          </button>
        )}
        <ImageButton images={images} disabled={busy} />
        {chosen.length === 0 ? (
          <button type="button" className="btn btn-sm" title={fill(t.posts.ai.askAiHint, { fee: QUERY_BASE_FEE })} disabled={busy || !text || suggesting || !images.ready} onClick={() => void send()}>
            {busy ? <i className="spinner" /> : <Icon name="sparkle" className="size-3.5" />}
            {busy ? c.privateSending : fill(t.posts.ai.askAi, { fee: formatNumber(QUERY_BASE_FEE, locale) })}
          </button>
        ) : (
          <button type="button" className="btn btn-sm" disabled={busy || !text || !images.ready} onClick={() => void send()}>
            {busy ? <i className="spinner" /> : <Icon name="lock" className="size-3.5" />}
            {busy ? c.privateSending : c.privateSend}
          </button>
        )}
      </div>
      {chosen.length === 0 && text && !suggesting && <p className="post-hint ai-ask-only">{fill(t.posts.ai.askAiHint, { fee: QUERY_BASE_FEE })}</p>}
    </div>
  );
}

/** 公开帖子 / 私密提问: the two tabs over the feed's box. */
function ComposerTabs({ tab, onChange, className = '' }: { tab: 'public' | 'private'; onChange: (tab: 'public' | 'private') => void; className?: string }) {
  const { t } = useI18n();
  const c = t.posts.composer;
  return (
    <div className={`cl-tabs ${className}`.trim()} role="tablist" aria-label={c.label}>
      {(['public', 'private'] as const).map((key) => (
        <button key={key} type="button" role="tab" aria-selected={tab === key} className={`cl-tab${tab === key ? ' active' : ''}`} onClick={() => onChange(key)}>
          <Icon name={key === 'public' ? 'globe' : 'lock'} className="" />
          {key === 'public' ? c.public : c.private}
        </button>
      ))}
    </div>
  );
}

/**
 * The posts feed's box (`/?tab=…`): the two forms behind 公开帖子 / 私密提问
 * tabs, the question kept across switching; a sign-in card for a visitor.
 */
export function HomeComposer({ signedIn }: { signedIn: boolean }) {
  const { t } = useI18n();
  const c = t.posts.composer;
  const [tab, setTab] = useState<'public' | 'private'>('public');
  const [question, setQuestion] = useState('');
  if (!signedIn) {
    return (
      <div className="post-composer is-visitor">
        <span className="grid size-10 place-items-center rounded-full bg-soft text-blue">
          <Icon name="chat" className="size-4" />
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <strong className="block text-[13px]">{c.visitorTitle}</strong>
            <small className="text-[11px] text-muted">{c.visitorBody}</small>
          </div>
          <Link rel="nofollow" href="/login?returnTo=%2F%3Fcompose%3Dpublic" className="btn btn-sm">
            {c.signIn}
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="post-composer">
      <span className="grid size-10 place-items-center rounded-full bg-soft text-blue">
        <Icon name="chat" className="size-4" />
      </span>
      {tab === 'public' ? (
        <PublicPostForm key="public" head={<ComposerTabs tab={tab} onChange={setTab} className="composer-tabs" />} question={question} onQuestionChange={setQuestion} />
      ) : (
        <PrivatePostForm key="private" head={<ComposerTabs tab={tab} onChange={setTab} className="composer-tabs" />} question={question} onQuestionChange={setQuestion} />
      )}
    </div>
  );
}
