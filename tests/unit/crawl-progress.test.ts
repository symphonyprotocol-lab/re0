/**
 * A website's crawl says how far it has got (design v47 知识库: 「找到 46 个页面」,
 * 「正在抓取：32 / 46 个页面」): `crawlSite` reports pages tried of pages found,
 * the throttle passes on at most one report every few seconds, and the
 * record's last `crawling` line is what the preview shows.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchedResource } from '@/lib/infra/connectors/http';

const fetched: string[] = [];
vi.mock('@/lib/infra/connectors/http', async (original) => ({
  ...(await original<typeof import('@/lib/infra/connectors/http')>()),
  fetchDocument: async (target: string): Promise<FetchedResource> => {
    fetched.push(target);
    const url = new URL(target);
    if (url.pathname === '/robots.txt') {
      const { ProcessingFailure } = await import('@/lib/infra/connectors/failure');
      throw new ProcessingFailure('source_missing', 'no robots.txt');
    }
    /* The entry links to thirteen pages; each of those is a leaf. */
    const links = url.pathname === '/' ? Array.from({ length: 13 }, (_, i) => `<a href="/p${i + 1}">Page ${i + 1}</a>`).join('') : '';
    return { url: target, status: 200, headers: new Headers(), contentType: 'text/html', body: `<html><head><title>${url.pathname}</title></head><body><p>Some text on ${url.pathname}.</p>${links}</body></html>` };
  },
}));

const { crawlSite } = await import('@/lib/infra/connectors/web');
const { activity, crawlProgress, progressThrottle } = await import('@/lib/domain/knowledge');

beforeEach(() => {
  fetched.length = 0;
});

describe('a crawl’s progress', () => {
  it('is reported once the links are known and after every batch', async () => {
    const seen: { done: number; found: number }[] = [];
    const { pages } = await crawlSite(new URL('https://docs.example.com/'), { onProgress: (progress) => void seen.push(progress) });
    expect(pages).toHaveLength(14);
    /* The entry, then batches of six. */
    expect(seen).toEqual([
      { done: 1, found: 14 },
      { done: 7, found: 14 },
      { done: 13, found: 14 },
      { done: 14, found: 14 },
    ]);
  });

  it('never counts past the page limit', async () => {
    const seen: { done: number; found: number }[] = [];
    await crawlSite(new URL('https://docs.example.com/'), { maxPages: 5, onProgress: (progress) => void seen.push(progress) });
    expect(seen.every((progress) => progress.found <= 5 && progress.done <= progress.found)).toBe(true);
    expect(seen.at(-1)).toEqual({ done: 5, found: 5 });
  });

  it('does not stop the crawl when it cannot be written', async () => {
    const { pages } = await crawlSite(new URL('https://docs.example.com/'), {
      onProgress: () => {
        throw new Error('the database is busy');
      },
    });
    expect(pages).toHaveLength(14);
  });
});

describe('the progress throttle', () => {
  it('passes the first report at once and then one per interval', async () => {
    let clock = 0;
    const written: number[] = [];
    const report = progressThrottle((progress) => void written.push(progress.done), 3000, () => clock);
    for (let done = 1; done <= 200; done++) {
      await report({ done, found: 200 });
      clock += 100;
    }
    /* Twenty seconds of reports: one at the start and one every three seconds. */
    expect(written).toEqual([1, 31, 61, 91, 121, 151, 181]);
  });

  it('waits for the write it passes on', async () => {
    let finished = false;
    const report = progressThrottle(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      finished = true;
    }, 3000);
    await report({ done: 1, found: 2 });
    expect(finished).toBe(true);
  });
});

describe('the record’s progress line', () => {
  it('is the last crawling line, never past what was found', () => {
    expect(crawlProgress([activity('processing', { runId: 'r' })])).toBeNull();
    expect(crawlProgress([activity('found', { runId: 'r', pages: 46 }), activity('crawling', { runId: 'r', done: 32, found: 46 })])).toEqual({ done: 32, found: 46 });
    expect(crawlProgress([activity('crawling', { done: 3, found: 46 }), activity('crawling', { done: 32, found: 46 })])).toEqual({ done: 32, found: 46 });
    expect(crawlProgress([activity('crawling', { done: 50, found: 46 })])).toEqual({ done: 46, found: 46 });
    expect(crawlProgress([activity('crawling', { done: 0, found: 0 })])).toBeNull();
  });
});
