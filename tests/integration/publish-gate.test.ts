/**
 * Publishing through the publish check (docs/design/self-test.md §1.3, §9,
 * §10, D11, D14): the web route and `publishWithCheck` refuse until the
 * check passes with the owner's ticks and a finished self-test that still
 * holds, a failed one only with the second confirmation; the publish is
 * recorded with what the owner vouched for. Unpublishing is not gated, an
 * already published Ree is left as it is, MCP sends the owner to the web,
 * and the console shows the forced publishes. No model is called: the
 * self-tests here are rows.
 */
import { describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { consoleAdministrator } from '../fixtures/console-administrator';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

let token: string | undefined;
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 're0_session' && token ? { value: token } : undefined) }),
  headers: async () => new Headers(),
}));
const later: (() => unknown)[] = [];
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: (task: () => unknown) => void later.push(task) }));
/* The seeded posts are answered elsewhere: here only that they go out. */
vi.mock('@/lib/services/posts', async (original) => {
  const actual = await original<typeof import('@/lib/services/posts')>();
  return { ...actual, processPost: vi.fn(async () => undefined), publishPost: vi.fn(actual.publishPost) };
});

const { db, schema } = await import('@/lib/infra/db');
const { createSession } = await import('@/lib/services/auth');
const { POST: publicationRoute } = await import('@/app/api/rees/[id]/publication/route');
const { publishWithCheck } = await import('@/lib/services/publish-check');
const { seedPublishPosts } = await import('@/lib/services/publish-seed');
const { setReePublished } = await import('@/lib/services/rees');
const { publishReeTool } = await import('@/lib/services/mcp-rees');
const { adminRee } = await import('@/lib/services/admin-rees');
const { adminOverview } = await import('@/lib/services/admin-overview');
const { takeSnapshot } = await import('@/lib/services/bounty-snapshot');
const { SELF_TEST_FEE } = await import('@/lib/domain/self-test');
const { publishPost } = await import('@/lib/services/posts');

const base = 'http://localhost:3000';

async function person() {
  const subject = uniqueName('gate');
  return createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'G', avatarUrl: null }, 'en', '/');
}

async function reeOf(ownerId: string, changes: Partial<typeof schema.ree.$inferInsert> = {}) {
  const [ree] = await db()
    .insert(schema.ree)
    .values({ ownerId, name: 'Employment Law Q&A', slug: uniqueName('gate'), isPublic: true, systemPrompt: 'Answer from the sources.', sampleQuestions: ['How many days of leave?', 'How is overtime paid?', 'Is notice needed?'], ...changes })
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

/** A finished self-test of the Ree as it is now. */
async function finished(reeId: string, userId: string, passed: boolean) {
  const [ree] = await db().select().from(schema.ree).where(eq(schema.ree.id, reeId));
  const [test] = await db()
    .insert(schema.reeSelfTest)
    .values({ reeId, userId, seed: 3, lang: 'en', snapshot: await takeSnapshot(db(), reeId, ree!.systemPrompt), feeCredits: SELF_TEST_FEE, status: passed ? 'passed' : 'failed', passed, finishedAt: new Date() })
    .returning();
  return test!;
}

async function published(reeId: string) {
  const [row] = await db().select({ isPublished: schema.ree.isPublished }).from(schema.ree).where(eq(schema.ree.id, reeId));
  return row!.isPublished;
}

async function records(reeId: string) {
  return db().select().from(schema.reePublishCheck).where(eq(schema.reePublishCheck.reeId, reeId));
}

function publishRoute(reeId: string, payload: unknown) {
  return publicationRoute(new NextRequest(`${base}/api/rees/${reeId}/publication`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(payload) }), { params: Promise.resolve({ id: reeId }) });
}

const web = { via: 'web' as const };

