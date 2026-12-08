/**
 * robots.txt (RFC 9309) for re0's page fetches: `fetchPage` and `crawlSite`
 * (web.ts) ask before every request, each redirect hop and sitemap
 * included, whether the robots.txt of that URL's origin lets
 * `re0-knowledge` have it.
 *
 * Which rules: the group naming `re0-knowledge` if there is one (even one
 * with no rules, which allows everything), else the `*` group. Inside it the
 * longest matching rule wins, and `Allow` wins a tie. `*` matches any run
 * of characters and a final `$` anchors the end (`matches`, segment by
 * segment), on paths and rules both percent-encoded the same way. A URL
 * over `MAX_URL_LENGTH` is not fetched at all.
 *
 * When robots.txt can't be read (RFC 9309 2.3.1):
 * - none there, refused, or a bot check in its place (a 4xx, `source_missing`,
 *   `source_forbidden`, `bot_challenge`): no rules, everything allowed;
 * - more than five redirects: unavailable, so everything allowed (2.3.1.2);
 * - a server error, no answer in time, or a throttle (429 and the like,
 *   `rate_limited`): nothing allowed for now; the page fails as
 *   `robots_unreachable` and the owner can reprocess it later (2.3.1.4);
 * - over 500 KiB: the first 500 KiB, cut at the last line break, is read
 *   (2.5).
 *
 * The same file's `Sitemap:` lines feed the crawl's sitemap walk.
 */
import { fetchDocument, TooManyRedirects } from './http';
import { ProcessingFailure } from './failure';

/** The product token re0's User-Agent carries (http.ts `USER_AGENT`). */
export const ROBOTS_AGENT = 're0-knowledge';

/** RFC 9309 2.5: a crawler must read at least the first 500 KiB. */
const ROBOTS_MAX_BYTES = 500 * 1024;
/** RFC 9309 2.3.1.2: at least five consecutive redirects are followed. */
const ROBOTS_MAX_REDIRECTS = 5;
const ROBOTS_TIMEOUT_MS = 10_000;

/**
 * Rules past these are not ordinary robots.txt. An `Allow` past them is
 * dropped; a `Disallow` is cut at the limit (before the wildcard over it),
 * which only widens what it disallows.
 */
const MAX_PATTERN_LENGTH = 2048;
const MAX_WILDCARDS = 64;
/**
 * The patterns kept whole per group, by total length, in file order. From
 * the first rule that does not fit, an `Allow` is dropped and a `Disallow`
 * keeps only its literal prefix, the part before its first `*`,
 * unanchored: that only widens what it disallows, and is a plain prefix
 * check.
 */
const MAX_GROUP_PATTERN_BYTES = 128 * 1024;
/** Links and redirects longer than this are not fetched (web.ts, `robotsCheck`). */
export const MAX_URL_LENGTH = 4096;

export interface Rule {
  allow: boolean;
  /** Percent-encoded as `normalize` does, `**` folded to `*`, no final `$`. */
  pattern: string;
  /** A final `$`: the path must end where the pattern does. */
  anchored: boolean;
  /** `pattern` split on `*`, for `matches`. */
  segments: string[];
  /** The rule as written was this long: the longest match wins. */
  length: number;
}

export interface Robots {
  /** The rules for re0: its own group's, else `*`'s; empty when it may fetch anything. */
  rules: Rule[];
  /** `Sitemap:` lines, as written. */
  sitemaps: string[];
  /** robots.txt could not be fetched for a reason that blocks the whole site for now. */
  unreachable: boolean;
}

export const OPEN: Robots = { rules: [], sitemaps: [], unreachable: false };

/** A product token as RFC 9309 2.2.1 compares them: lower case, no version. */
function token(value: string): string {
  return value.trim().toLowerCase().split('/')[0]!.trim();
}

/**
 * One spelling for a path or a rule (RFC 9309 2.2.2, RFC 3986 6.2.2): an
 * escaped unreserved character (`%7E` for `~`) decoded, other `%xx` with
 * upper-case hex, and every character outside printable ASCII
 * percent-encoded as UTF-8.
 */
