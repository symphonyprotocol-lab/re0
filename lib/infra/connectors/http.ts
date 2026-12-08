/**
 * The only way knowledge processing reaches the network (from the old
 * `http.ts`). Every URL here was typed by an owner or found in a page that
 * URL served, so scheme, host, every redirect hop, response size and
 * credentials are checked here rather than in each connector.
 *
 * SSRF defence has two halves. Before each hop, `assertFetchable` refuses
 * other schemes, non-default ports, credentials, and private names or
 * literals. At connect time, `publicOnlyDispatcher` resolves the name,
 * refuses it if any answer is private (loopback, RFC 1918, CGNAT,
 * link-local / metadata, v4-mapped v6, ...), and dials only the address it
 * checked, so DNS rebinding cannot swap it between check and connect.
 * A caller's own check runs before each hop too (`beforeRequest`: web.ts
 * asks robots.txt there), so a hop it refuses is never requested.
 *
 * A bot check answered in place of the resource (`botChallenge`) is a
 * failure, `bot_challenge`: re0 does not solve it, and the page it served
 * is never handed on as content.
 */
import { meterTransfer } from '@/lib/infra/ai/provider-meter';
import { isPublicHost } from '@/lib/domain/sources';
import { isIP } from 'node:net';
import { isPrivateAddressFailure, isPublicAddress, publicOnlyDispatcher } from './address';
import { ProcessingFailure } from './failure';

const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 4;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
/** How much of a refusal's body is read, for a throttle's wording or a bot check's page. */
const PEEK_BYTES = 64 * 1024;

/** Browser-shaped and honest about who is asking, so an operator who wants us gone can say so: the link is 来源策略, which says how. */
const USER_AGENT = 'Mozilla/5.0 (compatible; re0-knowledge/1.0; +https://re0.io/legal/source)';

/** Headers that authenticate us and must not survive a change of origin. */
const CREDENTIAL_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization']);

export interface FetchOptions {
  accept?: string;
  headers?: Record<string, string>;
  maxBytes?: number;
  /** Past `maxBytes`, keep the first `maxBytes` and mark the result `truncated` rather than fail. */
  truncate?: boolean;
  /** Per hop; each hop also stops at `deadline`. */
  timeoutMs?: number;
  /** A time (ms since the epoch) the whole fetch, every hop, must finish by. */
  deadline?: number;
  /** Redirects followed before the fetch fails with `TooManyRedirects`. */
  maxRedirects?: number;
  /** Runs before each hop's request, the first included; throwing stops the fetch before that request. */
  beforeRequest?: (url: URL) => Promise<void> | void;
}

export interface FetchedResource {
  /** Where the body actually came from, after redirects. */
  url: string;
  status: number;
  headers: Headers;
  contentType: string;
  body: string;
  /** Only with `truncate`: the body is the first `maxBytes` of a longer one. */
  truncated?: boolean;
}

/** The redirect limit was reached: `source_unreachable`, told apart for robots.txt (robots.ts). */
export class TooManyRedirects extends ProcessingFailure {
  constructor(host: string) {
    super('source_unreachable', `${host}: too many redirects`);
  }
}

export function assertFetchable(url: URL): void {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ProcessingFailure('source_forbidden', 'only http(s) sources are fetched');
  }
  /* `URL` drops a scheme's default port, so anything left is a non-standard one. */
  if (url.port && url.port !== '80' && url.port !== '443') throw new ProcessingFailure('source_forbidden', 'only the standard http(s) ports are fetched');
  if (url.username || url.password) throw new ProcessingFailure('source_forbidden', 'credentials in a source URL');
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (!isPublicHost(url.hostname) || (isIP(literal) && !isPublicAddress(literal))) {
    throw new ProcessingFailure('source_forbidden', 'a local or private address is not a source');
  }
}

