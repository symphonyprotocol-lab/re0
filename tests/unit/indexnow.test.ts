import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { indexNowKey, indexNowKeyFile, indexNowKeyPath } from '@/lib/http/indexnow-key';
import { flushIndexNow, INDEXNOW_BATCH_MS, INDEXNOW_ENDPOINT, INDEXNOW_MAX_URLS, indexNowEnabled, queueIndexNow, setIndexNowTransport, submittable, type IndexNowBody } from '@/lib/infra/indexnow';
import { reeIndexChanged } from '@/lib/services/ree-indexing';
import { indexedUrls } from '@/lib/seo';
import { middleware } from '@/middleware';

const KEY = 'a1b2c3d4-e5f6-test-key';

/** A transport that sends nothing and remembers what it was asked to send. */
function fakeTransport(status: number | Error = 200) {
  const sent: IndexNowBody[] = [];
  setIndexNowTransport(async (body) => {
    sent.push(body);
    if (status instanceof Error) throw status;
    return status;
  });
  return sent;
}

beforeEach(() => {
  vi.stubEnv('APP_BASE_URL', 'https://re0.io/');
  vi.stubEnv('INDEXNOW_KEY', KEY);
  vi.stubEnv('RE0_NOINDEX', '');
  vi.stubEnv('RE0_ENV', 'production');
});
afterEach(async () => {
  await flushIndexNow();
  setIndexNowTransport(null);
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the IndexNow key', () => {
  it('is the environment\'s, when it is one the protocol allows', () => {
    expect(indexNowKey({ INDEXNOW_KEY: KEY })).toBe(KEY);
    expect(indexNowKey({ INDEXNOW_KEY: ` ${KEY}\n` })).toBe(KEY);
    expect(indexNowKey({ INDEXNOW_KEY: 'a'.repeat(128) })).toBe('a'.repeat(128));
    for (const bad of [undefined, '', '   ', 'short', 'a'.repeat(129), 'has space1', 'under_score1', 'dot.dot.dot', '../../etc/passwd', 'key/with/slash']) expect(indexNowKey({ INDEXNOW_KEY: bad }), String(bad)).toBeNull();
  });

  it('is served at the root as a text file holding the key and nothing else', async () => {
    expect(indexNowKeyPath(KEY)).toBe(`/${KEY}.txt`);
    const file = indexNowKeyFile(`/${KEY}.txt`)!;
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await file.text()).toBe(KEY);
    for (const path of [`/${KEY}`, `/en/${KEY}.txt`, `/${KEY}.txt/`, '/other-key-12345.txt', `/${KEY.toUpperCase()}.txt`]) expect(indexNowKeyFile(path), path).toBeNull();
    /* Through the middleware, which answers before any language redirect. */
    const response = middleware(new NextRequest(`https://re0.io/${KEY}.txt`));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(KEY);
  });

  it('has no file without a key: the path is any other unknown path', () => {
    vi.stubEnv('INDEXNOW_KEY', '');
    expect(indexNowKeyFile(`/${KEY}.txt`)).toBeNull();
    expect(indexNowKeyFile('/.txt')).toBeNull();
    const response = middleware(new NextRequest(`https://re0.io/${KEY}.txt`));
    expect(response.headers.get('content-type')).not.toBe('text/plain; charset=utf-8');
  });
});