export function normalize(path: string): string {
  return path
    .replace(/%[0-9a-f]{2}/gi, (escape) => {
      const char = String.fromCharCode(parseInt(escape.slice(1), 16));
      return /[A-Za-z0-9._~-]/.test(char) ? char : escape.toUpperCase();
    })
    .replace(/[^\x21-\x7e]/gu, (char) => {
      try {
        return encodeURIComponent(char);
      } catch {
        return char;
      }
    });
}

/** A rule as written, compiled once; null when it is dropped (see `MAX_PATTERN_LENGTH`). */
function compile(allow: boolean, written: string): Rule | null {
  let pattern = normalize(written).replace(/\*{2,}/g, '*');
  let anchored = pattern.endsWith('$');
  if (anchored) pattern = pattern.slice(0, -1);
  const wildcards = pattern.split('*').length - 1;
  if (pattern.length > MAX_PATTERN_LENGTH || wildcards > MAX_WILDCARDS) {
    if (allow) return null;
    const cut = wildcards > MAX_WILDCARDS ? pattern.split('*').slice(0, MAX_WILDCARDS + 1).join('*') : pattern;
    pattern = cut.slice(0, MAX_PATTERN_LENGTH);
    anchored = false;
  }
  return { allow, pattern, anchored, segments: pattern.split('*'), length: written.length };
}

/** A `Disallow` past the group budget: its literal prefix, unanchored (see `MAX_GROUP_PATTERN_BYTES`). */
function prefixOnly(rule: Rule): Rule {
  const pattern = rule.segments[0]!;
  return { ...rule, pattern, anchored: false, segments: [pattern] };
}

/** Turns robots.txt into the rules that apply to `agent`. */
export function parseRobots(body: string, agent: string = ROBOTS_AGENT): Pick<Robots, 'rules' | 'sitemaps'> {
  const name = token(agent);
  const own: Rule[] = [];
  const any: Rule[] = [];
  /* Pattern bytes kept so far in each, against `MAX_GROUP_PATTERN_BYTES`. */
  const kept = { own: 0, any: 0 };
  let ownSeen = false;
  const sitemaps: string[] = [];
  /* The agents of the group being read; a rule after agent lines closes the list. */
  let agents: string[] = [];
  let inRules = false;
  for (const raw of body.replace(/^﻿/, '').split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'sitemap') {
      if (value) sitemaps.push(value);
      continue;
    }
    if (key === 'user-agent') {
      if (inRules) {
        agents = [];
        inRules = false;
      }
      agents.push(token(value));
      if (token(value) === name) ownSeen = true;
      continue;
    }
    if (key !== 'allow' && key !== 'disallow') continue;
    inRules = true;
    /* An empty rule matches nothing: `Disallow:` alone allows everything. */
    if (!value) continue;
    const forOwn = agents.includes(name);
    const forAny = agents.includes('*');
    if (!forOwn && !forAny) continue;
    const rule = compile(key === 'allow', value);
    if (!rule) continue;
    const within = (used: number) => used + rule.pattern.length <= MAX_GROUP_PATTERN_BYTES;
    const keep = (rules: Rule[], used: number): number => {
      if (within(used)) {
        rules.push(rule);
        return used + rule.pattern.length;
      }
      if (!rule.allow) rules.push(prefixOnly(rule));
      /* Spent: every later rule of the group is past it too, however short. */
      return Infinity;
    };
    if (forOwn) kept.own = keep(own, kept.own);
    if (forAny) kept.any = keep(any, kept.any);
  }
  return { rules: ownSeen ? own : any, sitemaps };
}

/**
 * Whether `rule` matches the start of `path` (the whole of it when
 * anchored), segment by segment: the first segment at the start, each
 * middle one at its leftmost place after the one before (enough when `*`
 * is the only wildcard), and an anchored last one at the end, no earlier
 * than where the one before stopped.
 */
export function matches(rule: Pick<Rule, 'segments' | 'anchored'>, path: string): boolean {
  const { segments, anchored } = rule;
  const first = segments[0]!;
  if (!path.startsWith(first)) return false;
  let at = first.length;
  if (segments.length === 1) return !anchored || at === path.length;
  for (let index = 1; index < segments.length - 1; index += 1) {
    const segment = segments[index]!;
    const found = path.indexOf(segment, at);
    if (found < 0) return false;
    at = found + segment.length;
  }
  const last = segments[segments.length - 1]!;
  if (anchored) return path.length - last.length >= at && path.endsWith(last);
  return path.indexOf(last, at) >= 0;
}

