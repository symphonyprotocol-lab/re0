/**
 * A website being read says how far it has got (design v47 知识库: 「32 / 46 页」
 * in the list, 「正在抓取：32 / 46 个页面」 in its record): each progress write
 * replaces the last, only the source's current run may write it, the list
 * reads it while the source is processing, and the line goes once the
 * source is stored.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const knowledge = await import('@/lib/services/knowledge');
const rees = await import('@/lib/services/rees');
const { db, schema } = await import('@/lib/infra/db');
const { activity } = await import('@/lib/domain/knowledge');
const { newReeDraft } = await import('@/lib/domain/ree');
const { forgetModelCache } = await import('@/lib/infra/ai/models');

let fake: FakeOpenAi;
beforeAll(async () => {
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  forgetModelCache();
});
afterAll(() => fake?.close());

const listQuery = { q: '', status: 'all' as const, kind: 'all', sort: 'new', size: 20, page: 1 };

async function userWithRee() {
  const subject = uniqueName('kcp');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'C', avatarUrl: null }, 'zh', '/');
  await rees.saveDraft(userId, { ...newReeDraft(), name: 'Crawl', category: 'business', step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(userId);
  return { userId, ree };
}

/** A website source part-way through its run: what `claimRun` leaves, without a crawl behind it. */
async function crawlingSite(userId: string, ree: { id: string }, runId: string) {
  const id = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: uniqueName('Site'), content: 'Placeholder text.' });
  await db()
    .update(schema.knowledge)
    .set({ kind: 'site', source: 'https://biodiversity.example.edu/niobrara/', content: null, status: 'processing', activity: sql`${schema.knowledge.activity} || ${JSON.stringify([activity('processing', { runId })])}::jsonb` })
    .where(eq(schema.knowledge.id, id));
  await db().update(schema.knowledgeCostRun).set({ runId, status: 'processing', heartbeatAt: new Date() }).where(eq(schema.knowledgeCostRun.knowledgeId, id));
  return id;
}

async function record(id: string) {
  const [row] = await db().select({ activity: schema.knowledge.activity }).from(schema.knowledge).where(eq(schema.knowledge.id, id));
  return row!.activity;
}

async function finish(id: string) {
  await db().update(schema.knowledge).set({ status: 'failed', error: 'test' }).where(eq(schema.knowledge.id, id));
  await db().update(schema.knowledgeCostRun).set({ status: 'failed' }).where(eq(schema.knowledgeCostRun.knowledgeId, id));
}

describeWithDb('a website’s crawl progress', () => {
  it('keeps one line of each kind, the latest, and the list reads it', async () => {
    const { userId, ree } = await userWithRee();
    const runId = crypto.randomUUID();
    const id = await crawlingSite(userId, ree, runId);
    try {
      for (const done of [1, 7, 13, 32]) await knowledge.recordCrawlProgress(id, runId, { done, found: 46 });
      const log = await record(id);
      expect(log.filter((entry) => entry.code === 'crawling').map((entry) => entry.detail)).toEqual([{ runId, done: 32, found: 46 }]);
      expect(log.filter((entry) => entry.code === 'found').map((entry) => entry.detail)).toEqual([{ runId, pages: 46 }]);
      /* The run's own lines are untouched. */
      expect(log.filter((entry) => entry.code === 'processing')).toHaveLength(1);
      expect(log.filter((entry) => entry.code === 'added')).toHaveLength(1);

      const listed = await knowledge.listKnowledge(ree.id, listQuery);
      expect(listed.items.find((item) => item.id === id)?.progress).toEqual({ done: 32, found: 46 });
    } finally {
      await finish(id);
    }
    /* Once it is not processing the list says nothing about a crawl. */
    const after = await knowledge.listKnowledge(ree.id, listQuery);
    expect(after.items.find((item) => item.id === id)?.progress).toBeNull();
  });

  it('is written only by the source’s current run', async () => {
    const { userId, ree } = await userWithRee();
    const runId = crypto.randomUUID();
    const id = await crawlingSite(userId, ree, runId);
    try {
      await knowledge.recordCrawlProgress(id, runId, { done: 5, found: 20 });
      await knowledge.recordCrawlProgress(id, crypto.randomUUID(), { done: 19, found: 20 });
      const listed = await knowledge.listKnowledge(ree.id, listQuery);
      expect(listed.items.find((item) => item.id === id)?.progress).toEqual({ done: 5, found: 20 });
    } finally {
      await finish(id);
    }
  });

  it('leaves the record once the source is stored', async () => {
    const { userId, ree } = await userWithRee();
    const id = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: uniqueName('Stored'), content: 'Mosasaurs were marine reptiles of the Late Cretaceous.' });
    /* A line a crawl left behind, as an interrupted run would. */
    await db()
      .update(schema.knowledge)
      .set({ activity: sql`${schema.knowledge.activity} || ${JSON.stringify([activity('found', { runId: 'old', pages: 9 }), activity('crawling', { runId: 'old', done: 4, found: 9 })])}::jsonb` })
      .where(eq(schema.knowledge.id, id));
    await knowledge.processKnowledge(id);
    const [row] = await db().select({ status: schema.knowledge.status, activity: schema.knowledge.activity }).from(schema.knowledge).where(eq(schema.knowledge.id, id));
    expect(row!.status).toBe('ready');
    expect(row!.activity.some((entry) => entry.code === 'crawling')).toBe(false);
    /* What it found stays in the history. */
    expect(row!.activity.some((entry) => entry.code === 'found')).toBe(true);
    expect(row!.activity.at(-1)?.code).toBe('ready');
  });
});
