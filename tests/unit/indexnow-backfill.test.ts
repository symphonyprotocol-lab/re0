import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/* The sitemap's lists, without a database: three kinds, some addresses listed twice. */
const listed = vi.hoisted(() => ({ pages: 4, rees: 6, posts: 13 }));
vi.mock('@/lib/sitemaps', async (original) => {
  const real = await original<typeof import('@/lib/sitemaps')>();
  const urls = (kind: 'pages' | 'rees' | 'posts') => Array.from({ length: listed[kind] }, (_, n) => ({ url: `https://re0.io/en/${kind === 'pages' ? 'page' : kind === 'rees' ? 'r' : 'p'}/${n}` }));
  return {
    ...real,
    sitemapIds: async () => ['pages', 'rees-1', 'rees-2', 'posts-1', 'not-a-part'],
    sitemapPart: async (part: { kind: 'pages' | 'rees' | 'posts'; page?: number }) => {
      if (part.kind === 'rees') return part.page === 1 ? urls('rees').slice(0, 4) : [...urls('rees').slice(3), { url: 'https://re0.io/en/r/0?ap=2' }, { url: 'https://re0.io/dashboard' }, { url: 'https://example.com/x' }];
      return urls(part.kind);
    },
  };
});

const { setIndexNowTransport } = await import('@/lib/infra/indexnow');
const { BACKFILL_BACKOFF_MS, BACKFILL_PAUSE_MS, BACKFILL_RETRIES, BACKFILL_SAMPLE, runIndexNowBackfill, sitemapUrls } = await import('@/lib/services/indexnow-backfill');
const route = await import('@/app/api/indexnow/backfill/route');
// @ts-expect-error -- plain JavaScript, run by the image as it is
const script = (await import('../../deploy/docker/indexnow-backfill.mjs')) as { main: (args: string[], env: Record<string, string | undefined>, log: (line: string) => void) => Promise<number>; reportLines: (status: number, report: unknown) => string[] };

const KEY = 'a1b2c3d4-e5f6-test-key';
const TOTAL = 23;
let sent: string[][] = [];
let waits: number[] = [];
const wait = async (ms: number) => void waits.push(ms);

/** A transport that sends nothing: answers these statuses in turn (an Error is thrown), then 200. */
function answering(...statuses: (number | Error)[]) {
  setIndexNowTransport(async (body) => {
    sent.push(body.urlList);
    const next = statuses.shift() ?? 200;
    if (next instanceof Error) throw next;
    return next;
  });
}

