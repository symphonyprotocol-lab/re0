import type { Messages } from '@/i18n';
import type { Locale } from '@/i18n/locale';
import { explorePath } from '@/lib/domain/explore';
import { POST_QUESTION_MAX, type PostQuote, type PostView, type PrivateReeOption } from '@/lib/domain/post';
import type { AskDraft, AskOwner } from '@/components/ask/drafts';
import { askRefusalText, composeHref, privatePostBody, publicPostBody, withPrices, type AskRefusal, type AskVisibility, type Mention } from '@/components/ask/rules';

/*
 * The ask box's steps as plain functions: what a send is, when it may
 * happen and what its answer changes. ask-box.tsx keeps the state and calls
 * these; tests/unit/ask-flow.test.ts runs them in the order people do.
 */

/** Everything in the box that can be sent. */
export interface AskForm {
  visibility: AskVisibility;
  question: string;
  detail: string;
  anonymous: boolean;
  mention: Mention | null;
  quote: { postId: string; answerId: string | null } | null;
  rees: readonly PrivateReeOption[];
  /** The uploaded images' pathnames. */
  images: string[];
}

/* ---- One send, once ---- */

/** The last send in one visibility: what it said and the token it went with. */
export interface AskToken {
  content: string;
  token: string;
}
export type AskTokens = Readonly<Partial<Record<AskVisibility, AskToken>>>;

function bodyOf(form: AskForm, clientToken: string) {
  return form.visibility === 'private' ? privatePostBody({ ...form, clientToken }) : publicPostBody({ ...form, clientToken });
}

/** What this send says, for telling one send from another. Not the prices: agreeing to a new price is the same question. */
function contentOf(form: AskForm): string {
  const body = bodyOf(form, '');
  return JSON.stringify('fees' in body ? { ...body, fees: null, reeIds: [...body.reeIds].sort() } : body);
}

/**
 * The token to send this with. The server makes one post per token, so a
 * send whose answer was lost can be sent again and opens the post it made.
 * Public and private each have their own: they are different posts, and
 * one's token would stand for the other's. Switching to the other and back
 * keeps both; only different content, or a send that succeeded
 * (`tokenSpent`), makes a new one, and only for that visibility.
 */
export function tokenFor(tokens: AskTokens, form: AskForm, mint: () => string): { token: string; tokens: AskTokens } {
  const content = contentOf(form);
  const last = tokens[form.visibility];
  if (last?.content === content) return { token: last.token, tokens };
  const token = mint();
  return { token, tokens: { ...tokens, [form.visibility]: { content, token } } };
}

/** After a send succeeded. */
export function tokenSpent(tokens: AskTokens, visibility: AskVisibility): AskTokens {
  return { ...tokens, [visibility]: undefined };
}

/* ---- Requests: the question is in the body, never in the address ---- */

export interface AskRequest {
  url: string;
  init: { method: 'POST'; headers: Record<string, string>; body: string };
}

const post = (url: string, body: unknown): AskRequest => ({ url, init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } });

export function sendRequest(form: AskForm, clientToken: string): AskRequest {
  return post(form.visibility === 'private' ? '/api/posts/private' : '/api/posts', bodyOf(form, clientToken));
}

/** The Rees suggested for a private question. */
export function suggestRequest(question: string): AskRequest {
  return post('/api/posts/private/suggest', { q: question.slice(0, POST_QUESTION_MAX) });
}

/** 首页's preview of the Rees that can answer. */
export function previewRequest(question: string): AskRequest {
  return post('/api/home/matches', { q: question.slice(0, POST_QUESTION_MAX) });
}

/* ---- 首页's 发送 ---- */

/** The search for a draft: the only address on 首页 that carries what was typed. A private draft has none (null). */
export function homeSearchHref({ text, visibility }: AskDraft): string | null {
  const q = text.trim();
  return q && visibility === 'public' ? explorePath({ q, category: null, sort: 'active' }) : null;
}

/**
 * What Enter, 发送 and any other submit of 首页's box do; null when there
 * is nothing in it. A public draft is searched for. A private one opens the
 * private window on this page, or sign-in for a visitor: the draft waits in
 * this tab, so neither address has it, and nothing is sent.
 */
