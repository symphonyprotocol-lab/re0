/**
 * Publishing over MCP (docs/design/self-test.md §9, D5) through the official
 * client: `check_ree` reads the same check as the web's publish dialog,
 * `run_self_test` runs the same self-test with the fake model and waits
 * for it, and `publish_ree` goes through the same gate -- the rights by
 * upload id and domain, a failed self-test only with `despite_failed_test`
 * -- recorded with the key it came through.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const later: (() => unknown)[] = [];
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: (task: () => unknown) => void later.push(task) }));

const { db, schema } = await import('@/lib/infra/db');
const { createSession } = await import('@/lib/services/auth');
const { addGrant, balanceOf } = await import('@/lib/services/credits');
const apiKeys = await import('@/lib/services/api-keys');
const knowledge = await import('@/lib/services/knowledge');
const rees = await import('@/lib/services/rees');
const route = await import('@/app/api/mcp/route');
const { newReeDraft } = await import('@/lib/domain/ree');
const { forgetModelCache } = await import('@/lib/infra/ai/models');
const { takeSnapshot } = await import('@/lib/services/bounty-snapshot');
const { SELF_TEST_DAILY_LIMIT, SELF_TEST_FEE } = await import('@/lib/domain/self-test');
const selfTests = await import('@/lib/services/self-test');
const { USER_RATE_LIMITS } = await import('@/lib/constants');

let fake: FakeOpenAi;
beforeAll(async () => {
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  forgetModelCache();
});
afterAll(() => fake?.close());

const URL_ = 'http://localhost:3000/api/mcp';
const PAGE = 'Mosasaurs were marine reptiles of the Late Cretaceous. Mosasaurs swam by moving their tails, like sharks, through warm shallow seas.';
const SAMPLES = ['How did mosasaurs swim, these marine reptiles of the Late Cretaceous seas?', 'Were mosasaurs marine reptiles of the Late Cretaceous seas?'];

async function drain() {
  while (later.length) await later.shift()!();
}

async function person(credits = 10_000) {
  const subject = uniqueName('mcpp');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'P', avatarUrl: null }, 'en', '/');
  if (credits > 0) await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: credits, reason: 'admin_adjust', refId: userId }));
  return userId;
}

/** A public, unpublished Ree with one processed source the fake model can be tested on. */
async function testableRee(userId: string, options: { description?: string } = {}) {
  await rees.saveDraft(userId, { ...newReeDraft(), name: uniqueName('Marine reptiles'), category: 'technology', step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(userId);
  await db()
    .update(schema.ree)
    .set({ isPublic: true, isPublished: false, sampleQuestions: SAMPLES, description: options.description ?? 'Marine reptiles of the age of dinosaurs.' })
    .where(eq(schema.ree.id, ree.id));
  const id = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: 'Mosasaurs', content: PAGE });
  await knowledge.processKnowledge(id);
  return ree.id;
}

/** A Ree of rows only, for the check and the gate (no model is called). */
async function rowRee(ownerId: string, changes: Partial<typeof schema.ree.$inferInsert> = {}) {
  const [ree] = await db()
    .insert(schema.ree)
    .values({ ownerId, name: 'Employment Law Q&A', slug: uniqueName('mcpp'), isPublic: true, systemPrompt: 'Answer from the sources.', description: 'Employment law questions.', sampleQuestions: ['How many days of leave?', 'How is overtime paid?'], ...changes })
    .returning();
  return ree!;
}

async function source(reeId: string, values: Partial<typeof schema.knowledge.$inferInsert> & { kind: (typeof schema.knowledge.$inferInsert)['kind'] }) {
  const title = values.title ?? uniqueName('src');
  const [row] = await db()
    .insert(schema.knowledge)
    .values({ reeId, title, originalTitle: title, status: 'ready', content: `Text of ${title}`, ...values })
    .returning({ id: schema.knowledge.id });
  return row!.id;
}