beforeEach(() => {
  vi.stubEnv('APP_BASE_URL', 'https://re0.io/');
  vi.stubEnv('INDEXNOW_KEY', KEY);
  vi.stubEnv('RE0_NOINDEX', '');
  vi.stubEnv('RE0_ENV', 'production');
  vi.stubEnv('CRON_SECRET', 'made-up-cron-secret');
  sent = [];
  waits = [];
  answering();
});
afterEach(() => {
  setIndexNowTransport(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the IndexNow backfill', () => {
  it('takes the sitemap\'s own addresses, each once, by kind', async () => {
    const urls = await sitemapUrls();
    expect(urls.pages).toHaveLength(4);
    expect(urls.rees).toEqual(Array.from({ length: 6 }, (_, n) => `https://re0.io/en/r/${n}`));
    expect(urls.posts).toHaveLength(13);
  });

  it('by default only counts: how many of each kind, the first few, and sends nothing', async () => {
    const report = await runIndexNowBackfill({ wait });
    expect(report).toMatchObject({ mode: 'dry-run', ok: true, enabled: true, counts: { pages: 4, rees: 6, posts: 13, total: TOTAL }, requests: [], submitted: 0, stopped: null });
    expect(report.first.posts).toEqual(Array.from({ length: BACKFILL_SAMPLE }, (_, n) => `https://re0.io/en/p/${n}`));
    expect(report.first.pages).toHaveLength(4);
    expect(sent).toEqual([]);
    expect(waits).toEqual([]);
    /* Without a key a dry run still counts, and says a send would send nothing. */
    vi.stubEnv('INDEXNOW_KEY', '');
    expect(await runIndexNowBackfill({ wait })).toMatchObject({ mode: 'dry-run', ok: true, enabled: false, counts: { total: TOTAL } });
    expect(sent).toEqual([]);
  });

  it('refuses to send without a valid key, or where crawlers are kept out', async () => {
    for (const [name, value, words] of [['INDEXNOW_KEY', '', /INDEXNOW_KEY is not set/], ['INDEXNOW_KEY', 'short', /INDEXNOW_KEY is not set/], ['RE0_NOINDEX', '1', /keeps crawlers out/], ['RE0_ENV', 'test', /keeps crawlers out/]] as const) {
      vi.stubEnv(name, value);
      const report = await runIndexNowBackfill({ send: true, wait });
      expect(report, `${name}=${value}`).toMatchObject({ mode: 'send', ok: false, requests: [], submitted: 0 });
      expect(report.stopped).toMatch(words);
      vi.stubEnv('INDEXNOW_KEY', KEY);
      vi.stubEnv('RE0_NOINDEX', '');
      vi.stubEnv('RE0_ENV', 'production');
    }
    expect(sent).toEqual([]);
  });

  it('sends everything in requests of the batch size, pausing between two; one request when it all fits', async () => {
    const report = await runIndexNowBackfill({ send: true, batch: 10, wait });
    expect(sent.map((urls) => urls.length)).toEqual([10, 10, 3]);
    expect(new Set(sent.flat()).size).toBe(TOTAL);
    expect(waits).toEqual([BACKFILL_PAUSE_MS, BACKFILL_PAUSE_MS]);
    expect(report).toMatchObject({ mode: 'send', ok: true, submitted: TOTAL, stopped: null, requests: [{ urls: 10, status: 200, tries: 1 }, { urls: 10, status: 200, tries: 1 }, { urls: 3, status: 200, tries: 1 }] });

    sent = [];
    waits = [];
    /* The protocol's limit by default, and 202 (key still being checked) is accepted. */
    answering(202);
    expect(await runIndexNowBackfill({ send: true, wait })).toMatchObject({ ok: true, submitted: TOTAL, requests: [{ urls: TOTAL, status: 202, tries: 1 }] });
    expect(sent).toHaveLength(1);
    expect(waits).toEqual([]);
    /* Run again: the same again, nothing remembered. */
    expect(await runIndexNowBackfill({ send: true, wait })).toMatchObject({ ok: true, submitted: TOTAL });
    expect(sent).toHaveLength(2);
  });

  it.each([
    [400, /badly formed \(400\)/],
    [403, /key was refused \(403\).*key file/],
    [422, /addresses were refused \(422\)/],
    [404, /refused \(404\)/],
  ])('stops at a %i, saying why, and sends nothing more', async (status, words) => {
    answering(200, status);
    const report = await runIndexNowBackfill({ send: true, batch: 10, wait });
    expect(sent).toHaveLength(2);
    expect(report).toMatchObject({ ok: false, submitted: 10, requests: [{ urls: 10, status: 200, tries: 1 }, { urls: 10, status, tries: 1 }] });
    expect(report.stopped).toMatch(/^stopped at request 2: /);
    expect(report.stopped).toMatch(words);
    expect(report.stopped).not.toContain(KEY);
    /* No waiting to try a refusal again. */
    expect(waits).toEqual([BACKFILL_PAUSE_MS]);
  });

  it('waits out a 429, a server error and no answer, longer each time, then goes on', async () => {
    answering(429, new Error('socket hang up'), 503, 200);
    const report = await runIndexNowBackfill({ send: true, batch: 20, wait });
    expect(report).toMatchObject({ ok: true, submitted: TOTAL, stopped: null, requests: [{ urls: 20, status: 200, tries: 4 }, { urls: 3, status: 200, tries: 1 }] });
    expect(waits).toEqual([BACKFILL_BACKOFF_MS, BACKFILL_BACKOFF_MS * 2, BACKFILL_BACKOFF_MS * 4, BACKFILL_PAUSE_MS]);
    /* The same addresses each time. */
    expect(sent.slice(0, 4).every((urls) => urls.length === 20 && urls[0] === sent[0]![0])).toBe(true);
  });

  it('gives up on a request after a bounded number of tries', async () => {
    answering(...Array.from({ length: 20 }, () => 429));
    const report = await runIndexNowBackfill({ send: true, batch: 10, wait });
    expect(sent).toHaveLength(BACKFILL_RETRIES + 1);
    expect(report).toMatchObject({ ok: false, submitted: 0, requests: [{ urls: 10, status: 429, tries: BACKFILL_RETRIES + 1 }] });
    expect(report.stopped).toBe(`stopped at request 1: still asked to slow down (429) after ${BACKFILL_RETRIES + 1} tries`);
    expect(waits).toHaveLength(BACKFILL_RETRIES);

    sent = [];
    answering(...Array.from({ length: 20 }, () => new Error('connect ETIMEDOUT')));
    const silent = await runIndexNowBackfill({ send: true, batch: 10, wait });
    expect(sent).toHaveLength(BACKFILL_RETRIES + 1);
    expect(silent).toMatchObject({ ok: false, submitted: 0, requests: [{ status: null, tries: BACKFILL_RETRIES + 1 }] });
    expect(silent.stopped).toMatch(/^stopped at request 1: no answer/);
  });
});

describe('the backfill route', () => {
  const call = (method: 'GET' | 'POST', { secret = 'made-up-cron-secret', query = '' }: { secret?: string | null; query?: string } = {}) =>
    route[method](new NextRequest(`http://localhost/api/indexnow/backfill${query}`, { method, headers: secret === null ? {} : { authorization: `Bearer ${secret}` } }));

  it('answers 401 like a cron route without the secret, whatever is asked, and does nothing', async () => {
    for (const method of ['GET', 'POST'] as const) {
      for (const secret of [null, 'wrong', '']) {
        const response = await call(method, { secret, query: '?send=1' });
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ error: 'unauthorized' });
      }
    }
    /* No secret set on the server: nobody gets in, not even with an empty one. */
    vi.stubEnv('CRON_SECRET', '');
    expect((await call('POST', { secret: '', query: '?send=1' })).status).toBe(401);
    expect(sent).toEqual([]);
  });

  it('only counts on GET, whatever the query, and on POST without send=1', async () => {
    for (const [method, query] of [['GET', ''], ['GET', '?send=1'], ['POST', ''], ['POST', '?send=0'], ['POST', '?send=true']] as const) {
      const response = await call(method, { query });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ mode: 'dry-run', counts: { total: TOTAL }, submitted: 0 });
    }
    expect(sent).toEqual([]);
  });

  it('sends on POST with send=1; a refusal or a missing key is not a 200', async () => {
    const response = await call('POST', { query: '?send=1' });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ mode: 'send', ok: true, submitted: TOTAL });
    expect(sent).toHaveLength(1);

    answering(403);
    const refused = await call('POST', { query: '?send=1' });
    expect(refused.status).toBe(502);
    expect(await refused.json()).toMatchObject({ ok: false, submitted: 0 });

    sent = [];
    vi.stubEnv('INDEXNOW_KEY', '');
    const off = await call('POST', { query: '?send=1' });
    expect(off.status).toBe(409);
    expect((await off.json()).stopped).toMatch(/INDEXNOW_KEY is not set/);
    expect(sent).toEqual([]);
  });

  it('runs one send at a time', async () => {
    let release: (() => void) | null = null;
    setIndexNowTransport(() => new Promise((resolve) => (release = () => resolve(200))));
    const first = call('POST', { query: '?send=1' });
    await vi.waitFor(() => expect(release).not.toBeNull());
    const second = await call('POST', { query: '?send=1' });
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: 'already_running' });
    release!();
    expect((await first).status).toBe(200);
    answering();
    expect((await call('POST', { query: '?send=1' })).status).toBe(200);
  });
});

