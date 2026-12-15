import type { Messages } from '@/i18n';
import { fill, formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import { localizeHref } from '@/i18n/paths';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { POST_DETAIL_MAX, POST_QUESTION_MAX, PRIVATE_POST_MAX_REES, type PrivateReeOption } from '@/lib/domain/post';

/*
 * What asking means, apart from how it looks: the addresses, what is sent,
 * and what a refusal says. Shared by the new ask box (ask-box.tsx, with
 * flow.ts) and the old forms (components/posts/composer.tsx). What is typed
 * and not sent is drafts.ts.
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
 * follows is swallowed once. A send can also succeed after its window was
 * closed by hand: then no `close` follows, so opening the window again
 * (`opened`) starts afresh.
 */
export function composerExit() {
  let leaving = false;
  return {
    /** The window is opening. */
    opened() {
      leaving = false;
    },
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
 * that stays in this tab (drafts.ts).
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

/**
 * Whether the new post's page, sent from the post window, takes the place
 * of the page it was sent from in this tab's history: only of the window's
 * own address (`?compose=public` or `private`). Pushed after it, Back (the
 * browser's, or the post page's ←) would open the window again, emptied;
 * in its place, Back is the page the window was opened on. A send that
 * finished after the window was closed is left from that page itself,
 * which stays; so is one from a page's own box (no `leave`).
 */
export function replacesSendingPage(search: string): boolean {
  const compose = new URLSearchParams(search).get('compose');
  return compose === 'public' || compose === 'private';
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
export function askTextProblem(t: Messages, locale: Locale, { question, detail }: { question: string; detail: string }): string | null {
  const c = t.posts.composer;
  if (!question.trim()) return c.empty;
  return question.trim().length > POST_QUESTION_MAX || detail.trim().length > POST_DETAIL_MAX ? tooLong(t, locale) : null;
}

function tooLong(t: Messages, locale: Locale): string {
  return fill(t.posts.composer.tooLong, { question: formatNumber(POST_QUESTION_MAX, locale), detail: formatNumber(POST_DETAIL_MAX, locale) });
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
      return tooLong(t, locale);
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
