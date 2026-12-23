import { mayBeCrawled } from '@/lib/environment';
import { appBaseUrl } from '@/lib/http/cookies';
import { indexNowKey, indexNowKeyPath } from '@/lib/http/indexnow-key';
import { CRAWL_DISALLOWED, QUERY_VARIANTS_DISALLOWED } from '@/lib/http/private-paths';
import { errorSummary } from '@/lib/infra/error-summary';

/*
 * IndexNow (https://www.indexnow.org/documentation): telling the search
 * engines that take it -- Bing and the others; one submission is shared
 * among them -- that a public page appeared, changed or went away, so they
 * need not wait for a crawl to find out.
 *
 * What changed is noted where it changes (`queueIndexNow`, from the posts'
 * and the Rees' services) and nothing else happens there: no query, no
 * request. A few seconds later, long after the response that caused it,
 * everything noted since is worked out and sent as one request. Which
 * addresses a change means is decided then, from what the database says
 * at that moment, by the rules the sitemap follows.
 *
 * It never gets in the way: without a key (lib/http/indexnow-key.ts), or
 * on a server crawlers are kept out of (lib/environment.ts), noting is a
 * no-op; a submission has a time limit, is tried once, and a failure of
 * any kind is one log line. What was noted but not yet sent when the
 * process stops is lost -- the sitemap still lists every page, so a lost
 * note costs a slower discovery, nothing more.
 */

/** Any participating endpoint shares a submission with the rest; this is the protocol's own. */
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
/** The protocol's limit for one request. */
export const INDEXNOW_MAX_URLS = 10_000;
/** How long changes are gathered before they are sent together. */
export const INDEXNOW_BATCH_MS = 5_000;
export const INDEXNOW_TIMEOUT_MS = 5_000;

export type IndexNowBody = { host: string; key: string; keyLocation: string; urlList: string[] };
/** Sends one submission and answers the HTTP status. */
export type IndexNowTransport = (body: IndexNowBody) => Promise<number>;

const send: IndexNowTransport = async (body) => {
  const response = await fetch(INDEXNOW_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(INDEXNOW_TIMEOUT_MS),
  });
  return response.status;
};

let transport: IndexNowTransport = send;
/** For tests: a transport that records instead of sending; null puts the real one back. */
export function setIndexNowTransport(fake: IndexNowTransport | null): void {
  transport = fake ?? send;
}

/** Whether anything is submitted at all: a key is set and crawlers may visit this server. */
export function indexNowEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return indexNowKey(env) !== null && mayBeCrawled(env);
}

/** A robots.txt rule (a path prefix, `*` for anything) as a test of a path with its query. */
function disallows(rule: string): RegExp {
  return new RegExp(`^${rule.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}`);
}
const DISALLOWED = [...CRAWL_DISALLOWED, ...QUERY_VARIANTS_DISALLOWED].map(disallows);

/**
 * Whether an address may be submitted: on this site, with no fragment,
 * and not something robots.txt keeps crawlers out of (app/robots.ts).
 * And with no query: a post's or a Ree's canonical page is a bare path,
 * so a `?from=` address or any other variant of one never passes. Only
 * the backfill lets a query through (`query`), for the few canonical
 * addresses the sitemap itself lists with one (`/explore?posts=latest`);
 * robots.txt's rules still decide.
 */
export function submittable(url: string, base = appBaseUrl(), { query = false }: { query?: boolean } = {}): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.origin !== new URL(base).origin || parsed.hash || parsed.username || parsed.password) return false;
  if (parsed.search && !query) return false;
  return !DISALLOWED.some((rule) => rule.test(parsed.pathname + parsed.search));
}

/**
 * One request for these addresses (at most `INDEXNOW_MAX_URLS`), answering
 * the endpoint's status; throws when there is no answer in time. For a
 * caller that decides for itself what a status means: the backfill
 * (lib/services/indexnow-backfill.ts). Without a valid key it throws
 * rather than send a request that names none.
 */
export async function submitIndexNow(urlList: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  const key = indexNowKey(env);
  if (!key) throw new Error('no IndexNow key');
  const base = appBaseUrl();
  return transport({ host: new URL(base).host, key, keyLocation: `${base}${indexNowKeyPath(key)}`, urlList });
}

/* What was noted since the last submission: one entry for each thing that changed, however often. */
const pending = new Map<string, () => Promise<string[]>>();
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * Notes that something public changed. `what` names it (`post:<id>`), so
 * several changes to one thing before the next submission are one;
 * `urls` works out, when the submission is made, the canonical addresses
 * the change means -- none, if by then there is nothing to tell. Costs
 * the caller nothing: no query, no request, never throws.
 */
export function queueIndexNow(what: string, urls: () => Promise<string[]>): void {
  if (!indexNowEnabled()) return;
  pending.set(what, urls);
  if (timer) return;
  timer = setTimeout(() => void flushIndexNow(), INDEXNOW_BATCH_MS);
  /* Never the reason a process stays up. */
  timer.unref?.();
}

/**
 * Sends what was noted: the addresses worked out, checked (`submittable`),
 * each once, at most `INDEXNOW_MAX_URLS` to a request. Answers how many
 * were accepted (200, or 202 while the engine has yet to read the key
 * file). Anything else -- a refusal, a limit, no answer in time, a note
 * that could not be worked out -- is logged and dropped, not retried: the
 * protocol asks not to be sent the same address again within minutes.
 * Never throws. Called by the timer; tests call it themselves.
 */
export async function flushIndexNow(): Promise<number> {
  if (timer) clearTimeout(timer);
  timer = null;
  const notes = [...pending.entries()];
  pending.clear();
  const key = indexNowKey();
  if (!key || !mayBeCrawled() || notes.length === 0) return 0;
  const base = appBaseUrl();
  const found = new Set<string>();
  for (const [what, urls] of notes) {
    try {
      for (const url of await urls()) {
        if (submittable(url, base)) found.add(url);
        else console.warn(`indexnow: ${what} gave an address that is not submitted`);
      }
    } catch (error) {
      console.warn(`indexnow: ${what} not worked out: ${errorSummary(error)}`);
    }
  }
  const all = [...found];
  let accepted = 0;
  for (let start = 0; start < all.length; start += INDEXNOW_MAX_URLS) {
    const urlList = all.slice(start, start + INDEXNOW_MAX_URLS);
    try {
      const status = await submitIndexNow(urlList);
      if (status === 200 || status === 202) accepted += urlList.length;
      else console.warn(`indexnow: ${urlList.length} addresses refused with ${status}`);
    } catch (error) {
      console.warn(`indexnow: ${urlList.length} addresses not sent: ${errorSummary(error)}`);
    }
  }
  return accepted;
}