export function homeSend({ draft, owner, pathname, params }: { draft: AskDraft; owner: AskOwner; pathname: string; params: string }): { to: 'search' | 'window' | 'login'; href: string } | null {
  if (!draft.text.trim()) return null;
  const search = homeSearchHref(draft);
  if (search) return { to: 'search', href: search };
  return owner === null ? { to: 'login', href: HOME_LOGIN } : { to: 'window', href: composeHref(pathname, params, { compose: 'private' }) };
}

/** Signing in from 首页, and back to it. */
export const HOME_LOGIN = '/login?returnTo=%2F';

/* ---- What a refusal changes ---- */

/** The chosen Rees (at the new prices, when that is why), and what to say. Nothing was sent; the author sends again to agree. */
export function afterRefusal(t: Messages, locale: Locale, rees: readonly PrivateReeOption[], reply: AskRefusal): { rees: PrivateReeOption[]; problem: { text: string; tone: 'err' | 'warn'; topUp: boolean } } {
  const repriced = reply.error === 'price_changed';
  return {
    rees: repriced && reply.prices ? withPrices(rees, reply.prices) : [...rees],
    problem: { text: askRefusalText(t, locale, reply), tone: repriced ? 'warn' : 'err', topUp: reply.error === 'insufficient_credits' },
  };
}

/* ---- The quote ---- */

/**
 * The post, or answer, a public post quotes. `gone` is known: it is not
 * there, or not public. `failed` is not knowing -- offline, too many
 * requests, the server's trouble -- and is worth another try.
 */
export type QuoteState = { state: 'loading' } | { state: 'gone' } | { state: 'failed' } | { state: 'shown'; quote: PostQuote; mention: Mention | null };

/** From the post's own address: its status (null when there was no answer at all) and what it said. Quoting an answer names its Ree. */
export function quoteFrom(status: number | null, view: PostView | null, answerId: string | null): QuoteState {
  if (status === 404) return { state: 'gone' };
  if (status !== 200 || !view) return { state: 'failed' };
  const answer = answerId ? view.answers.find((entry) => entry.id === answerId && entry.state === 'answered') : null;
  if (view.visibility !== 'public' || view.status !== 'published' || view.deleted || (answerId && !answer)) return { state: 'gone' };
  return {
    state: 'shown',
    quote: {
      kind: answer ? 'answer' : 'post',
      available: true,
      postId: view.id,
      question: view.question,
      author: view.author,
      createdAt: view.createdAt,
      answer: answer ? { id: answer.id, reeId: answer.reeId, reeName: answer.reeName, reeSlug: answer.reeSlug, reeAvatar: answer.reeAvatar, reeColor: answer.reeColor, text: answer.text.replace(/ ?\[\d{1,2}\]/g, '').slice(0, 160) } : null,
    },
    mention: answer ? { id: answer.reeId, name: answer.reeName } : null,
  };
}

/* ---- When ---- */

/**
 * Whether to ask for something about the text now: suggested Rees, or
 * 首页's preview. Not for text already asked about, and not while an input
 * method is still composing a word -- once it has finished, the text is
 * asked about once.
 */
export function shouldLookUp({ text, done, composing, min = 1 }: { text: string; /** Text already asked about. */ done: (text: string) => boolean; composing: boolean; min?: number }): boolean {
  return !composing && Array.from(text).length >= min && !done(text);
}

/**
 * Whether the form can be sent. The server checks everything again, the
 * quote included: one that could not be loaded (`failed`) does not stop
 * the post, one that is known to be gone does.
 */
export function canSend({ form, imagesReady, quote, finding, low, busy }: {
  form: Pick<AskForm, 'visibility' | 'question'>;
  imagesReady: boolean;
  quote: QuoteState | null;
  /** The Rees for this question are still being suggested. */
  finding: boolean;
  /** The balance does not cover one answer. */
  low: boolean;
  busy: boolean;
}): boolean {
  const quoteStops = form.visibility === 'public' && (quote?.state === 'loading' || quote?.state === 'gone');
  return Boolean(form.question.trim()) && imagesReady && !quoteStops && !finding && !low && !busy;
}