/** Whether `url` may be fetched under `robots`. robots.txt itself always may. */
export function robotsAllow(robots: Robots, url: URL): boolean {
  if (url.pathname === '/robots.txt') return true;
  if (robots.unreachable) return false;
  const path = normalize(`${url.pathname}${url.search}`);
  let best: Rule | undefined;
  for (const rule of robots.rules) {
    if (best && rule.length < best.length) continue;
    if (best && rule.length === best.length && (best.allow || !rule.allow)) continue;
    if (matches(rule, path)) best = rule;
  }
  return best ? best.allow : true;
}

/** Whether a body sent as `text/html` is really a page rather than robots.txt mislabelled. */
function isHtml(body: string): boolean {
  return /^\s*(<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>])/i.test(body) || /<\/(html|head|body)>/i.test(body.slice(0, 64 * 1024));
}

/** Fetches and reads `origin`'s robots.txt. Never throws. */
export async function fetchRobots(origin: string, options: { deadline?: number } = {}): Promise<Robots> {
  const deadline = Math.min(Date.now() + ROBOTS_TIMEOUT_MS, options.deadline ?? Infinity);
  try {
    const resource = await fetchDocument(new URL('/robots.txt', origin).toString(), {
      accept: 'text/plain',
      maxBytes: ROBOTS_MAX_BYTES,
      truncate: true,
      timeoutMs: ROBOTS_TIMEOUT_MS,
      deadline,
      maxRedirects: ROBOTS_MAX_REDIRECTS,
    });
    /* A site that answers every path with its HTML app has no robots.txt; a text file sent as HTML is still read. */
    if (resource.contentType.includes('html') && isHtml(resource.body)) return OPEN;
    const body = resource.truncated ? resource.body.slice(0, Math.max(0, resource.body.lastIndexOf('\n'))) : resource.body;
    return { ...parseRobots(body), unreachable: false };
  } catch (error) {
    /* Past the redirect limit robots.txt counts as unavailable, not unreachable (RFC 9309 2.3.1.2). */
    if (error instanceof TooManyRedirects) return OPEN;
    if (error instanceof ProcessingFailure && error.code !== 'source_unreachable' && error.code !== 'rate_limited') return OPEN;
    return { ...OPEN, unreachable: true };
  }
}

/**
 * robots.txt per origin, each fetched once: one cache per crawl or page
 * fetch. `deadline` is the crawl's: no robots.txt fetch runs past it.
 */
export function robotsCache(options: { deadline?: number } = {}): (url: URL) => Promise<Robots> {
  const cache = new Map<string, Promise<Robots>>();
  return (url) => {
    let robots = cache.get(url.origin);
    if (!robots) {
      robots = fetchRobots(url.origin, options);
      cache.set(url.origin, robots);
    }
    return robots;
  };
}

/** Throws unless `url` may be fetched: `robots_disallowed`, or `robots_unreachable` while robots.txt can't be had. */
export function assertRobotsAllow(robots: Robots, url: URL): void {
  if (robotsAllow(robots, url)) return;
  if (robots.unreachable) throw new ProcessingFailure('robots_unreachable', `${url.host}/robots.txt could not be fetched, so ${url.pathname} is not fetched for now`);
  throw new ProcessingFailure('robots_disallowed', `${url.host}/robots.txt disallows ${url.pathname} for ${ROBOTS_AGENT}`);
}

/** A `beforeRequest` hook (http.ts) that asks each hop's robots.txt first, and refuses an overlong URL. */
export function robotsCheck(robots: (url: URL) => Promise<Robots>): (url: URL) => Promise<void> {
  return async (url) => {
    if (url.href.length > MAX_URL_LENGTH) throw new ProcessingFailure('url_too_long', `${url.host}: a URL over ${MAX_URL_LENGTH} characters is not fetched`);
    assertRobotsAllow(await robots(url), url);
  };
}