describe('what may be submitted', () => {
  it('is a bare canonical address of this site that robots.txt leaves open', () => {
    for (const url of ['https://re0.io/en/r/tokio', 'https://re0.io/zh/p/00000000-0000-4000-8000-000000000001', 'https://re0.io/en', 'https://re0.io/en/explore']) expect(submittable(url), url).toBe(true);
    for (const url of [
      'https://re0.io/en/r/tokio?from=%2Fexplore',
      'https://re0.io/en/r/tokio?rp=2',
      'https://re0.io/en/r/tokio?tab=intro',
      'https://re0.io/en/r/tokio?ap=3',
      'https://re0.io/en/r/tokio#ask',
      'https://re0.io/dashboard',
      'https://re0.io/rees/abc/settings',
      'https://re0.io/admin/users',
      'https://re0.io/api/explore',
      'https://re0.io/me/posts',
      'http://re0.io/en/r/tokio',
      'https://www.re0.io/en/r/tokio',
      'https://example.com/en/r/tokio',
      'https://user@re0.io/en/r/tokio',
      '/en/r/tokio',
      'not a url',
    ]) expect(submittable(url), url).toBe(false);
  });

  it('lets a query through only for the backfill, and never one robots.txt disallows', () => {
    const listed = (url: string) => submittable(url, undefined, { query: true });
    for (const url of ['https://re0.io/en/explore?posts=latest', 'https://re0.io/zh/explore?category=business', 'https://re0.io/en/r/tokio']) expect(listed(url), url).toBe(true);
    for (const url of ['https://re0.io/en/r/tokio?ap=3', 'https://re0.io/en/r/tokio?tab=intro', 'https://re0.io/login?returnTo=%2F', 'https://re0.io/api/explore?q=x', 'https://re0.io/en/explore?posts=latest#top', 'https://example.com/en/explore?posts=latest']) expect(listed(url), url).toBe(false);
    expect(submittable('https://re0.io/en/explore?posts=latest')).toBe(false);
  });

  it('is the address the sitemap lists: one in a known language, else one in each', () => {
    expect(indexedUrls('/r/tokio', 'en')).toEqual(['https://re0.io/en/r/tokio']);
    expect(indexedUrls('/r/notes')).toEqual(['https://re0.io/zh/r/notes', 'https://re0.io/en/r/notes']);
  });
});

describe('submitting', () => {
  it('does nothing without a key, with a bad one, or where crawlers are kept out', async () => {
    const sent = fakeTransport();
    const urls = vi.fn(async () => ['https://re0.io/en/r/tokio']);
    for (const [name, value] of [['INDEXNOW_KEY', ''], ['INDEXNOW_KEY', 'short'], ['RE0_NOINDEX', '1'], ['RE0_ENV', 'test']] as const) {
      vi.stubEnv(name, value);
      expect(indexNowEnabled(), `${name}=${value}`).toBe(false);
      queueIndexNow('ree:1', urls);
      expect(await flushIndexNow()).toBe(0);
      vi.stubEnv('INDEXNOW_KEY', KEY);
      vi.stubEnv('RE0_NOINDEX', '');
      vi.stubEnv('RE0_ENV', 'production');
    }
    expect(urls).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(indexNowEnabled()).toBe(true);
  });

  it('sends what was noted as one request in the protocol\'s shape, each thing and each address once', async () => {
    const sent = fakeTransport(200);
    const first = vi.fn(async () => ['https://re0.io/en/r/old-name']);
    queueIndexNow('ree:1', first);
    /* Noted again before it was sent: the later note stands. */
    queueIndexNow('ree:1', async () => ['https://re0.io/en/r/tokio']);
    queueIndexNow('post:1', async () => ['https://re0.io/en/p/1', 'https://re0.io/en/r/tokio']);
    queueIndexNow('post:2', async () => []);
    expect(await flushIndexNow()).toBe(2);
    expect(first).not.toHaveBeenCalled();
    expect(sent).toEqual([{ host: 're0.io', key: KEY, keyLocation: `https://re0.io/${KEY}.txt`, urlList: ['https://re0.io/en/r/tokio', 'https://re0.io/en/p/1'] }]);
    /* Nothing is left to send again. */
    expect(await flushIndexNow()).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('counts a submission whose key is still being checked (202) as accepted', async () => {
    fakeTransport(202);
    queueIndexNow('ree:1', async () => ['https://re0.io/en/r/tokio']);
    expect(await flushIndexNow()).toBe(1);
  });

  it('never submits an address that is not a canonical page, whatever a note gives', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const sent = fakeTransport();
    queueIndexNow('ree:1', async () => ['https://re0.io/en/r/tokio?from=%2Fexplore', 'https://re0.io/dashboard', 'https://example.com/x', 'https://re0.io/en/r/tokio']);
    expect(await flushIndexNow()).toBe(1);
    expect(sent[0]!.urlList).toEqual(['https://re0.io/en/r/tokio']);
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('splits more addresses than one request may carry', async () => {
    const sent = fakeTransport();
    queueIndexNow('many', async () => Array.from({ length: INDEXNOW_MAX_URLS + 5 }, (_, n) => `https://re0.io/en/p/${n}`));
    expect(await flushIndexNow()).toBe(INDEXNOW_MAX_URLS + 5);
    expect(sent.map((body) => body.urlList.length)).toEqual([INDEXNOW_MAX_URLS, 5]);
  });

  it('logs and drops a refusal, a failure to send and a note that cannot be worked out; never throws, never retries', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const outcome of [400, 403, 422, 429, 500, new Error('network down')]) {
      const sent = fakeTransport(outcome);
      queueIndexNow('ree:1', async () => ['https://re0.io/en/r/tokio']);
      await expect(flushIndexNow()).resolves.toBe(0);
      expect(sent).toHaveLength(1);
      expect(await flushIndexNow()).toBe(0);
      expect(sent).toHaveLength(1);
    }
    const sent = fakeTransport();
    queueIndexNow('post:broken', async () => {
      throw new Error('database away');
    });
    queueIndexNow('ree:1', async () => ['https://re0.io/en/r/tokio']);
    expect(await flushIndexNow()).toBe(1);
    expect(sent).toHaveLength(1);
    /* A log line says what happened without the address, the key or the error's own words. */
    for (const [line] of warn.mock.calls) {
      expect(line).toMatch(/^indexnow: /);
      expect(line).not.toContain(KEY);
      expect(line).not.toMatch(/network down|database away/);
    }
  });

  it('sends by itself a few seconds after the first note, after the request that made it is long answered', async () => {
    vi.useFakeTimers();
    const sent = fakeTransport();
    queueIndexNow('ree:1', async () => ['https://re0.io/en/r/tokio']);
    queueIndexNow('post:1', async () => ['https://re0.io/en/p/1']);
    await vi.advanceTimersByTimeAsync(INDEXNOW_BATCH_MS - 1);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.urlList).toHaveLength(2);
  });

  it('uses the protocol\'s own endpoint with a time limit when nothing is faked', async () => {
    setIndexNowTransport(null);
    const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    queueIndexNow('ree:1', async () => ['https://re0.io/en/r/tokio']);
    expect(await flushIndexNow()).toBe(1);
    const [url, init] = fetched.mock.calls[0]!;
    expect(url).toBe(INDEXNOW_ENDPOINT);
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    expect(init!.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init!.body))).toEqual({ host: 're0.io', key: KEY, keyLocation: `https://re0.io/${KEY}.txt`, urlList: ['https://re0.io/en/r/tokio'] });
  });
});