describe('the server\'s command (deploy/docker/indexnow-backfill.mjs)', () => {
  const secrets = mkdtempSync(join(tmpdir(), 're0-indexnow-'));
  writeFileSync(join(secrets, 'CRON_SECRET'), 'made-up-cron-secret');

  /** The app, as far as the command knows it: the route behind a local port. */
  async function withApp<T>(run: (env: Record<string, string>, seen: { method: string; url: string }[]) => Promise<T>): Promise<T> {
    const seen: { method: string; url: string }[] = [];
    const server = createServer(async (request, response) => {
      seen.push({ method: request.method!, url: request.url! });
      const answer = await route[request.method as 'GET' | 'POST'](new NextRequest(`http://localhost${request.url}`, { method: request.method, headers: { authorization: request.headers.authorization ?? '' } }));
      response.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      return await run({ RE0_SECRETS_PATH: secrets, RE0_CRON_TARGET: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }, seen);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  it('counts with a GET by default and prints the kinds and the first addresses', async () => {
    await withApp(async (env, seen) => {
      const lines: string[] = [];
      expect(await script.main([], env, (line) => lines.push(line))).toBe(0);
      expect(seen).toEqual([{ method: 'GET', url: '/api/indexnow/backfill' }]);
      expect(lines[0]).toBe(`indexnow dry-run: ${TOTAL} addresses`);
      expect(lines).toContain('  pages: 4');
      expect(lines).toContain('  rees: 6');
      expect(lines).toContain('  posts: 13');
      expect(lines).toContain('    https://re0.io/en/p/0');
      expect(lines.at(-1)).toBe('nothing was sent; add --send to submit them');
      expect(lines.join('\n')).not.toContain('made-up-cron-secret');
    });
    expect(sent).toEqual([]);
  });

  it('sends with a POST only when told to, and fails when the send does', async () => {
    await withApp(async (env, seen) => {
      const lines: string[] = [];
      expect(await script.main(['--send'], env, (line) => lines.push(line))).toBe(0);
      expect(seen).toEqual([{ method: 'POST', url: '/api/indexnow/backfill?send=1' }]);
      expect(lines.at(-2)).toBe(`  request 1: ${TOTAL} addresses, 200`);
      expect(lines.at(-1)).toBe(`submitted ${TOTAL} of ${TOTAL}`);

      answering(403);
      const failed: string[] = [];
      expect(await script.main(['--send'], env, (line) => failed.push(line))).toBe(1);
      expect(failed.at(-1)).toMatch(/^stopped at request 1: the key was refused \(403\).*; 0 of 23 submitted$/);

      vi.stubEnv('INDEXNOW_KEY', '');
      const off: string[] = [];
      expect(await script.main(['--send'], env, (line) => off.push(line))).toBe(1);
      expect(off.at(-1)).toMatch(/INDEXNOW_KEY is not set/);
      const dry: string[] = [];
      expect(await script.main([], env, (line) => dry.push(line))).toBe(0);
      expect(dry.at(-1)).toMatch(/--send would send nothing/);
    });
  });

  it('takes no other argument, and says so when the secret or the app is not there', async () => {
    const lines: string[] = [];
    const log = (line: string) => void lines.push(line);
    expect(await script.main(['--apply'], {}, log)).toBe(64);
    expect(await script.main([], { RE0_SECRETS_PATH: join(secrets, 'nowhere') }, log)).toBe(78);
    expect(await script.main([], { RE0_SECRETS_PATH: secrets, RE0_CRON_TARGET: 'http://127.0.0.1:9' }, log)).toBe(1);
    expect(lines).toEqual(['Usage: node /app/deploy/indexnow-backfill.mjs [--send]', 'indexnow: secret CRON_SECRET cannot be read by this container\'s user', 'indexnow: the app could not be reached']);
    await withApp(async (env) => {
      writeFileSync(join(secrets, 'CRON_SECRET'), 'another-secret');
      const refused: string[] = [];
      expect(await script.main(['--send'], env, (line) => refused.push(line))).toBe(1);
      expect(refused).toEqual(['indexnow: the app refused the secret (401)']);
      writeFileSync(join(secrets, 'CRON_SECRET'), 'made-up-cron-secret');
    });
    expect(sent).toEqual([]);
  });
});
