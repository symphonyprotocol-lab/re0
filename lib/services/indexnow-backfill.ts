import { mayBeCrawled } from '@/lib/environment';
import { indexNowKey } from '@/lib/http/indexnow-key';
import { errorSummary } from '@/lib/infra/error-summary';
import { INDEXNOW_MAX_URLS, submitIndexNow, submittable } from '@/lib/infra/indexnow';
import { parseSitemapId, sitemapIds, sitemapPart } from '@/lib/sitemaps';

/*
 * IndexNow, once for the pages that were there before it: every address
 * the sitemap lists is submitted, so the engines need not find each by a
 * crawl. Run by hand when the key is first set (docs/self-hosting.md,
 * "INDEXNOW_KEY"), through app/api/indexnow/backfill/route.ts; what
 * changes afterwards is told as it changes (lib/infra/indexnow.ts).
 *
 * The addresses are the sitemap's own, read through the functions that
 * write it (lib/sitemaps.ts), so the two cannot differ: the site's pages,
 * every public Ree, every post a Ree answered -- the primary of a repeated
 * question, in its content language.
 *
 * It keeps no state. Run again it submits everything again, which the
 * protocol takes as the pages having changed again: harmless once or
 * twice, not something to schedule.
 */

export const BACKFILL_KINDS = ['pages', 'rees', 'posts'] as const;
export type BackfillKind = (typeof BACKFILL_KINDS)[number];

/** Between two requests, so a large site does not arrive as a burst. */
export const BACKFILL_PAUSE_MS = 5_000;
/** How often one request is made again after "too many requests", no answer or a server error. */
export const BACKFILL_RETRIES = 3;
/** The wait before the first of those, doubled for each one after. */
export const BACKFILL_BACKOFF_MS = 30_000;
/** How many addresses of each kind a report shows. */
export const BACKFILL_SAMPLE = 5;

export type BackfillReport = {
  mode: 'dry-run' | 'send';
  /** A dry run that could be read, or a send whose every request was accepted. */
  ok: boolean;
  /** Whether a send would be let through: a valid key, on a server crawlers may visit. */
  enabled: boolean;
  counts: Record<BackfillKind, number> & { total: number };
  first: Record<BackfillKind, string[]>;
  /** One per request made: how many addresses, the last status (null: no answer), how many tries. */
  requests: { urls: number; status: number | null; tries: number }[];
  /** Addresses in requests that were accepted. */
  submitted: number;
  /** Why it ended early, in words for whoever ran it. */
  stopped: string | null;
};

/** Every address the sitemap lists now, by the file kind that lists it; each once. */
export async function sitemapUrls(): Promise<Record<BackfillKind, string[]>> {
  const urls: Record<BackfillKind, string[]> = { pages: [], rees: [], posts: [] };
  const seen = new Set<string>();
  for (const id of await sitemapIds()) {
    const part = parseSitemapId(id);
    if (!part) continue;
    for (const { url } of (await sitemapPart(part)) ?? []) {
      /* A query is the sitemap's to decide (`/explore?posts=latest` is a canonical address). It lists nothing robots.txt disallows; were it ever to, that stays out here. */
      if (seen.has(url) || !submittable(url, undefined, { query: true })) continue;
      seen.add(url);
      urls[part.kind].push(url);
    }
  }
  return urls;
}

/** What a refusal means, as the protocol documents its answers. */
function refusal(status: number): string {
  if (status === 400) return 'the request was refused as badly formed (400)';
  if (status === 403) return 'the key was refused (403): the key file at the site root must be reachable from outside and hold exactly the key';
  if (status === 422) return 'the addresses were refused (422): they are not this host\'s, or the key does not match the protocol\'s rules';
  return `the request was refused (${status})`;
}

type Options = {
  send?: boolean;
  /** Addresses to a request; the protocol's limit unless a test says less. */
  batch?: number;
  wait?: (ms: number) => Promise<void>;
  env?: Record<string, string | undefined>;
};

/**
 * Counts what would be submitted and, with `send`, submits it: requests of
 * at most `batch` addresses, a pause between two. A refusal (any 4xx but
 * 429) ends the run at once, since every later request would be refused
 * the same way. "Too many requests" (429), a server error or no answer is
 * waited out and tried again, `BACKFILL_RETRIES` times at most, and ends
 * the run after that. Without a valid key, or where crawlers are kept
 * out, nothing is sent. Never throws for what the endpoint does.
 */
export async function runIndexNowBackfill({ send = false, batch = INDEXNOW_MAX_URLS, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), env = process.env }: Options = {}): Promise<BackfillReport> {
  const urls = await sitemapUrls();
  const all = BACKFILL_KINDS.flatMap((kind) => urls[kind]);
  const enabled = indexNowKey(env) !== null && mayBeCrawled(env);
  const report: BackfillReport = {
    mode: send ? 'send' : 'dry-run',
    ok: !send,
    enabled,
    counts: { pages: urls.pages.length, rees: urls.rees.length, posts: urls.posts.length, total: all.length },
    first: { pages: urls.pages.slice(0, BACKFILL_SAMPLE), rees: urls.rees.slice(0, BACKFILL_SAMPLE), posts: urls.posts.slice(0, BACKFILL_SAMPLE) },
    requests: [],
    submitted: 0,
    stopped: null,
  };
  if (!send) return report;
  if (indexNowKey(env) === null) return { ...report, stopped: 'INDEXNOW_KEY is not set, or is not a key the protocol allows: nothing was sent' };
  if (!enabled) return { ...report, stopped: 'this server keeps crawlers out (RE0_NOINDEX, or RE0_ENV is not production): nothing was sent' };

  const size = Math.max(1, Math.min(batch, INDEXNOW_MAX_URLS));
  for (let start = 0; start < all.length; start += size) {
    if (start > 0) await wait(BACKFILL_PAUSE_MS);
    const urlList = all.slice(start, start + size);
    const request = { urls: urlList.length, status: null as number | null, tries: 0 };
    report.requests.push(request);
    let failure = '';
    for (;;) {
      request.tries += 1;
      try {
        request.status = await submitIndexNow(urlList, env);
        failure = `the endpoint answered ${request.status}`;
      } catch (error) {
        request.status = null;
        failure = `no answer (${errorSummary(error)})`;
      }
      const { status } = request;
      if (status === 200 || status === 202) break;
      if (status !== null && status >= 400 && status < 500 && status !== 429) {
        report.stopped = `stopped at request ${report.requests.length}: ${refusal(status)}`;
        return report;
      }
      if (request.tries > BACKFILL_RETRIES) {
        report.stopped = `stopped at request ${report.requests.length}: ${status === 429 ? 'still asked to slow down (429)' : failure} after ${request.tries} tries`;
        return report;
      }
      await wait(BACKFILL_BACKOFF_MS * 2 ** (request.tries - 1));
    }
    report.submitted += urlList.length;
  }
  report.ok = true;
  return report;
}
