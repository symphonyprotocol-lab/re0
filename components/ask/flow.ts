import type { Messages } from '@/i18n';
import type { Locale } from '@/i18n/locale';
import { explorePath } from '@/lib/domain/explore';
import type { HomeMatches } from '@/lib/domain/home';
import { POST_QUESTION_MAX, PRIVATE_POST_SUGGESTIONS, quotedAnswerIn, type PostQuote, type PostView, type PrivateReeOption } from '@/lib/domain/post';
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

/* ---- 首页's 发送, and Explore's: they ask ---- */

/** What the preview found for the text in the box: how many Rees can answer and the first ones' ids; `unknown` until it has looked for this text, `failed` when it could not. */
export type Matched = { total: number; ids: readonly string[] } | 'unknown' | 'failed';

/**
 * What a press of 发送 does. `look`: find the Rees for this text first,
 * then plan again. `stop`: nothing is sent, and the box says why (the
 * question is longer than a post may be, said before any request).
 */
export type SendPlan = { to: 'search' | 'window' | 'login'; href: string } | { to: 'look' } | { to: 'ask'; form: AskForm } | { to: 'stop'; refusal: AskRefusal };

/** Longer than a post's question: the server would refuse it, so it is not sent (the post window's own limit, `askTextProblem`). */
const tooLong = (question: string): SendPlan | null => (question.trim().length > POST_QUESTION_MAX ? { to: 'stop', refusal: { error: 'too_long' } } : null);

/** One 发送 as the post window would send it with nothing else filled in: "公开问" (`/explore`'s 公开提问), or "一起问" the Rees shown (`rees`). */
export function quickAskForm(visibility: AskVisibility, question: string, rees: readonly PrivateReeOption[] = []): AskForm {
  return { visibility, question: question.trim(), detail: '', anonymous: false, mention: null, quote: null, rees: visibility === 'private' ? rees : [], images: [] };
}

/** The search for a draft: the only address on 首页 that carries what was typed. A private draft has none (null). */
export function homeSearchHref({ text, visibility }: AskDraft): string | null {
  const q = text.trim();
  return q && visibility === 'public' ? explorePath({ q, category: null, sort: 'active' }) : null;
}

/**
 * What Enter, 发送 and any other submit of 首页's box do; null when there
 * is nothing in it. Signed in, it asks at once, the way the box is set:
 *
 * - public (the default, 公开问 the first choice under the box): the post
 *   the best-matched Rees answer, as 公开问 would send it -- once the
 *   preview has found at least one Ree for this text (`look` first when it
 *   has not looked yet). None found: the search, whose empty state says
 *   what can be done, and nothing is charged. The preview failed: the
 *   search too, where 发送 asks again.
 * - private: the Rees the box shows with their prices (`rees`, the first
 *   matches as Explore's 一起问 takes them), at those prices. Until they are
 *   shown, or when none can be asked, the private window opens and nothing
 *   is sent: a price is only ever paid once it was on screen.
 *
 * A question longer than a post's is not sent (`stop`, the post window's
 * limit message) before any request is made. A visitor's public draft is
 * searched for, a private one signs in first; the draft waits in this
 * tab, so neither address has it.
 *
 * Nothing about the send is in any address: the post opens at its own,
 * so going back, reloading or sharing it never sends again.
 */
export function homeSend({ draft, owner, pathname, params, matched = 'unknown', rees = null }: {
  draft: AskDraft;
  owner: AskOwner;
  pathname: string;
  params: string;
  matched?: Matched;
  /** A private draft's Rees at the prices the box shows; null while they are not shown. */
  rees?: readonly PrivateReeOption[] | null;
}): SendPlan | null {
  if (!draft.text.trim()) return null;
  const search = homeSearchHref(draft);
  if (owner === null) return search ? { to: 'search', href: search } : { to: 'login', href: HOME_LOGIN };
  if (search) return planPublic(draft.text, search, matched);
  if (typeof matched !== 'string' && matched.total > 0 && rees?.length) return tooLong(draft.text) ?? { to: 'ask', form: quickAskForm('private', draft.text, rees) };
  return { to: 'window', href: composeHref(pathname, params, { compose: 'private' }) };
}