async function finished(reeId: string, userId: string, passed: boolean) {
  const [ree] = await db().select().from(schema.ree).where(eq(schema.ree.id, reeId));
  const [test] = await db()
    .insert(schema.reeSelfTest)
    .values({ reeId, userId, seed: 5, lang: 'en', snapshot: await takeSnapshot(db(), reeId, ree!.systemPrompt), feeCredits: SELF_TEST_FEE, status: passed ? 'passed' : 'failed', passed, answerPassed: passed ? 4 : 2, declinePassed: 2, finishedAt: new Date() })
    .returning();
  return test!;
}

const routeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const request = new Request(input, init);
  const handler = { GET: route.GET, POST: route.POST, DELETE: route.DELETE }[request.method as 'GET' | 'POST' | 'DELETE'];
  if (!handler) return new Response(null, { status: 405 });
  return handler(request as Parameters<typeof route.POST>[0]);
};

async function connect(userId: string, canWrite = true) {
  const { secret, key } = await apiKeys.createApiKey(userId, { name: 'Laptop agent', canWrite });
  const client = new Client({ name: 're0-tests', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(URL_), { fetch: routeFetch, requestInit: { headers: { authorization: `Bearer ${secret}` } } }));
  return { client, keyId: key.id };
}

type ToolResult = { isError?: boolean; structuredContent?: Record<string, any>; content: { type: string; text?: string }[] };

async function call(client: Client, name: string, args: Record<string, unknown> = {}, onprogress?: (progress: { message?: string }) => void) {
  return (await client.callTool({ name, arguments: args }, onprogress ? { onprogress, timeout: 120_000 } : { timeout: 120_000 })) as ToolResult;
}

async function ok(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await call(client, name, args);
  if (result.isError) throw new Error(`${name} failed: ${result.content[0]?.text}`);
  return result.structuredContent!;
}

const errorOf = (result: ToolResult) => (result.isError ? result.structuredContent! : null);

async function records(reeId: string) {
  return db().select().from(schema.reePublishCheck).where(eq(schema.reePublishCheck.reeId, reeId));
}

async function isPublished(reeId: string) {
  const [row] = await db().select({ isPublished: schema.ree.isPublished }).from(schema.ree).where(eq(schema.ree.id, reeId));
  return row!.isPublished;
}

async function publishedAt(reeId: string) {
  const [row] = await db().select({ publishedAt: schema.ree.publishedAt }).from(schema.ree).where(eq(schema.ree.id, reeId));
  return row!.publishedAt;
}

