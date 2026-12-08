/**
 * robots.txt (RFC 9309) for re0's page fetches: `fetchPage` and `crawlSite`
 * (web.ts) ask before every page whether the site's robots.txt lets
 * `re0-knowledge` have it. The group naming `re0-knowledge` applies if there
 * is one, else the `*` group; inside it the longest matching rule wins, and
 * `Allow` wins a tie. `*` and a final `$` in a rule work as in the RFC.
 *
 * When robots.txt can't be had: a 4xx (none there, refused, throttled), a
 * body too large to read, or a bot check in its place means no rules, so
 * everything is allowed (RFC 9309 2.3.1.3). A server error or no answer
 * means nothing is allowed for now (2.3.1.4): the page fails as
 * `source_unreachable`, to be tried again later.
 *
 * The same file's `Sitemap:` lines feed the crawl's sitemap walk.
 */
import { fetchDocument } from './http';
import { ProcessingFailure } from './failure';

/** The product token re0's User-Agent carries (http.ts `USER_AGENT`). */
export const ROBOTS_AGENT = 're0-knowledge';

/** RFC 9309 2.5: a crawler must read at least the first 500 KiB. */
const ROBOTS_MAX_BYTES = 512 * 1024;

interface Rule {
  allow: boolean;
  pattern: string;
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

/** Turns robots.txt into the rules that apply to `agent`. */
export function parseRobots(body: string, agent: string = ROBOTS_AGENT): Pick<Robots, 'rules' | 'sitemaps'> {
  const name = token(agent);
  const own: Rule[] = [];
  const any: Rule[] = [];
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
    const rule = { allow: key === 'allow', pattern: value };
    if (agents.includes(name)) own.push(rule);
    if (agents.includes('*')) any.push(rule);
  }
  return { rules: ownSeen ? own : any, sitemaps };
}

/** Percent-encodes what a browser would, so `/a b` and `/a%20b` compare alike (RFC 9309 2.2.2). */
function normalize(path: string): string {
  try {
    return encodeURI(decodeURI(path));
  } catch {
    return path;
  }
}

/** A rule's pattern as a regular expression over path and query. */
function matcher(pattern: string): RegExp {
  const anchored = pattern.endsWith('$');
  const body = normalize(anchored ? pattern.slice(0, -1) : pattern)
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

/** Whether `url` may be fetched under `robots`. robots.txt itself always may. */
export function robotsAllow(robots: Robots, url: URL): boolean {
  if (url.pathname === '/robots.txt') return true;
  if (robots.unreachable) return false;
  const path = normalize(`${url.pathname}${url.search}`);
  let best: Rule | undefined;
  for (const rule of robots.rules) {
    if (!matcher(rule.pattern).test(path)) continue;
    const longer = !best || rule.pattern.length > best.pattern.length;
    const tieAllow = best !== undefined && rule.pattern.length === best.pattern.length && rule.allow && !best.allow;
    if (longer || tieAllow) best = rule;
  }
  return best ? best.allow : true;
}

/** Fetches and reads `origin`'s robots.txt. Never throws. */
export async function fetchRobots(origin: string): Promise<Robots> {
  try {
    const resource = await fetchDocument(new URL('/robots.txt', origin).toString(), { accept: 'text/plain', maxBytes: ROBOTS_MAX_BYTES });
    /* A site that answers every path with its HTML app has no robots.txt. */
    if (resource.contentType.includes('html')) return OPEN;
    return { ...parseRobots(resource.body), unreachable: false };
  } catch (error) {
    if (error instanceof ProcessingFailure && error.code !== 'source_unreachable') return OPEN;
    return { ...OPEN, unreachable: true };
  }
}

/** robots.txt per origin, each fetched once: one cache per crawl or page fetch. */
export function robotsCache(): (url: URL) => Promise<Robots> {
  const cache = new Map<string, Promise<Robots>>();
  return (url) => {
    let robots = cache.get(url.origin);
    if (!robots) {
      robots = fetchRobots(url.origin);
      cache.set(url.origin, robots);
    }
    return robots;
  };
}

/** Throws unless `url` may be fetched: `robots_disallowed`, or `source_unreachable` while robots.txt can't be had. */
export function assertRobotsAllow(robots: Robots, url: URL): void {
  if (robotsAllow(robots, url)) return;
  if (robots.unreachable) throw new ProcessingFailure('source_unreachable', `${url.host}/robots.txt could not be fetched, so ${url.pathname} is not fetched for now`);
  throw new ProcessingFailure('robots_disallowed', `${url.host}/robots.txt disallows ${url.pathname} for ${ROBOTS_AGENT}`);
}
