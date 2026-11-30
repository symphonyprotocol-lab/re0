import type { Messages } from '@/i18n';
import { fill, formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import { localizeHref } from '@/i18n/paths';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { POST_DETAIL_MAX, POST_QUESTION_MAX, PRIVATE_POST_MAX_REES, type PrivateReeOption } from '@/lib/domain/post';

/*
 * What asking means, apart from how it looks: the addresses, what is sent,
 * what a refusal says, and the draft kept in this tab. Shared by the new ask
 * box (ask-box.tsx) and the old forms (components/posts/composer.tsx).
 * Nothing here decides anything: every limit, price and permission is the
 * server's, and is checked again there.
 */

export type AskVisibility = 'public' | 'private';

/** A Ree the post names ("发帖问它"): it answers first. */
export interface Mention {
  id: string;
  name: string;
}

/* ---- Addresses ---- */

/**
 * Leaving the post window for another page. Closing a `<dialog>` fires its
 * `close` event a task later; that handler drops `?compose=` with a
 * `router.replace` of the current page, and a newer navigation discards an
 * older one -- so closing first and then pushing `/p/<id>` lands back where
 * the user was (review round 2, B1). Instead `leave` marks the exit and
 * navigates; the new address closes the window, and the `close` that
 * follows is swallowed once.
 */
export function composerExit() {
  let leaving = false;
  return {
    leave(navigate: () => void) {
      leaving = true;
      navigate();
    },
    /** The window closed: drop the parameter -- unless it closed because the page is leaving. */
    closed(dropParameter: () => void) {
      if (leaving) {
        leaving = false;
        return;
      }
      dropParameter();
    },
  };
}

/**
 * The current page's address with the post window opened on it: every
 * parameter the page has is kept (`/explore?q=…`), so closing the window
 * returns to exactly that page (review round 2, S7). Never the question:
 * that stays in this tab (`keepAskDraft`).
 */
export function composeHref(pathname: string, current: URLSearchParams | string, extra: Record<string, string> = {}): string {
  const next = new URLSearchParams(typeof current === 'string' ? current : current.toString());
  next.set('compose', extra.compose ?? 'public');
  for (const [key, value] of Object.entries(extra)) if (key !== 'compose') next.set(key, value);
  return `${pathname}?${next.toString()}`;
}

/**
 * Where a new post opens: its page in the language of the page it was
 * written on (`/en/p/<id>`). The plain `/p/<id>` would let the middleware
 * pick the language from the cookie or Accept-Language, so a post written
 * on an English page could open in Chinese.
 */
export function publishedPostHref(locale: Locale, id: string): string {
  return localizeHref(locale, `/p/${id}`);
}

/* ---- What is sent ---- */

/** What `POST /api/posts` is sent: no `mentionReeId` once the chip's × took the mention off. */
export function publicPostBody({ question, detail, anonymous, mention, quote, clientToken, images }: { question: string; detail: string; anonymous: boolean; mention: Mention | null; quote: { postId: string; answerId: string | null } | null; clientToken: string; images: string[] }) {
  return { question, detail, anonymous, mentionReeId: mention?.id ?? null, quotePostId: quote?.postId ?? null, quoteAnswerId: quote?.answerId ?? null, clientToken, images };
}

/**
 * What `POST /api/posts/private` is sent. `fees` is every price as it was
 * shown: the server refuses (`price_changed`) rather than charge another
 * one. With no Ree chosen it asks the AI alone (只问 AI). Nothing public --
 * anonymous, a mention, a quote -- goes with it.
 */
export function privatePostBody({ question, detail, rees, clientToken, images }: { question: string; detail: string; rees: readonly PrivateReeOption[]; clientToken: string; images: string[] }) {
  return { question, detail, reeIds: rees.map((ree) => ree.reeId), fees: Object.fromEntries(rees.map((ree) => [ree.reeId, ree.price])), aiOnly: rees.length === 0, clientToken, images };
}

/** One private question's price at most: every chosen Ree answering. */
export function privateMaxCost(rees: readonly PrivateReeOption[]): number {
  return rees.reduce((sum, entry) => sum + entry.price, 0);
}

/** The chosen Rees at the prices a refusal came back with; nothing was held, and the author has to send again to agree. */
export function withPrices(rees: readonly PrivateReeOption[], prices: readonly { reeId: string; price: number }[]): PrivateReeOption[] {
  const now = new Map(prices.map((entry) => [entry.reeId, entry.price]));
  return rees.map((entry) => {
    const price = now.get(entry.reeId);
    return price === undefined ? entry : { ...entry, price, paid: price > QUERY_BASE_FEE };
  });
}

/* ---- What the form says ---- */

/** What is wrong with the words before they are sent, or null: the same limits as the server's. */
export function askTextProblem(t: Messages, { question, detail }: { question: string; detail: string }): string | null {
  const c = t.posts.composer;
  if (!question.trim()) return c.empty;
  return question.trim().length > POST_QUESTION_MAX || detail.trim().length > POST_DETAIL_MAX ? tooLong(t) : null;
}

function tooLong(t: Messages): string {
  return fill(t.posts.composer.tooLong, { question: POST_QUESTION_MAX, detail: POST_DETAIL_MAX });
}

/** A refusal of either endpoint. */
export interface AskRefusal {
  error?: string;
  balance?: number;
  needed?: number;
  prices?: { reeId: string; price: number }[];
}

/** A refusal in words. */
export function askRefusalText(t: Messages, locale: Locale, body: AskRefusal): string {
  const c = t.posts.composer;
  switch (body.error) {
    case 'insufficient_credits':
      return fill(c.insufficient, { needed: formatNumber(body.needed ?? 0, locale), balance: formatNumber(body.balance ?? 0, locale) });
    case 'quote_unavailable':
      return t.posts.quote.unavailable;
    case 'daily_limit':
      return c.dailyLimit;
    case 'too_long':
      return tooLong(t);
    case 'empty':
      return c.empty;
    case 'no_rees':
      return c.noRees;
    case 'too_many_rees':
      return fill(c.tooManyRees, { max: PRIVATE_POST_MAX_REES });
    case 'ree_unavailable':
      return c.reeUnavailable;
    case 'price_changed':
      return c.priceChanged;
    case 'invalid_images':
    case 'too_many_images':
      return c.imageInvalid;
    case 'images_unsupported':
      return c.imageUnsupported;
    default:
      return c.failed;
  }
}

/** Enter with Cmd or Ctrl sends -- never the Enter that only picks a word from an input method. */
export function sendsWith(event: { key: string; metaKey: boolean; ctrlKey: boolean; nativeEvent: { isComposing?: boolean } }): boolean {
  return event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing;
}

/* ---- The draft ---- */

/**
 * What someone has typed but not sent, and who it is for. It waits in this
 * tab's session storage, across signing in and from 首页's box to the post
 * window, and never in an address: addresses end up in the browser's
 * history, in server logs and in links people share. It is put back, never
 * sent: sending always takes a press.
 */
export interface AskDraft {
  text: string;
  visibility: AskVisibility;
}

const DRAFT_PREFIX = 're0.ask';
/** 首页's box and the post window opened from it. */
export const HOME_DRAFT = `${DRAFT_PREFIX}:home`;

/** A Ree's box, by its slug: its share page and its Ree page share it. */
export function askDraftKey(slug: string): string {
  return `${DRAFT_PREFIX}.${slug}`;
}

export function readAskDraft(key: string): AskDraft | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<AskDraft>;
    return { text: typeof value.text === 'string' ? value.text.slice(0, POST_QUESTION_MAX + 50) : '', visibility: value.visibility === 'private' ? 'private' : 'public' };
  } catch {
    return null;
  }
}

/** Keeps the draft, or drops it: null, or nothing in it worth keeping. */
export function keepAskDraft(key: string, draft: AskDraft | null): void {
  try {
    if (draft && (draft.text.trim() || draft.visibility === 'private')) window.sessionStorage.setItem(key, JSON.stringify(draft));
    else window.sessionStorage.removeItem(key);
  } catch {
    /* Storage blocked (a private window): the draft just is not kept. */
  }
}

/** Signing out: nothing typed is left in the tab for whoever signs in next. */
export function forgetAskDrafts(): void {
  try {
    for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(DRAFT_PREFIX)) window.sessionStorage.removeItem(key);
  } catch {
    /* As above: there was nothing to keep it in. */
  }
}