describeWithDb('MCP: check_ree', () => {
  it('reads the publish check as the dialog does, with what rights must name and the next step; any key may read it', async () => {
    const userId = await person();
    const ree = await rowRee(userId);
    const upload = await source(ree.id, { kind: 'document', title: 'Contract template.pdf', fileSize: 2048 });
    const page = await source(ree.id, { kind: 'page', title: 'Leave', source: 'https://www.mcp-unverified.test/leave' });
    const denied = await source(ree.id, { kind: 'page', title: 'Fit and proper', source: 'https://www.mas.gov.sg/regulation/fit-and-proper' });
    const { client } = await connect(userId, false);

    const first = await ok(client, 'check_ree', { ree: ree.slug });
    expect(first).toMatchObject({
      ree: { id: ree.id, is_public: true, is_published: false },
      ready_to_publish: false,
      blockers: expect.arrayContaining([{ code: 'denied_sources', count: 1 }, { code: 'upload_rights' }, { code: 'self_test_required' }]),
      rights_needed: { uploads: [{ id: upload, title: 'Contract template.pdf', added_by: 'you' }], domains: [{ domain: 'www.mcp-unverified.test', sources: [{ id: page }] }] },
      sources: { denied: [{ domain: 'mas.gov.sg', sources: [{ id: denied }] }], unverified: [{ domain: 'www.mcp-unverified.test' }] },
      readiness: { sources: 3, ready: 3, processing: 0 },
      self_test: null,
      self_test_fee: SELF_TEST_FEE,
      self_tests_daily_limit: SELF_TEST_DAILY_LIMIT,
    });
    expect(first.next_step).toContain('delete_knowledge');
    expect(first.next_step).toContain('mas.gov.sg');

    await db().update(schema.knowledge).set({ deletedAt: new Date() }).where(eq(schema.knowledge.id, denied));
    const second = await ok(client, 'check_ree', { ree: ree.id });
    expect(second.next_step).toContain('run_self_test');
    expect(second.next_step).toContain('Ask the user first');

    const test = await finished(ree.id, userId, false);
    await db().insert(schema.reeSelfTestItem).values({ testId: test.id, position: 1, kind: 'decline', question: 'What is the capital of France?', state: 'graded', answer: 'Paris.', checks: { declined: false }, passed: false, reason: 'It answered a question its sources do not cover.' });
    const third = await ok(client, 'check_ree', { ree: ree.id });
    expect(third).toMatchObject({
      ready_to_publish: true,
      self_test: {
        id: test.id,
        status: 'failed',
        passed: false,
        still_valid: true,
        questions: [{ n: 1, kind: 'should_decline', question: 'What is the capital of France?', answer: 'Paris.', checks: { declined: false }, passed: false, reason: 'It answered a question its sources do not cover.' }],
      },
    });
    expect(third.next_step).toContain('despite_failed_test');
    /* Each check is recorded as a read of the caller's own Ree, by slug or id. */
    const recorded = await db().select().from(schema.mcpCall).where(eq(schema.mcpCall.userId, userId));
    expect(recorded.map((row) => [row.tool, row.effect, row.result, row.reeId])).toEqual(Array.from({ length: 3 }, () => ['check_ree', 'read', 'ok', ree.id]));
    await client.close();
  });
});