describe('a Ree\'s change', () => {
  const ree = { id: 'r1', name: 'Tokio Docs', description: 'About Tokio', isPublic: true, isPublished: true, moderatedAt: null, deletedAt: null };
  const draft = { ...ree, isPublished: false };

  it('is told when its public page appears or goes away', () => {
    expect(reeIndexChanged(draft, ree)).toBe(true);
    expect(reeIndexChanged(ree, draft)).toBe(true);
    expect(reeIndexChanged(ree, { ...ree, isPublic: false, isPublished: false })).toBe(true);
    expect(reeIndexChanged(ree, { ...ree, moderatedAt: new Date() })).toBe(true);
    expect(reeIndexChanged(ree, { ...ree, deletedAt: new Date() })).toBe(true);
    expect(reeIndexChanged({ ...ree, moderatedAt: new Date(), isPublic: false, isPublished: false }, ree)).toBe(true);
  });

  it('is told when a public page\'s name or description changes, and of nothing else', () => {
    expect(reeIndexChanged(ree, { ...ree, name: 'Tokio' })).toBe(true);
    expect(reeIndexChanged(ree, { ...ree, description: 'All about Tokio' })).toBe(true);
    expect(reeIndexChanged(ree, { ...ree })).toBe(false);
    /* A Ree that has no public page before or after: nothing to tell, whatever changed. */
    expect(reeIndexChanged(draft, { ...draft, name: 'Tokio', description: 'x' })).toBe(false);
    expect(reeIndexChanged({ ...draft, isPublic: false }, { ...draft, isPublic: true })).toBe(false);
    expect(reeIndexChanged({ ...ree, deletedAt: new Date() }, { ...ree, deletedAt: new Date(), name: 'x' })).toBe(false);
  });
});