interface PageParts {
  /** The code `<script>` elements, tags and contents, where challenge tokens live. */
  code: string;
  /** How much text a reader would see: no scripts, styles or tags, spaces folded. */
  readable: number;
}

const SKIPPED = ['script', 'style', 'noscript'];

/**
 * A page's code scripts and how much readable text it has, in one pass
 * that never rescans (a page is anything a site sends). Scripts that carry
 * data rather than code (JSON, JSON-LD, Next.js's `__NEXT_DATA__` and its
 * RSC `self.__next_f.push` payloads) are left out of `code`: they may quote
 * anything the page is about.
 */
function pageParts(html: string): PageParts {
  const lower = html.toLowerCase();
  const code: string[] = [];
  let readable = 0;
  let space = true;
  let inTag = false;
  const text = (from: number, to: number): void => {
    for (let index = from; index < to; index += 1) {
      const char = html[index]!;
      if (inTag) {
        if (char === '>') inTag = false;
        continue;
      }
      if (char === '<') {
        inTag = true;
        continue;
      }
      const blank = /\s/.test(char);
      if (blank && space) continue;
      readable += 1;
      space = blank;
    }
  };
  let at = 0;
  for (;;) {
    const open = lower.indexOf('<', at);
    if (open < 0) break;
    const name = SKIPPED.find((tag) => lower.startsWith(tag, open + 1) && /[\s>/]/.test(lower[open + 1 + tag.length] ?? ''));
    if (!name) {
      text(at, open + 1);
      at = open + 1;
      continue;
    }
    text(at, open);
    inTag = false;
    const gt = lower.indexOf('>', open);
    if (gt < 0) {
      at = html.length;
      break;
    }
    const close = lower.indexOf(`</${name}`, gt + 1);
    const contentEnd = close < 0 ? html.length : close;
    if (name === 'script') {
      const attributes = html.slice(open, gt);
      const content = html.slice(gt + 1, contentEnd);
      if (!/\btype\s*=\s*["']?application\/(ld\+)?json/i.test(attributes) && !content.includes('self.__next_f.push')) code.push(html.slice(open, contentEnd));
    }
    if (close < 0) {
      at = html.length;
      break;
    }
    const end = lower.indexOf('>', close);
    at = end < 0 ? html.length : end + 1;
  }
  text(at, html.length);
  if (space && readable > 0) readable -= 1;
  return { code: code.join('\n'), readable };
}

/** A page with this much readable text is a page, whatever its scripts say. */
const CHALLENGE_TEXT_MAX = 1024;

/**
 * Why a response is a bot check rather than the resource, or null.
 *
 * Headers: AWS WAF's `x-amzn-waf-action` (its challenge is a 202, its
 * CAPTCHA a 405), Cloudflare's `cf-mitigated` and Vercel's
 * `x-vercel-mitigated`.
 *
 * When a proxy dropped those, the page itself, if it has little readable
 * text (under `CHALLENGE_TEXT_MAX`, as challenge pages do), its tokens
 * looked for only inside code `<script>` elements (`pageParts`) so a page
 * that merely mentions one (in a `<pre>` or its JSON data, say) is still a
 * page:
 * - Cloudflare's `_cf_chl_opt`, or its 「Just a moment...」 title together
 *   with a `/cdn-cgi/challenge-platform/` script; neither alone, since
 *   ordinary Cloudflare pages carry that script and any page may have that
 *   title;
 * - AWS WAF's `gokuProps`;
 * - DataDome's `captcha-delivery.com`.
 *
 * Imperva's `_Incapsula_Resource` and PerimeterX's `_pxAppId` /
 * `px-captcha` also ride on ordinary pages, so they count only on a refusal
 * (`status` 403 or 503), where they tell a bot check from a plain one.
 */
export function botChallenge(headers: Headers, body = '', status = 200): string | null {
  for (const name of ['x-amzn-waf-action', 'cf-mitigated', 'x-vercel-mitigated']) {
    const value = headers.get(name);
    if (value) return `${name}: ${value}`;
  }
  if (!body) return null;
  const head = body.slice(0, PEEK_BYTES);
  const { code, readable } = pageParts(head);
  if (readable >= CHALLENGE_TEXT_MAX) return null;
  if (/\b_cf_chl_opt\b/.test(code)) return 'a Cloudflare challenge page';
  if (/<title>\s*Just a moment(\.\.\.|…)\s*<\/title>/i.test(head) && /\/cdn-cgi\/challenge-platform\//.test(code)) return 'a Cloudflare challenge page';
  if (/\bgokuProps\b/.test(code)) return 'an AWS WAF challenge page';
  if (/captcha-delivery\.com/.test(code)) return 'a DataDome challenge page';
  if (status === 403 || status === 503) {
    if (/_Incapsula_Resource/.test(head)) return 'an Imperva challenge page';
    if (/\b_pxAppId\b/.test(code) || /\bid=["']px-captcha["']/.test(head)) return 'a PerimeterX challenge page';
  }
  return null;
}

/** `retry-after` (seconds or an HTTP date), else GitHub's `x-ratelimit-reset` once the quota is spent. */
export function retryAfterMs(headers: Headers, now = Date.now()): number | undefined {
  const retryAfter = headers.get('retry-after')?.trim();
  if (retryAfter) {
    if (/^\d+$/.test(retryAfter)) return Number(retryAfter) * 1000;
    const at = Date.parse(retryAfter);
    if (!Number.isNaN(at)) return Math.max(0, at - now);
  }
  const reset = headers.get('x-ratelimit-reset');
  if (headers.get('x-ratelimit-remaining') === '0' && reset && /^\d+$/.test(reset)) return Math.max(0, Number(reset) * 1000 - now);
  return undefined;
}

/** The start of a body, for telling a refusal from a throttle or a bot check; the rest is dropped. */
async function peekText(response: Response, limit = PEEK_BYTES): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        parts.push(value);
        total += value.length;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const decoder = new TextDecoder('utf-8', { fatal: false });
  return parts.map((part) => decoder.decode(part, { stream: true })).join('').slice(0, limit);
}

/**
 * GitHub throttles with 429, or with 403 for both its primary limit
 * (`x-ratelimit-remaining: 0`) and its secondary one (a `retry-after`, or
 * only "secondary rate limit" in the body). Busy, not a refusal.
 */
function throttled(response: Response, peeked: string): boolean {
  if (response.status === 429) return true;
  if (response.status !== 403) return false;
  if (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')) return true;
  return /rate limit/i.test(peeked);
}

function credentialSafe(headers: Record<string, string> | undefined, url: URL, origin: string): Record<string, string> {
  if (!headers) return {};
  if (url.origin === origin) return headers;
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !CREDENTIAL_HEADERS.has(name.toLowerCase())));
}

/** The body up to `limit` bytes: past it, the first `limit` when `truncate`, else `source_too_large`. */
async function readCapped(response: Response, limit: number, host: string, truncate: boolean): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), truncated: false };
  const parts: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (total + value.length > limit) {
      await reader.cancel();
      if (!truncate) throw new ProcessingFailure('source_too_large', `${host} served more than ${limit} bytes`);
      parts.push(value.subarray(0, limit - total));
      total = limit;
      truncated = true;
      break;
    }
    total += value.length;
    parts.push(value);
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return { bytes: joined, truncated };
}