describeWithDb('MCP: run_self_test', () => {
  it('runs the self-test with progress and returns it; a result that still holds comes back free; again runs a new one', async () => {
    const userId = await person();
    const reeId = await testableRee(userId);
    const { client, keyId } = await connect(userId);
    const before = await balanceOf(db(), userId);

    expect(errorOf(await call(client, 'run_self_test', { ree: reeId, max_cost: SELF_TEST_FEE - 1 }))).toMatchObject({ error: 'max_cost_exceeded', possible_cost: SELF_TEST_FEE });
    expect(await balanceOf(db(), userId)).toEqual(before);

    const progress: string[] = [];
    const run = await call(client, 'run_self_test', { ree: reeId, max_cost: SELF_TEST_FEE }, (one) => one.message && progress.push(one.message));
    expect(run.isError).toBeFalsy();
    const result = run.structuredContent!;
    expect(result).toMatchObject({ started: true, charged: SELF_TEST_FEE, self_test: { status: 'passed', passed: true, still_valid: true, answerable_total: 4, decline_total: 2 } });
    expect(result.self_test.questions).toHaveLength(6);
    expect(result.next_step).toContain('publish_ree');
    expect(progress.length).toBeGreaterThan(0);
    const [row] = await db().select().from(schema.reeSelfTest).where(eq(schema.reeSelfTest.id, result.self_test.id));
    expect(row).toMatchObject({ via: 'mcp', apiKeyId: keyId, status: 'passed' });
    expect(await balanceOf(db(), userId)).toBe(before - SELF_TEST_FEE);

    /* Handed back free, so max_cost (held against a new run only) does not refuse it. */
    const again = await ok(client, 'run_self_test', { ree: reeId, max_cost: 0 });
    expect(again).toMatchObject({ started: false, charged: 0, self_test: { id: result.self_test.id } });
    expect(await balanceOf(db(), userId)).toBe(before - SELF_TEST_FEE);

    const fresh = await ok(client, 'run_self_test', { ree: reeId, again: true });
    expect(fresh).toMatchObject({ started: true, charged: SELF_TEST_FEE, self_test: { status: 'passed' } });
    expect(fresh.self_test.id).not.toBe(result.self_test.id);
    expect(await ok(client, 'check_ree', { ree: reeId })).toMatchObject({ self_test: { id: fresh.self_test.id }, ready_to_publish: true });
    await drain();
    await client.close();
  });

  it('joins a run the web started, for free, and finishes it', async () => {
    const userId = await person();
    const reeId = await testableRee(userId);
    const web = await selfTests.startSelfTest(userId, reeId, { via: 'web', maxCost: SELF_TEST_FEE });
    if (!web.ok) throw new Error(web.code);
    const before = await balanceOf(db(), userId);
    const { client } = await connect(userId);
    const joined = await ok(client, 'run_self_test', { ree: reeId, max_cost: 0 });
    expect(joined).toMatchObject({ started: false, charged: 0, self_test: { id: web.testId, status: 'passed' } });
    expect(await balanceOf(db(), userId)).toBe(before);
    const [row] = await db().select().from(schema.reeSelfTest).where(eq(schema.reeSelfTest.id, web.testId));
    expect(row).toMatchObject({ via: 'web', apiKeyId: null });
    await drain();
    await client.close();
  });

  it('charges nothing for a run re0 could not finish', async () => {
    const userId = await person();
    /* The fake model never writes readable questions for this one. */
    const reeId = await testableRee(userId, { description: 'Marine reptiles. WRITER BAD' });
    const before = await balanceOf(db(), userId);
    const { client } = await connect(userId);
    const run = await ok(client, 'run_self_test', { ree: reeId });
    expect(run).toMatchObject({ started: true, charged: 0, self_test: { status: 'error', error: 'questions_unreadable' } });
    expect(run.next_step).toContain('refunded');
    expect(await balanceOf(db(), userId)).toBe(before);
    await drain();
    await client.close();
  });

  it('refuses what the web refuses, charging nothing', async () => {
    const userId = await person();
    const { client } = await connect(userId);
    const reeId = await testableRee(userId);

    await db().update(schema.ree).set({ isPublic: false }).where(eq(schema.ree.id, reeId));
    expect(errorOf(await call(client, 'run_self_test', { ree: reeId }))).toMatchObject({ error: 'invalid_input', reason: 'not_public' });
    await db().update(schema.ree).set({ isPublic: true, isPublished: true }).where(eq(schema.ree.id, reeId));
    expect(errorOf(await call(client, 'run_self_test', { ree: reeId }))).toMatchObject({ error: 'invalid_input', reason: 'published' });
    await db().update(schema.ree).set({ isPublished: false }).where(eq(schema.ree.id, reeId));

    const empty = await rowRee(userId);
    const blocked = errorOf(await call(client, 'run_self_test', { ree: empty.id }));
    expect(blocked).toMatchObject({ error: 'invalid_input', reason: 'blocked', blockers: [{ code: 'no_ready_sources' }] });
    expect(blocked?.next_step).toContain('add_knowledge');

    const [ree] = await db().select().from(schema.ree).where(eq(schema.ree.id, reeId));
    const snapshot = await takeSnapshot(db(), reeId, ree!.systemPrompt);
    await db()
      .insert(schema.reeSelfTest)
      .values(Array.from({ length: SELF_TEST_DAILY_LIMIT }, () => ({ reeId, userId, seed: 1, lang: 'en', snapshot, feeCredits: SELF_TEST_FEE, status: 'failed' as const, passed: false, finishedAt: new Date() })));
    expect(errorOf(await call(client, 'run_self_test', { ree: reeId, again: true }))).toMatchObject({ error: 'limit_reached' });

    const broke = await person(0);
    const poorRee = await testableRee(broke);
    /* Nothing left, the sign-up credits included. */
    await db().update(schema.creditGrant).set({ remaining: 0 }).where(eq(schema.creditGrant.userId, broke));
    const { client: poor } = await connect(broke);
    expect(errorOf(await call(poor, 'run_self_test', { ree: poorRee }))).toMatchObject({ error: 'insufficient_credits', needed: SELF_TEST_FEE, balance: 0 });
    expect(await db().select().from(schema.reeSelfTest).where(eq(schema.reeSelfTest.reeId, poorRee))).toHaveLength(0);
    await client.close();
    await poor.close();
  });
});