describeWithDb('publishing through the publish check', () => {
  it('needs a self-test, then publishes with a record of the ticks', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    const upload = await source(ree.id, { kind: 'document', title: 'Contract template.pdf' });
    const page = await source(ree.id, { kind: 'page', source: 'https://www.gate-unverified.test/leave' });

    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: null, rights: {} })).toEqual({ ok: false, code: 'check_required' });
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: crypto.randomUUID(), rights: { uploads: [upload], domains: ['gate-unverified.test'] } })).toEqual({ ok: false, code: 'self_test_required' });

    const test = await finished(ree.id, userId, true);
    /* Each tick is asked for, uploads and every unverified domain alike; `www.` or not is one domain. */
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: test.id, rights: {} })).toEqual({ ok: false, code: 'rights_required', uploads: true, domains: ['www.gate-unverified.test'] });
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: test.id, rights: { uploads: [upload] } })).toEqual({ ok: false, code: 'rights_required', uploads: false, domains: ['www.gate-unverified.test'] });
    expect(await published(ree.id)).toBe(false);

    const done = await publishWithCheck(userId, ree.id, { ...web, selfTestId: test.id, rights: { uploads: [upload], domains: ['gate-unverified.test'] }, seedPosts: true });
    expect(done).toMatchObject({ ok: true, ree: { id: ree.id, isPublished: true } });
    expect(await published(ree.id)).toBe(true);
    const [record, ...more] = await records(ree.id);
    expect(more).toEqual([]);
    expect(record).toMatchObject({
      id: (done as { recordId: string }).recordId,
      userId,
      via: 'web',
      apiKeyId: null,
      selfTestId: test.id,
      selfTestPassed: true,
      forced: false,
      uploadRights: true,
      seedPosts: true,
      uploads: [{ id: upload, title: 'Contract template.pdf', kind: 'document', viaKey: null }],
      domains: [{ domain: 'www.gate-unverified.test', rule: 'unverified', ticked: true, sources: [page] }],
    });

    /* Published already: handed back, nothing recorded. */
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: null, rights: {} })).toMatchObject({ ok: true, recordId: null });
    expect(await records(ree.id)).toHaveLength(1);
  });

  it('holds the upload tick to the uploads the owner saw: one added since asks for it again', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    const seen = await source(ree.id, { kind: 'document', title: 'Seen.pdf' });
    await source(ree.id, { kind: 'page', source: 'https://uploads.gate.test/a' });
    const test = await finished(ree.id, userId, true);
    /* Added after the dialog was read, paused and failed: the self-test still holds, the tick does not. */
    const paused = await source(ree.id, { kind: 'document', title: 'Paused.pdf', enabled: false });
    const failed = await source(ree.id, { kind: 'text', title: 'Failed note', status: 'failed', content: null });
    const domains = ['uploads.gate.test'];
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: test.id, rights: { uploads: [seen], domains } })).toEqual({ ok: false, code: 'rights_required', uploads: true, domains: [] });
    /* Naming one that is not there is no tick either. */
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: test.id, rights: { uploads: [seen, paused, failed, crypto.randomUUID()], domains } })).toMatchObject({ ok: false, code: 'rights_required', uploads: true });
    expect(await published(ree.id)).toBe(false);

    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: test.id, rights: { uploads: [failed, seen, paused], domains } })).toMatchObject({ ok: true });
    const [record] = await records(ree.id);
    expect(record!.uploadRights).toBe(true);
    expect(record!.uploads.map((upload) => upload.id).sort()).toEqual([seen, paused, failed].sort());
  });

  it('publishes a failed self-test only on the second confirmation, and records it as forced', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    await source(ree.id, { kind: 'page', source: 'https://allowed-or-not.gate.test/a' });
    const test = await finished(ree.id, userId, false);
    const rights = { domains: ['allowed-or-not.gate.test'] };
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: test.id, rights })).toEqual({ ok: false, code: 'self_test_failed' });
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: test.id, rights, force: true })).toMatchObject({ ok: true });
    expect(await records(ree.id)).toMatchObject([{ selfTestPassed: false, forced: true, uploadRights: null, uploads: [], seedPosts: false }]);
  });

  it('ignores force for a passed self-test', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    await source(ree.id, { kind: 'page', source: 'https://force.gate.test/a' });
    const test = await finished(ree.id, userId, true);
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: test.id, rights: { domains: ['force.gate.test'] }, force: true })).toMatchObject({ ok: true });
    expect(await records(ree.id)).toMatchObject([{ selfTestPassed: true, forced: false }]);
  });

  it('refuses a self-test the knowledge has moved past, or one that is not the latest finished', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    await source(ree.id, { kind: 'page', source: 'https://stale.gate.test/a' });
    const older = await finished(ree.id, userId, true);
    const newer = await finished(ree.id, userId, true);
    const rights = { domains: ['stale.gate.test'] };
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: older.id, rights })).toEqual({ ok: false, code: 'self_test_stale' });
    /* A source added after the test: its result no longer speaks for the Ree. */
    await source(ree.id, { kind: 'page', source: 'https://stale.gate.test/b' });
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: newer.id, rights })).toEqual({ ok: false, code: 'self_test_stale' });
    expect(await published(ree.id)).toBe(false);

    /* A changed system prompt does the same. */
    const prompted = await reeOf(userId);
    await source(prompted.id, { kind: 'page', source: 'https://stale.gate.test/c' });
    const before = await finished(prompted.id, userId, true);
    await db().update(schema.ree).set({ systemPrompt: 'Answer from the sources, in short sentences.' }).where(eq(schema.ree.id, prompted.id));
    expect(await publishWithCheck(userId, prompted.id, { ...web, selfTestId: before.id, rights })).toEqual({ ok: false, code: 'self_test_stale' });

    /* Another Ree's run, valid for that one, is no ground for this one. */
    const other = await reeOf(userId);
    await source(other.id, { kind: 'page', source: 'https://stale.gate.test/d' });
    const othersTest = await finished(other.id, userId, true);
    const own = await reeOf(userId);
    await source(own.id, { kind: 'page', source: 'https://stale.gate.test/e' });
    await finished(own.id, userId, true);
    expect(await publishWithCheck(userId, own.id, { ...web, selfTestId: othersTest.id, rights })).toEqual({ ok: false, code: 'self_test_stale' });
    expect(await published(own.id)).toBe(false);
  });

  it('rests on the latest finished self-test when a later run stopped in error', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    await source(ree.id, { kind: 'page', source: 'https://usable.gate.test/a' });
    const passed = await finished(ree.id, userId, true);
    const [ownerRee] = await db().select().from(schema.ree).where(eq(schema.ree.id, ree.id));
    const [errored] = await db()
      .insert(schema.reeSelfTest)
      .values({ reeId: ree.id, userId, seed: 5, lang: 'en', snapshot: await takeSnapshot(db(), ree.id, ownerRee!.systemPrompt), feeCredits: SELF_TEST_FEE, status: 'error', errorCode: 'generation_failed', finishedAt: new Date() })
      .returning();
    const rights = { domains: ['usable.gate.test'] };
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: errored!.id, rights })).toEqual({ ok: false, code: 'self_test_stale' });
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: passed.id, rights })).toMatchObject({ ok: true, ree: { isPublished: true } });
    expect((await records(ree.id)).map((record) => record.selfTestId)).toEqual([passed.id]);
  });

  it('holds the knowledge still while it publishes: an edit already under way goes first', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    const page = await source(ree.id, { kind: 'page', source: 'https://hold.gate.test/a' });
    const test = await finished(ree.id, userId, true);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let edited!: () => void;
    const editing = new Promise<void>((resolve) => (edited = resolve));
    /* A rewrite of the source, not yet committed when the publish starts. */
    const writer = db().transaction(async (tx) => {
      await tx.update(schema.knowledge).set({ content: 'Rewritten after the self-test.' }).where(eq(schema.knowledge.id, page));
      edited();
      await held;
    });
    await editing;
    let settled = false;
    const publishing = publishWithCheck(userId, ree.id, { ...web, selfTestId: test.id, rights: { domains: ['hold.gate.test'] } }).finally(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(settled).toBe(false);
    release();
    await writer;
    /* It waited for the rewrite, so it judged the Ree with it: the self-test no longer holds. */
    expect(await publishing).toEqual({ ok: false, code: 'self_test_stale' });
    expect(await published(ree.id)).toBe(false);
  });

  it('holds the knowledge still while it publishes: a new source already being added goes first', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    await source(ree.id, { kind: 'page', source: 'https://insert.gate.test/a' });
    const test = await finished(ree.id, userId, true);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let inserted!: () => void;
    const inserting = new Promise<void>((resolve) => (inserted = resolve));
    /* A source being added (another tab, MCP), not yet committed when the publish starts. */
    const writer = db().transaction(async (tx) => {
      await tx.insert(schema.knowledge).values({ reeId: ree.id, kind: 'page', title: 'Added meanwhile', originalTitle: 'Added meanwhile', status: 'ready', content: 'New text.', source: 'https://insert.gate.test/b' });
      inserted();
      await held;
    });
    await inserting;
    let settled = false;
    const publishing = publishWithCheck(userId, ree.id, { ...web, selfTestId: test.id, rights: { domains: ['insert.gate.test'] } }).finally(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(settled).toBe(false);
    release();
    await writer;
    expect(await publishing).toEqual({ ok: false, code: 'self_test_stale' });
    expect(await published(ree.id)).toBe(false);
  });

  it('refuses while a self-test runs, and on what only the knowledge can change', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    await source(ree.id, { kind: 'page', source: 'https://running.gate.test/a' });
    const passed = await finished(ree.id, userId, true);
    const [ownerRee] = await db().select().from(schema.ree).where(eq(schema.ree.id, ree.id));
    await db().insert(schema.reeSelfTest).values({ reeId: ree.id, userId, seed: 4, lang: 'en', snapshot: await takeSnapshot(db(), ree.id, ownerRee!.systemPrompt), feeCredits: SELF_TEST_FEE, status: 'answering' });
    const rights = { domains: ['running.gate.test'] };
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: passed.id, rights })).toEqual({ ok: false, code: 'self_test_running' });

    const denied = await reeOf(userId);
    await source(denied.id, { kind: 'page', source: 'https://www.mas.gov.sg/regulation' });
    const deniedTest = await finished(denied.id, userId, true);
    expect(await publishWithCheck(userId, denied.id, { ...web, selfTestId: deniedTest.id, rights: { domains: ['mas.gov.sg'] } })).toEqual({ ok: false, code: 'denied_sources', count: 1 });

    const busy = await reeOf(userId);
    const busyText = await source(busy.id, { kind: 'text', status: 'processing' });
    const busyTest = await finished(busy.id, userId, true);
    expect(await publishWithCheck(userId, busy.id, { ...web, selfTestId: busyTest.id, rights: { uploads: [busyText] } })).toEqual({ ok: false, code: 'sources_processing', count: 1 });

    const empty = await reeOf(userId);
    const emptyTest = await finished(empty.id, userId, true);
    expect(await publishWithCheck(userId, empty.id, { ...web, selfTestId: emptyTest.id, rights: {} })).toEqual({ ok: false, code: 'no_ready_sources' });

    const uncredited = await reeOf(userId, { description: 'Employment law.' });
    await source(uncredited.id, { kind: 'page', source: 'https://sso.agc.gov.sg/Act/EmA1968' });
    const uncreditedTest = await finished(uncredited.id, userId, true);
    expect(await publishWithCheck(userId, uncredited.id, { ...web, selfTestId: uncreditedTest.id, rights: {} })).toMatchObject({ ok: false, code: 'attribution_missing' });
  });

  it('refuses another owner’s, a private, a taken-down and a deleted Ree before anything else', async () => {
    const { userId } = await person();
    const other = await person();
    const ree = await reeOf(userId);
    const input = { ...web, selfTestId: crypto.randomUUID(), rights: {} };
    expect(await publishWithCheck(other.userId, ree.id, input)).toEqual({ ok: false, code: 'not_found' });
    expect(await publishWithCheck(userId, 'not-a-uuid', input)).toEqual({ ok: false, code: 'not_found' });
    expect(await publishWithCheck(userId, (await reeOf(userId, { isPublic: false })).id, input)).toEqual({ ok: false, code: 'not_public' });
    expect(await publishWithCheck(userId, (await reeOf(userId, { isPublic: false, moderatedAt: new Date() })).id, input)).toEqual({ ok: false, code: 'moderated' });
    expect(await publishWithCheck(userId, (await reeOf(userId, { deletedAt: new Date() })).id, input)).toEqual({ ok: false, code: 'not_found' });
  });

  it('is what the web route does; unpublishing is not gated', async () => {
    const owner = await person();
    token = owner.sessionToken;
    const ree = await reeOf(owner.userId);
    await source(ree.id, { kind: 'page', source: 'https://route.gate.test/a' });
    const test = await finished(ree.id, owner.userId, true);
    later.length = 0;

    let answer = await publishRoute(ree.id, { isPublished: true });
    expect(answer.status).toBe(422);
    expect(await answer.json()).toEqual({ error: 'check_required' });
    answer = await publishRoute(ree.id, { isPublished: true, selfTestId: 'not-a-uuid', rights: { domains: ['route.gate.test'] } });
    expect(answer.status).toBe(422);
    expect(await answer.json()).toEqual({ error: 'check_required' });
    /* Ticks in any other shape are no ticks: a string, values that are not strings, no object at all. */
    for (const rights of [{ domains: 'route.gate.test' }, { domains: [true, null] }, 'route.gate.test', null]) {
      answer = await publishRoute(ree.id, { isPublished: true, selfTestId: test.id, rights });
      expect(answer.status).toBe(409);
      expect(await answer.json()).toEqual({ error: 'rights_required', uploads: false, domains: ['route.gate.test'] });
    }
    expect((await publishRoute(ree.id, { isPublished: 'yes' })).status).toBe(422);
    answer = await publishRoute(ree.id, { isPublished: true, selfTestId: test.id, rights: { domains: [] } });
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: 'rights_required', uploads: false, domains: ['route.gate.test'] });
    expect(later).toHaveLength(0);

    answer = await publishRoute(ree.id, { isPublished: true, selfTestId: test.id, rights: { domains: ['route.gate.test', 42] }, seedPosts: true });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ ree: { id: ree.id, isPublished: true } });
    /* The profile refresh and the two posts run after the response. */
    expect(later).toHaveLength(2);
    later.length = 0;
    /* Already published: handed back as it is, with no record and no more posts. */
    answer = await publishRoute(ree.id, { isPublished: true, selfTestId: test.id, rights: { domains: ['route.gate.test'] }, seedPosts: true });
    expect(answer.status).toBe(200);
    expect(later).toHaveLength(0);
    expect(await records(ree.id)).toHaveLength(1);

    answer = await publishRoute(ree.id, { isPublished: false });
    expect(answer.status).toBe(200);
    expect(await published(ree.id)).toBe(false);
    /* Publishing again checks again: the ticks were that publish's own. */
    answer = await publishRoute(ree.id, { isPublished: true, selfTestId: test.id });
    expect(answer.status).toBe(409);
    expect(await answer.json()).toMatchObject({ error: 'rights_required' });

    token = (await person()).sessionToken;
    expect((await publishRoute(ree.id, { isPublished: true, selfTestId: test.id })).status).toBe(404);
    token = undefined;
    expect((await publishRoute(ree.id, { isPublished: true, selfTestId: test.id })).status).toBe(401);
  });

  it('no longer publishes through setReePublished, which still unpublishes', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    await expect(setReePublished(userId, ree.id, true)).rejects.toMatchObject({ code: 'check_required' });
    await db().update(schema.ree).set({ isPublished: true }).where(eq(schema.ree.id, ree.id));
    expect(await setReePublished(userId, ree.id, true)).toMatchObject({ isPublished: true });
    expect(await setReePublished(userId, ree.id, false)).toMatchObject({ isPublished: false });
  });

  it('sends an MCP client to the web to publish, and still unpublishes', async () => {
    const owner = await person();
    const ree = await reeOf(owner.userId);
    const caller = { user: { id: owner.userId }, keyId: crypto.randomUUID(), canWrite: true } as unknown as Parameters<typeof publishReeTool>[0];
    await expect(publishReeTool(caller, { ree: ree.id })).rejects.toMatchObject({ code: 'invalid_input', details: { reason: 'publish_on_web', url: expect.stringContaining(`/rees/new?ree=${ree.id}&step=3`) } });
    expect(await published(ree.id)).toBe(false);
    await db().update(schema.ree).set({ isPublished: true }).where(eq(schema.ree.id, ree.id));
    expect(await publishReeTool(caller, { ree: ree.id, published: false })).toMatchObject({ is_published: false });
  });

  it('posts two of the sample questions when asked, skipping repeats', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId, { isPublished: true, sampleQuestions: ['How many days of annual leave?', ' How many days of annual leave? ', 'Is overtime paid at 1.5 times?', 'A third one?'] });
    const posted = await seedPublishPosts(userId, ree);
    expect(posted).toHaveLength(2);
    const rows = await db().select().from(schema.post).where(eq(schema.post.userId, userId));
    expect(rows.map((row) => row.question).sort()).toEqual(['How many days of annual leave?', 'Is overtime paid at 1.5 times?']);
  });

  it('skips a seed post that is refused or fails, and posts the next', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId, { isPublished: true, sampleQuestions: ['First sample?', 'Second sample?'] });
    vi.mocked(publishPost).mockResolvedValueOnce({ ok: false, error: 'daily_limit' } as Awaited<ReturnType<typeof publishPost>>);
    const posted = await seedPublishPosts(userId, ree);
    expect(posted).toHaveLength(1);
    expect((await db().select().from(schema.post).where(eq(schema.post.userId, userId))).map((row) => row.question)).toEqual(['Second sample?']);

    const again = await reeOf(userId, { isPublished: true, sampleQuestions: ['Third sample?', 'Fourth sample?'] });
    vi.mocked(publishPost).mockRejectedValueOnce(new Error('down'));
    expect(await seedPublishPosts(userId, again)).toHaveLength(1);
  });

  it('shows the console how often it went out despite a failed test, and the latest publish', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    await source(ree.id, { kind: 'page', source: 'https://console.gate.test/a' });
    const failed = await finished(ree.id, userId, false);
    const rights = { domains: ['console.gate.test'] };
    const administrator = await consoleAdministrator();
    const before = (await adminOverview(administrator)).forcedPublishes30;
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: failed.id, rights, force: true })).toMatchObject({ ok: true });
    /* The overview counts it among the forced publishes of 30 days. */
    expect((await adminOverview(administrator)).forcedPublishes30 - before).toBe(1);
    expect((await adminRee(administrator, ree.id))?.publishes).toMatchObject({ forced: 1, latest: { via: 'web', forced: true, passed: false, label: expect.stringMatching(/^QA-\d{4,}$/) } });
    await setReePublished(userId, ree.id, false);
    const passed = await finished(ree.id, userId, true);
    expect(await publishWithCheck(userId, ree.id, { ...web, selfTestId: passed.id, rights })).toMatchObject({ ok: true });
    expect((await adminRee(administrator, ree.id))?.publishes).toMatchObject({ forced: 1, latest: { forced: false, passed: true } });
    expect((await adminOverview(administrator)).forcedPublishes30 - before).toBe(1);
    expect((await adminRee(administrator, (await reeOf(userId)).id))?.publishes).toEqual({ forced: 0, latest: null });
  });
});