function planPublic(question: string, search: string, matched: Matched): SendPlan {
  if (matched === 'unknown') return tooLong(question) ?? { to: 'look' };
  if (matched === 'failed' || matched.total === 0) return { to: 'search', href: search };
  return tooLong(question) ?? { to: 'ask', form: quickAskForm('public', question) };
}

/**
 * Explore's 发送 on the Rees tab: signed in, it asks in public, like 首页's
 * default. The search on screen already says whether any Ree can answer;
 * other text is looked up first. With none, or when that cannot be known,
 * it searches -- the empty state, nothing charged -- and so does a
 * visitor's.
 */
export function exploreSend({ q, signedIn, shown, matched = 'unknown' }: {
  q: string;
  signedIn: boolean;
  /** The search on screen: its question and how many Rees it found. Null when browsing, or when the search could not run. */
  shown: { q: string; found: number } | null;
  matched?: Matched;
}): SendPlan | null {
  const question = q.trim();
  if (!question) return null;
  const search = explorePath({ q: question, category: null, sort: 'active' });
  if (!signedIn) return { to: 'search', href: search };
  if (shown && shown.q.trim() === question) return planPublic(question, search, { total: shown.found, ids: [] });
  return planPublic(question, search, matched);
}

/** Signing in from 首页, and back to it. */
export const HOME_LOGIN = '/login?returnTo=%2F';

/** The preview's answer for one text, as 首页 keeps it. */
export type Preview = { state: 'found'; matches: HomeMatches } | { state: 'paused' | 'limited' | 'failed' };

/** 首页's preview of the Rees that can answer (`/api/home/matches`). */
export async function lookUpMatches(question: string, { fetch, signal }: { fetch: Fetch; signal?: AbortSignal }): Promise<Preview> {
  try {
    const { url, init } = previewRequest(question);
    const response = await fetch(url, { ...init, signal });
    const reply = (await response.json()) as HomeMatches & { error?: string };
    if (response.ok) return { state: 'found', matches: reply };
    return { state: reply.error === 'preview_limited' ? 'paused' : response.status === 429 ? 'limited' : 'failed' };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { state: 'failed' };
  }
}

/** What a preview says for 发送. */
export function matchedFrom(preview: Preview | null): Matched {
  if (!preview) return 'unknown';
  return preview.state === 'found' ? { total: preview.matches.total, ids: preview.matches.items.map((ree) => ree.id) } : 'failed';
}

/** The private Rees 一起问 would ask for these matches, at the viewer's prices (`/api/posts/private/rees?ids=`). */
export function privateReesRequest(ids: readonly string[]): string {
  return `/api/posts/private/rees?${new URLSearchParams({ ids: ids.slice(0, PRIVATE_POST_SUGGESTIONS).join(',') })}`;
}

/* ---- Asking at once, once ---- */

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type QuickReply = { ok: true; id: string } | { ok: false; refusal: AskRefusal | null };

/**
 * Sends 发送's ask, one at a time. A press while one is on its way gets
 * that one's answer, not a second post; so does every press after a
 * success, since the page is leaving for the post. A send whose answer was
 * lost (offline, a timeout) goes again with the same token, so the server
 * opens the post it made instead of charging twice (`tokenFor`); different
 * words get a new one. Each box has its own, made with it.
 */
export function quickAsker({ fetch, mint }: { fetch: Fetch; mint: () => string }): (form: AskForm) => Promise<QuickReply> {
  let tokens: AskTokens = {};
  let current: Promise<QuickReply> | null = null;
  async function send(form: AskForm, token: string): Promise<QuickReply> {
    const { url, init } = sendRequest(form, token);
    try {
      const response = await fetch(url, init);
      const reply = (await response.json().catch(() => ({}))) as AskRefusal & { id?: string };
      if (response.ok && reply.id) {
        tokens = tokenSpent(tokens, form.visibility);
        return { ok: true, id: reply.id };
      }
      return { ok: false, refusal: reply };
    } catch {
      return { ok: false, refusal: null };
    }
  }
  return (form) => {
    if (current) return current;
    const taken = tokenFor(tokens, form, mint);
    tokens = taken.tokens;
    const sent = send(form, taken.token);
    current = sent;
    /* Registered before the caller's own: by the time it hears of a refusal, the next press can send. */
    void sent.then((reply) => {
      if (!reply.ok && current === sent) current = null;
    });
    return sent;
  };
}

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
  const answer = answerId ? quotedAnswerIn(view, answerId) : null;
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