describeWithDb('MCP: publish_ree', () => {
  it('publishes through the gate: every upload by id, each domain, a failed self-test only despite it; recorded with the key', async () => {
    const userId = await person();
    const ree = await rowRee(userId);
    const upload = await source(ree.id, { kind: 'document', title: 'Handbook.pdf' });
    const page = await source(ree.id, { kind: 'page', source: 'https://www.mcp-gate.test/leave' });
    const test = await finished(ree.id, userId, false);
    const { client, keyId } = await connect(userId);

    const asked = errorOf(await call(client, 'publish_ree', { ree: ree.id }));
    expect(asked).toMatchObject({ error: 'invalid_input', reason: 'rights_required', uploads: [{ id: upload, title: 'Handbook.pdf' }], domains: ['www.mcp-gate.test'] });
    expect(errorOf(await call(client, 'publish_ree', { ree: ree.id, rights: { uploads: [crypto.randomUUID()], domains: ['mcp-gate.test'] } }))).toMatchObject({ reason: 'rights_required', uploads: [{ id: upload }], domains: [] });
    expect(errorOf(await call(client, 'publish_ree', { ree: ree.id, rights: { uploads: [upload], domains: ['mcp-gate.test'] } }))).toMatchObject({ reason: 'self_test_failed' });
    /* Publishing despite a failed test names the run the user agreed to. */
    expect(errorOf(await call(client, 'publish_ree', { ree: ree.id, rights: { uploads: [upload], domains: ['mcp-gate.test'] }, despite_failed_test: true }))).toMatchObject({ reason: 'invalid_self_test' });
    expect(errorOf(await call(client, 'publish_ree', { ree: ree.id, self_test: 'QA-1', rights: { uploads: [upload], domains: ['mcp-gate.test'] } }))).toMatchObject({ reason: 'invalid_self_test' });
    expect(errorOf(await call(client, 'publish_ree', { ree: ree.id, self_test: crypto.randomUUID(), rights: { uploads: [upload], domains: ['mcp-gate.test'] }, despite_failed_test: true }))).toMatchObject({ reason: 'self_test_stale' });
    expect(await isPublished(ree.id)).toBe(false);
    expect(await records(ree.id)).toHaveLength(0);

    const done = await ok(client, 'publish_ree', { ree: ree.id, self_test: test.id, rights: { uploads: [upload], domains: ['mcp-gate.test'] }, despite_failed_test: true });
    expect(done).toMatchObject({ id: ree.id, is_published: true, publish_check: { self_test: test.id, self_test_passed: false, despite_failed_test: true, seed_posts: false } });
    const [record, ...more] = await records(ree.id);
    expect(more).toEqual([]);
    expect(record).toMatchObject({
      userId,
      via: 'mcp',
      apiKeyId: keyId,
      selfTestId: test.id,
      forced: true,
      uploadRights: true,
      uploads: [{ id: upload, title: 'Handbook.pdf' }],
      domains: [{ domain: 'www.mcp-gate.test', rule: 'unverified', ticked: true, sources: [page] }],
    });
    /* Dated as the web's publish is: the time of its record (settings' 「11 月 30 日发布」). */
    expect(await publishedAt(ree.id)).toEqual(record!.createdAt);

    /* Published already: as it is, nothing recorded; unpublishing is not gated. */
    const again = await ok(client, 'publish_ree', { ree: ree.id });
    expect(again).toMatchObject({ is_published: true });
    expect(again).not.toHaveProperty('publish_check');
    expect(await records(ree.id)).toHaveLength(1);
    expect(await publishedAt(ree.id)).toEqual(record!.createdAt);
    expect(await ok(client, 'publish_ree', { ree: ree.id, published: false })).toMatchObject({ is_published: false });
    expect(await publishedAt(ree.id)).toBeNull();
    await drain();
    await client.close();
  });

  it('says what is first in the way without a self-test, and asks for a new one once the knowledge moved on', async () => {
    const userId = await person();
    const ree = await rowRee(userId);
    const notes = await source(ree.id, { kind: 'text', title: 'Notes' });
    const { client } = await connect(userId);

    const none = errorOf(await call(client, 'publish_ree', { ree: ree.id }));
    expect(none).toMatchObject({ error: 'invalid_input', reason: 'self_test_required' });
    expect(none?.next_step).toContain('run_self_test');

    await finished(ree.id, userId, true);
    const added = await source(ree.id, { kind: 'text', title: 'Added later' });
    const stale = errorOf(await call(client, 'publish_ree', { ree: ree.id, rights: { uploads: [notes, added] } }));
    expect(stale).toMatchObject({ error: 'invalid_input', reason: 'self_test_stale' });
    expect(stale?.next_step).toContain('run_self_test');

    const fresh = await finished(ree.id, userId, true);
    /* despite_failed_test on a passed run changes nothing: not recorded as forced. */
    const done = await ok(client, 'publish_ree', { ree: ree.id, self_test: fresh.id, rights: { uploads: [notes, added] }, despite_failed_test: true });
    expect(done).toMatchObject({ is_published: true, publish_check: { self_test: fresh.id, self_test_passed: true, despite_failed_test: false } });
    expect(await records(ree.id)).toMatchObject([{ selfTestId: fresh.id, selfTestPassed: true, forced: false }]);

    const hidden = await rowRee(userId, { isPublic: false });
    expect(errorOf(await call(client, 'publish_ree', { ree: hidden.id }))).toMatchObject({ error: 'invalid_input', reason: 'not_public' });
    const takenDown = await rowRee(userId, { isPublic: false, moderatedAt: new Date() });
    expect(errorOf(await call(client, 'publish_ree', { ree: takenDown.id }))).toMatchObject({ error: 'invalid_input', reason: 'moderated' });
    await drain();
    await client.close();
  });

  it('counts publishing against the web’s publish limit; unpublishing is not limited', async () => {
    const userId = await person();
    const ree = await rowRee(userId);
    await source(ree.id, { kind: 'text', title: 'Notes' });
    const { client } = await connect(userId);
    const rule = USER_RATE_LIMITS.publish[0]!;
    const windowMs = rule.windowSeconds * 1_000;
    await db()
      .insert(schema.rateBucket)
      .values({ key: `publish:${rule.windowSeconds}:user:${userId}`, windowStart: new Date(Math.floor(Date.now() / windowMs) * windowMs), hits: rule.limit });
    expect(errorOf(await call(client, 'publish_ree', { ree: ree.id }))).toMatchObject({ error: 'rate_limited' });
    expect(await records(ree.id)).toHaveLength(0);
    await db().update(schema.ree).set({ isPublished: true }).where(eq(schema.ree.id, ree.id));
    expect(await ok(client, 'publish_ree', { ree: ree.id, published: false })).toMatchObject({ is_published: false });
    await client.close();
  });
});

describeWithDb('MCP: a revoked key', () => {
  it('reaches none of the publishing tools', async () => {
    const userId = await person();
    const ree = await rowRee(userId);
    await source(ree.id, { kind: 'text', title: 'Notes' });
    const test = await finished(ree.id, userId, true);
    const { client, keyId } = await connect(userId);
    expect(await apiKeys.revokeApiKey(userId, keyId)).toBe(true);
    for (const [name, args] of [
      ['check_ree', { ree: ree.id }],
      ['run_self_test', { ree: ree.id, again: true }],
      ['publish_ree', { ree: ree.id, self_test: test.id, rights: { uploads: [] } }],
    ] as const) {
      await expect(call(client, name, args), name).rejects.toThrow();
    }
    expect(await db().select().from(schema.reeSelfTest).where(eq(schema.reeSelfTest.reeId, ree.id))).toHaveLength(1);
    expect(await isPublished(ree.id)).toBe(false);
    expect(await records(ree.id)).toHaveLength(0);
    await client.close().catch(() => undefined);
  });
});