/**
 * Fetches one resource, following redirects by hand so each hop is checked:
 * a source that redirects to a private address has just defeated the check
 * on the URL the owner typed.
 */
export async function fetchBytes(target: string, options: FetchOptions = {}): Promise<FetchedResource & { bytes: Uint8Array }> {
  const origin = new URL(target).origin;
  let url = new URL(target);
  const limit = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    assertFetchable(url);
    await options.beforeRequest?.(url);
    const left = options.deadline === undefined ? Infinity : options.deadline - Date.now();
    if (left <= 0) throw new ProcessingFailure('source_unreachable', `${url.host}: out of time`);
    let response: Response;
    try {
      response = await fetch(url, {
        headers: {
          accept: options.accept ?? 'text/html, text/markdown;q=0.9, text/plain;q=0.8, */*;q=0.5',
          'user-agent': USER_AGENT,
          ...credentialSafe(options.headers, url, origin),
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.min(options.timeoutMs ?? TIMEOUT_MS, left)),
        cache: 'no-store',
        // Node's fetch is undici; the dispatcher option is not in the DOM RequestInit type.
        ...({ dispatcher: publicOnlyDispatcher() } as RequestInit),
      });
    } catch (error) {
      if (isPrivateAddressFailure(error)) throw new ProcessingFailure('source_forbidden', `${url.host} resolves to a local or private address`);
      throw new ProcessingFailure('source_unreachable', `${url.host} did not answer`);
    }
    const flagged = botChallenge(response.headers);
    if (flagged) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProcessingFailure('bot_challenge', `${url.host} answered with a bot check (${flagged})`, response.status);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new ProcessingFailure('source_unreachable', 'redirect without a location');
      url = new URL(location, url);
      continue;
    }
    /* A refusal's start tells a bot check or a throttle from a plain refusal. */
    const peeked = response.status === 403 || response.status === 503 ? await peekText(response) : '';
    const challenge = peeked ? botChallenge(new Headers(), peeked, response.status) : null;
    if (challenge) throw new ProcessingFailure('bot_challenge', `${url.host} answered with a bot check (${challenge})`, response.status);
    if (throttled(response, peeked)) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProcessingFailure('rate_limited', `${url.host} is rate limiting (${response.status})`, response.status, retryAfterMs(response.headers));
    }
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProcessingFailure('source_forbidden', `${url.host} refused the request (${response.status})`, response.status);
    }
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel();
      throw new ProcessingFailure('source_missing', `${url.host} has nothing at ${url.pathname}`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProcessingFailure('source_unreachable', `${url.host} answered ${response.status}`, response.status);
    }
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (declared > limit && !options.truncate) {
      await response.body?.cancel();
      throw new ProcessingFailure('source_too_large', `${url.host} declared ${declared} bytes`);
    }
    let read: { bytes: Uint8Array; truncated: boolean };
    try {
      read = await readCapped(response, limit, url.host, options.truncate ?? false);
    } catch (error) {
      // A body cut off at the limit was still transferred up to it.
      if (error instanceof ProcessingFailure && error.code === 'source_too_large') meterTransfer('fetch', limit);
      throw error;
    }
    const { bytes, truncated } = read;
    meterTransfer('fetch', bytes.length);
    const contentType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    const body = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const page = contentType === '' || contentType.includes('html') ? botChallenge(new Headers(), body, response.status) : null;
    if (page) throw new ProcessingFailure('bot_challenge', `${url.host} answered with a bot check (${page})`, response.status);
    return {
      url: url.toString(),
      status: response.status,
      headers: response.headers,
      contentType,
      body,
      ...(options.truncate ? { truncated } : {}),
      bytes,
    };
  }
  throw new TooManyRedirects(url.host);
}

export async function fetchDocument(target: string, options: FetchOptions = {}): Promise<FetchedResource> {
  const { bytes: _bytes, ...resource } = await fetchBytes(target, options);
  return resource;
}

/** JSON from an API, with the same guards. */
export async function fetchJson<T>(target: string, options: FetchOptions = {}): Promise<T> {
  const resource = await fetchDocument(target, { ...options, accept: 'application/json' });
  try {
    return JSON.parse(resource.body) as T;
  } catch {
    throw new ProcessingFailure('parse_failed', `${new URL(target).host} did not return JSON`);
  }
}
