/**
 * The publish check's data (docs/design/self-test.md §2, §7, §8): the
 * migration and its two policy rows, the tables' own rules, the self-test
 * fee as a pair of entries, and the static check -- uploads apart from the
 * web, the web by policy, readiness, blockers and the latest self-test.
 */
import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { GET as getPublishCheck } from '@/app/api/rees/[id]/publish-check/route';
import { SESSION_COOKIE } from '@/lib/http/cookies';
import { db, schema } from '@/lib/infra/db';
import { createSession } from '@/lib/services/auth';
import { addGrant, balanceOf, InsufficientCredits } from '@/lib/services/credits';
import { listEntries } from '@/lib/services/billing';
import { createApiKey, revokeApiKey } from '@/lib/services/api-keys';
import { earnedBalance } from '@/lib/services/earned';
import { addKnowledge } from '@/lib/services/knowledge';
import { chargeSelfTestFee, holdSelfTestFee, refundSelfTestFee } from '@/lib/services/self-test-ledger';
import { publishCheck } from '@/lib/services/publish-check';
import { takeSnapshot } from '@/lib/services/bounty-snapshot';
import { SELF_TEST_FEE } from '@/lib/domain/self-test';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

/* The signed-in visitor of a route call. */
let token: string | undefined;
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === SESSION_COOKIE && token ? { value: token } : undefined) }),
}));

async function signIn(prefix = 'st') {
  const subject = uniqueName(prefix);
  const { userId, sessionToken } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'S', avatarUrl: null }, 'en', '/');
  return { userId, sessionToken };
}

async function person(prefix = 'st') {
  return (await signIn(prefix)).userId;
}

/* A chunk of a fetched source, read from `url` -- where the page finally came from, after any redirect. */
async function readFrom(knowledgeId: string, reeId: string, ...urls: string[]) {
  await db().insert(schema.chunk).values(urls.map((url, ordinal) => ({ knowledgeId, reeId, ordinal, content: `Text read from ${url}`, locator: { url } })));
}

async function reeOf(ownerId: string, changes: Partial<typeof schema.ree.$inferInsert> = {}) {
  const [ree] = await db()
    .insert(schema.ree)
    .values({ ownerId, name: 'Singapore Employment Law Q&A', slug: uniqueName('stree'), isPublic: true, systemPrompt: 'Answer from the sources.', sampleQuestions: ['How many days of leave?', 'How is overtime paid?', 'Is notice needed?'], ...changes })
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

async function aTest(reeId: string, userId: string, changes: Partial<typeof schema.reeSelfTest.$inferInsert> = {}) {
  const [ree] = await db().select().from(schema.ree).where(eq(schema.ree.id, reeId));
  const [test] = await db()
    .insert(schema.reeSelfTest)
    .values({ reeId, userId, seed: 7, lang: 'en', snapshot: await takeSnapshot(db(), reeId, ree!.systemPrompt), feeCredits: SELF_TEST_FEE, ...changes })
    .returning();
  return test!;
}

async function entriesFor(refId: string) {
  return db().select().from(schema.creditEntry).where(eq(schema.creditEntry.refId, refId)).orderBy(schema.creditEntry.createdAt, schema.creditEntry.delta);
}

describeWithDb('the self-test migration', () => {
  it('migrates again over existing rows without a change, one statement at a time', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    await aTest(ree.id, owner);
    const text = readFileSync(join(process.cwd(), 'db/migrations/0107_self_test.sql'), 'utf8');
    for (const statement of text.split('--> statement-breakpoint')) {
      const code = statement.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n').trim();
      if (code) await db().execute(sql.raw(code));
    }
    expect(await db().select().from(schema.reeSelfTest).where(eq(schema.reeSelfTest.reeId, ree.id))).toHaveLength(1);
  });

  it('seeds the two policy rules', async () => {
    const rows = await db().select().from(schema.sourcePolicy);
    expect(rows.find((row) => row.domain === 'mas.gov.sg')).toMatchObject({ rule: 'deny' });
    expect(rows.find((row) => row.domain === 'sso.agc.gov.sg')).toMatchObject({ rule: 'attribution', creditNames: ['Singapore Statutes Online', 'sso.agc.gov.sg'] });
  });

  it('keeps policy rows lower-case without www, and an attribution rule with a credit name', async () => {
    await expect(db().insert(schema.sourcePolicy).values({ domain: 'WWW.Example.test', rule: 'deny' })).rejects.toThrow();
    await expect(db().insert(schema.sourcePolicy).values({ domain: uniqueName('www.x').toLowerCase(), rule: 'deny' })).rejects.toThrow();
    await expect(db().insert(schema.sourcePolicy).values({ domain: `${uniqueName('a').toLowerCase()}.test`, rule: 'attribution' })).rejects.toThrow();
    await expect(db().insert(schema.sourcePolicy).values({ domain: `${uniqueName('a').toLowerCase()}.test`, rule: 'maybe' as never })).rejects.toThrow();
    /* No leading, trailing or doubled dot: such a row would never match a host. */
    for (const domain of ['.mas.gov.sg', 'mas.gov.sg.', 'mas..gov.sg', '.']) await expect(db().insert(schema.sourcePolicy).values({ domain, rule: 'deny' })).rejects.toThrow();
  });

  it('keeps a key only on what came in over MCP', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    const { key } = await createApiKey(owner, { name: 'Claude Code', canWrite: true });
    await expect(aTest(ree.id, owner, { status: 'failed', passed: false, via: 'web', apiKeyId: key.id })).rejects.toThrow();
    const test = await aTest(ree.id, owner, { status: 'failed', passed: false, via: 'mcp', apiKeyId: key.id });
    const base = { reeId: ree.id, userId: owner, selfTestId: test.id, selfTestPassed: false };
    await expect(db().insert(schema.reePublishCheck).values({ ...base, via: 'web', apiKeyId: key.id })).rejects.toThrow();
    await db().insert(schema.reePublishCheck).values({ ...base, via: 'mcp', apiKeyId: key.id });
    await db().insert(schema.reePublishCheck).values({ ...base, via: 'web' });
  });

  it('numbers self-tests and lets a Ree run one at a time', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    const first = await aTest(ree.id, owner);
    await expect(aTest(ree.id, owner)).rejects.toThrow();
    await db().update(schema.reeSelfTest).set({ status: 'passed', passed: true }).where(eq(schema.reeSelfTest.id, first.id));
    const second = await aTest(ree.id, owner);
    expect(second.number).toBeGreaterThan(first.number);
  });

  it('keeps a test’s verdict and error code in step with its status', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    await expect(aTest(ree.id, owner, { status: 'passed' })).rejects.toThrow();
    await expect(aTest(ree.id, owner, { status: 'failed', passed: true })).rejects.toThrow();
    await expect(aTest(ree.id, owner, { status: 'error' })).rejects.toThrow();
    await expect(aTest(ree.id, owner, { status: 'queued', errorCode: 'timeout' })).rejects.toThrow();
    await expect(aTest(ree.id, owner, { status: 'error', errorCode: 'whatever' as never })).rejects.toThrow();
    await aTest(ree.id, owner, { status: 'error', errorCode: 'timeout' });
    await aTest(ree.id, owner, { status: 'failed', passed: false });
  });

  it('records a forced publish only for a failed test, and the uploads’ tick only with uploads', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    const test = await aTest(ree.id, owner, { status: 'passed', passed: true });
    const base = { reeId: ree.id, userId: owner, selfTestId: test.id };
    await expect(db().insert(schema.reePublishCheck).values({ ...base, selfTestPassed: true, forced: true })).rejects.toThrow();
    await expect(db().insert(schema.reePublishCheck).values({ ...base, selfTestPassed: true, uploadRights: true })).rejects.toThrow();
    await expect(db().insert(schema.reePublishCheck).values({ ...base, selfTestPassed: true, uploads: [{ id: randomUUID(), title: 'a.pdf', kind: 'document', viaKey: null }] })).rejects.toThrow();
    await expect(
      db().insert(schema.reePublishCheck).values({ ...base, selfTestPassed: true, uploadRights: false, uploads: [{ id: randomUUID(), title: 'a.pdf', kind: 'document', viaKey: null }] }),
    ).rejects.toThrow();
    await db().insert(schema.reePublishCheck).values({ ...base, selfTestPassed: false, forced: true });
    await db().insert(schema.reePublishCheck).values({ ...base, selfTestPassed: true, uploadRights: true, uploads: [{ id: randomUUID(), title: 'a.pdf', kind: 'document', viaKey: null }] });
  });
});

describeWithDb('the self-test fee', () => {
  it('is held from spendable credits, then charged whole: a pair of entries, named after the Ree, counted as spent', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: 500, reason: 'admin_adjust', refId: userId }));
    const before = await balanceOf(db(), userId);
    const spentBefore = (await listEntries(userId, { activity: 'all', page: 1, size: 20 })).summary.spend;
    const testId = randomUUID();
    const holdId = await db().transaction((tx) => holdSelfTestFee(tx, { userId, testId, reeId: ree.id, reeName: ree.name, fee: SELF_TEST_FEE }));
    expect(await balanceOf(db(), userId)).toBe(before - SELF_TEST_FEE);
    /* A test holds its fee once. */
    await expect(db().transaction((tx) => holdSelfTestFee(tx, { userId, testId, reeId: ree.id, reeName: ree.name, fee: SELF_TEST_FEE }))).rejects.toThrow();
    const hold = { holdId, testId, reeId: ree.id, reeName: ree.name };
    expect(await db().transaction((tx) => chargeSelfTestFee(tx, hold))).toBe(SELF_TEST_FEE);
    expect(await db().transaction((tx) => chargeSelfTestFee(tx, hold))).toBeNull();
    const rows = await entriesFor(testId);
    expect(rows.map((row) => [row.reason, row.delta])).toEqual([
      ['self_test_hold', -SELF_TEST_FEE],
      ['self_test_fee', 0],
    ]);
    expect(rows[1]!.note).toBe(`${ree.name} · charged 220 of 220`);
    expect(rows.every((row) => row.reeId === ree.id)).toBe(true);
    expect((await listEntries(userId, { activity: 'all', page: 1, size: 20 })).summary.spend).toBe(spentBefore + SELF_TEST_FEE);
    /* The fee moved nothing at settlement, so the list shows the hold's row as the charge, not a row of 0. */
    const spend = (await listEntries(userId, { activity: 'spend', page: 1, size: 20 })).items;
    expect(spend.some((entry) => entry.reason === 'self_test_fee')).toBe(false);
    expect(spend.find((entry) => entry.reason === 'self_test_hold')).toMatchObject({ delta: -SELF_TEST_FEE, settled: { reason: 'self_test_fee', charged: SELF_TEST_FEE } });
    /* Not an answer: nothing is written as a question's base fee. */
    expect(await db().select().from(schema.creditEntry).where(and(eq(schema.creditEntry.reeId, ree.id), eq(schema.creditEntry.reason, 'query_base')))).toHaveLength(0);
  });

  it('comes back whole when re0 could not finish the test', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: 300, reason: 'admin_adjust', refId: userId }));
    const before = await balanceOf(db(), userId);
    const testId = randomUUID();
    const holdId = await db().transaction((tx) => holdSelfTestFee(tx, { userId, testId, reeId: ree.id, reeName: ree.name, fee: SELF_TEST_FEE }));
    const hold = { holdId, testId, reeId: ree.id, reeName: ree.name };
    expect(await db().transaction((tx) => refundSelfTestFee(tx, hold))).toBe(SELF_TEST_FEE);
    expect(await db().transaction((tx) => refundSelfTestFee(tx, hold))).toBeNull();
    expect(await db().transaction((tx) => chargeSelfTestFee(tx, hold))).toBeNull();
    expect(await balanceOf(db(), userId)).toBe(before);
    expect((await entriesFor(testId)).map((row) => [row.reason, row.delta])).toEqual([
      ['self_test_hold', -SELF_TEST_FEE],
      ['self_test_refund', SELF_TEST_FEE],
    ]);
  });

  it('never spends earned credits', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    await db().transaction((tx) => addGrant(tx, { userId, source: 'earned', amount: 1_000, reason: 'query_fee_earned', refId: randomUUID(), reeId: ree.id, withdrawableAt: new Date() }));
    const earned = (await earnedBalance(db(), userId)).total;
    expect(earned).toBe(1_000);
    /* Earned credits alone cannot pay for it. */
    const spendable = await balanceOf(db(), userId);
    await expect(db().transaction((tx) => holdSelfTestFee(tx, { userId, testId: randomUUID(), reeId: ree.id, reeName: ree.name, fee: spendable + 1 }))).rejects.toBeInstanceOf(InsufficientCredits);
    await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: 300, reason: 'admin_adjust', refId: userId }));
    const testId = randomUUID();
    const holdId = await db().transaction((tx) => holdSelfTestFee(tx, { userId, testId, reeId: ree.id, reeName: ree.name, fee: SELF_TEST_FEE }));
    await db().transaction((tx) => chargeSelfTestFee(tx, { holdId, testId, reeId: ree.id, reeName: ree.name }));
    expect((await earnedBalance(db(), userId)).total).toBe(earned);
  });

  it('touches only the test’s own hold, and holds nothing when the balance is short', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: 300, reason: 'admin_adjust', refId: userId }));
    const testId = randomUUID();
    const holdId = await db().transaction((tx) => holdSelfTestFee(tx, { userId, testId, reeId: ree.id, reeName: ree.name, fee: SELF_TEST_FEE }));
    await expect(db().transaction((tx) => chargeSelfTestFee(tx, { holdId, testId: randomUUID(), reeId: ree.id, reeName: ree.name }))).rejects.toThrow();
    const short = randomUUID();
    const balance = await balanceOf(db(), userId);
    await expect(db().transaction((tx) => holdSelfTestFee(tx, { userId, testId: short, reeId: ree.id, reeName: ree.name, fee: balance + 1 }))).rejects.toBeInstanceOf(InsufficientCredits);
    expect(await entriesFor(short)).toHaveLength(0);
  });
});

describeWithDb('the static check', () => {
  it('is the owner’s alone', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    expect(await publishCheck(db(), await person(), ree.id)).toBeNull();
    expect(await publishCheck(db(), owner, 'not-a-uuid')).toBeNull();
    await db().update(schema.ree).set({ deletedAt: new Date(), isPublic: false }).where(eq(schema.ree.id, ree.id));
    expect(await publishCheck(db(), owner, ree.id)).toBeNull();
  });

  it('lists uploads apart from the web, the web by policy, and leaves the trash out', async () => {
    const owner = await person();
    const ree = await reeOf(owner, { description: 'Statutes from Singapore Statutes Online.' });
    const { key } = await createApiKey(owner, { name: 'Claude Code', canWrite: true });
    const pdf = await source(ree.id, { kind: 'document', title: 'Employment contract template.pdf', source: 'u/x.pdf', fileSize: 2_400_000 });
    const pasted = await source(ree.id, { kind: 'text', title: 'Our overtime policy' });
    const viaMcp = await source(ree.id, { kind: 'text', title: 'Notes from MCP', addedViaKey: key.id });
    const denied = await source(ree.id, { kind: 'page', source: 'https://www.mas.gov.sg/regulation/guidelines/fit-and-proper' });
    const credited = await source(ree.id, { kind: 'page', source: 'https://sso.agc.gov.sg/Act/EmA1968' });
    const mom1 = await source(ree.id, { kind: 'page', source: 'https://www.mom.gov.sg/employment-practices/leave/annual-leave' });
    const mom2 = await source(ree.id, { kind: 'site', source: 'https://www.mom.gov.sg/employment-practices', enabled: false });
    const repo = await source(ree.id, { kind: 'github', source: 'https://github.com/example/handbook', status: 'processing', content: null });
    await source(ree.id, { kind: 'page', source: 'https://www.mom.gov.sg/trashed', deletedAt: new Date() });

    const check = (await publishCheck(db(), owner, ree.id))!;
    expect(check.uploads.map((group) => [group.by, group.items.map((item) => item.id)])).toEqual([
      [{ kind: 'you' }, [pdf, pasted]],
      [{ kind: 'key', id: key.id, name: 'Claude Code', revoked: false }, [viaMcp]],
    ]);
    expect(check.uploads[0]!.items[0]).toMatchObject({ kind: 'document', url: null, fileSize: 2_400_000 });
    expect(check.web.deny.map((group) => [group.domain, group.items.map((item) => item.id)])).toEqual([['mas.gov.sg', [denied]]]);
    expect(check.web.attribution.map((group) => [group.domain, group.credited, group.items.map((item) => item.id)])).toEqual([['sso.agc.gov.sg', true, [credited]]]);
    expect(check.web.unverified.map((group) => [group.domain, group.items.map((item) => item.id)])).toEqual([
      ['www.mom.gov.sg', [mom1, mom2]],
      ['github.com', [repo]],
    ]);
    expect(check.readiness).toMatchObject({ total: 8, ready: 7, processing: 1, failed: 0, paused: 1, sampleQuestions: 3, hasIntro: true });
    expect(check.findings).toMatchObject({ deniedSources: 1, uploads: 3, unverifiedDomains: ['www.mom.gov.sg', 'github.com'], uncredited: [], processing: 1, ready: 6, selfTest: 'none' });
    expect(check.blockers.map((blocker) => blocker.code)).toEqual(['denied_sources', 'upload_rights', 'domain_rights', 'sources_processing', 'self_test_required']);
    expect(check.fee).toBe(220);
    expect(check.seedPosts).toEqual({ dailyLimit: expect.any(Number), maxCredits: 100 });
    expect(check.selfTest).toBeNull();
    expect(check.readyToPublish).toBe(false);
  });

  it('files a source under every host its text came from', async () => {
    const owner = await person();
    const ree = await reeOf(owner, { description: 'Employment law.' });
    /* A short link that landed on a denied site is denied, and nothing asks for a tick on the short link. */
    const short = await source(ree.id, { kind: 'page', source: 'https://go.example/mas' });
    await readFrom(short, ree.id, 'https://www.mas.gov.sg/regulation/guidelines');
    /* The bare host goes in the same group: groups go by the domain the policy names, whichever of its hosts a source came from. */
    const bare = await source(ree.id, { kind: 'page', source: 'https://mas.gov.sg/news' });
    /* A site whose entry moved to a credited host: credited there, ticked for its own host. */
    const site = await source(ree.id, { kind: 'site', source: 'https://laws.example/' });
    await readFrom(site, ree.id, 'https://sso.agc.gov.sg/Act/EmA1968', 'https://sso.agc.gov.sg/Act/EmA1968#pr2', 'https://laws.example/about');
    /* One host, however its addresses are spelled. */
    const spellings = [];
    for (const url of ['http://a.example/x', 'https://A.example:8443/y', 'https://a.example./z', 'https://www.a.example/w']) spellings.push(await source(ree.id, { kind: 'page', source: url }));
    /* An archive copy and an IP address are judged as themselves. */
    const archived = await source(ree.id, { kind: 'page', source: 'https://web.archive.org/web/2024/https://www.mas.gov.sg/' });
    await readFrom(archived, ree.id, 'https://web.archive.org/web/20240101000000/https://www.mas.gov.sg/');
    const ip = await source(ree.id, { kind: 'page', source: 'http://203.0.113.5/notes' });

    const check = (await publishCheck(db(), owner, ree.id))!;
    expect(check.web.deny.map((group) => [group.domain, group.items.map((item) => item.id)])).toEqual([['mas.gov.sg', [short, bare]]]);
    expect(check.web.attribution.map((group) => [group.domain, group.credited, group.items.map((item) => item.id)])).toEqual([['sso.agc.gov.sg', false, [site]]]);
    expect(check.web.unverified.map((group) => [group.domain, group.items.map((item) => item.id)])).toEqual([
      ['laws.example', [site]],
      ['a.example', spellings],
      ['web.archive.org', [archived]],
      ['203.0.113.5', [ip]],
    ]);
    expect(check.findings).toMatchObject({ deniedSources: 2, unverifiedDomains: ['laws.example', 'a.example', 'web.archive.org', '203.0.113.5'], uncredited: ['Singapore Statutes Online'] });
    expect(check.blockers.map((blocker) => blocker.code)).toEqual(['denied_sources', 'domain_rights', 'attribution_missing', 'self_test_required']);
  });

  it('counts a source as allowed only when every host it came from is', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    const domain = `${uniqueName('open').toLowerCase()}.example`;
    await db().insert(schema.sourcePolicy).values({ domain, rule: 'allow', reason: 'Open licence.' });
    await source(ree.id, { kind: 'page', source: `https://${domain}/a` });
    const moved = await source(ree.id, { kind: 'page', source: `https://docs.${domain}/b` });
    await readFrom(moved, ree.id, 'https://elsewhere.example/b');
    const check = (await publishCheck(db(), owner, ree.id))!;
    expect(check.web.allowed).toBe(1);
    expect(check.web.unverified.map((group) => [group.domain, group.items.map((item) => item.id)])).toEqual([['elsewhere.example', [moved]]]);
  });

  it('groups uploads by the key that added them, not its name, and keeps a revoked key’s group', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    const { key: first } = await createApiKey(owner, { name: 'Agent', canWrite: true });
    const { key: second } = await createApiKey(owner, { name: 'Agent', canWrite: true });
    const a = await source(ree.id, { kind: 'text', title: 'A', addedViaKey: first.id });
    const b = await source(ree.id, { kind: 'text', title: 'B', addedViaKey: second.id });
    const mine = await source(ree.id, { kind: 'text', title: 'C' });
    expect(await revokeApiKey(owner, first.id)).toBe(true);
    const check = (await publishCheck(db(), owner, ree.id))!;
    expect(check.uploads.map((group) => [group.by, group.items.map((item) => item.id)])).toEqual([
      [{ kind: 'you' }, [mine]],
      [{ kind: 'key', id: first.id, name: 'Agent', revoked: true }, [a]],
      [{ kind: 'key', id: second.id, name: 'Agent', revoked: false }, [b]],
    ]);
  });

  it('reads the same inside a transaction', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    await source(ree.id, { kind: 'page', source: 'https://www.mom.gov.sg/leave' });
    await source(ree.id, { kind: 'text', title: 'Notes' });
    const outside = await publishCheck(db(), owner, ree.id);
    const inside = await db().transaction((tx) => publishCheck(tx, owner, ree.id));
    expect(inside).toEqual(outside);
  });

  it('is served to the owner only, over the API', async () => {
    const { userId: owner, sessionToken } = await signIn();
    const { sessionToken: stranger } = await signIn();
    const ree = await reeOf(owner);
    await source(ree.id, { kind: 'text', title: 'Notes' });
    const call = () => getPublishCheck(new NextRequest(`http://localhost:3000/api/rees/${ree.id}/publish-check`), { params: Promise.resolve({ id: ree.id }) });
    token = undefined;
    expect((await call()).status).toBe(401);
    token = stranger;
    expect((await call()).status).toBe(404);
    token = sessionToken;
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ree: { id: ree.id }, findings: { uploads: 1, selfTest: 'none' }, readyToPublish: false });
    token = undefined;
  });

  it('asks for credit in the intro of an attribution source', async () => {
    const owner = await person();
    const ree = await reeOf(owner, { description: 'Employment law.' });
    await source(ree.id, { kind: 'page', source: 'https://sso.agc.gov.sg/Act/EmA1968' });
    const check = (await publishCheck(db(), owner, ree.id))!;
    expect(check.web.attribution[0]).toMatchObject({ credited: false, creditNames: ['Singapore Statutes Online', 'sso.agc.gov.sg'] });
    expect(check.blockers).toEqual([{ code: 'attribution_missing', names: ['Singapore Statutes Online'] }, { code: 'self_test_required' }]);
  });

  it('records the key an MCP client added a source with', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    await db().transaction((tx) => addGrant(tx, { userId: owner, source: 'pack', amount: 100, reason: 'admin_adjust', refId: owner }));
    const { key } = await createApiKey(owner, { name: 'Codex', canWrite: true });
    const id = await addKnowledge(owner, ree, { kind: 'text', title: 'From an agent', content: 'Some text.' }, { viaKeyId: key.id });
    const web = await addKnowledge(owner, ree, { kind: 'text', title: 'From the web', content: 'Other text.' });
    const rows = await db().select({ id: schema.knowledge.id, via: schema.knowledge.addedViaKey }).from(schema.knowledge).where(eq(schema.knowledge.reeId, ree.id));
    expect(Object.fromEntries(rows.map((row) => [row.id, row.via]))).toEqual({ [id]: key.id, [web]: null });
  });

  it('shows the latest self-test, and whether it still holds', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    const a = await source(ree.id, { kind: 'text', title: 'A' });
    const running = await aTest(ree.id, owner);
    let check = (await publishCheck(db(), owner, ree.id))!;
    expect(check.findings.selfTest).toBe('running');
    expect(check.selfTest).toMatchObject({ id: running.id, status: 'queued', validity: 'unfinished' });
    expect(check.selfTest!.label).toMatch(/^QA-\d{4,}$/);

    await db().update(schema.reeSelfTest).set({ status: 'failed', passed: false, answerPassed: 3, declinePassed: 1, finishedAt: new Date() }).where(eq(schema.reeSelfTest.id, running.id));
    await db().insert(schema.reeSelfTestItem).values([
      { testId: running.id, position: 1, kind: 'answer', question: 'Q1', state: 'graded', answer: 'A1 [1]', citations: [{ n: 1, chunkId: randomUUID(), knowledgeId: a, title: 'A' }], checks: { answered: true, citationsMatch: true, withinSources: true }, passed: true },
      { testId: running.id, position: 2, kind: 'decline', question: 'Q2', state: 'graded', answer: 'Answered anyway', checks: { declined: false }, passed: false, reason: 'Answered beyond its knowledge.' },
    ]);
    check = (await publishCheck(db(), owner, ree.id))!;
    expect(check.findings.selfTest).toBe('failed');
    /* A failed test blocks nothing; the pasted source still wants its tick, which comes with the publish. */
    expect(check.blockers).toEqual([{ code: 'upload_rights' }]);
    expect(check.readyToPublish).toBe(true);
    expect(check.selfTest!.items.map((item) => [item.position, item.passed, item.reason])).toEqual([
      [1, true, null],
      [2, false, 'Answered beyond its knowledge.'],
    ]);

    /* A later test that re0 could not finish leaves the finished one to rest on. */
    const errored = await aTest(ree.id, owner, { status: 'error', errorCode: 'grade_failed' });
    check = (await publishCheck(db(), owner, ree.id))!;
    expect(check.selfTest!.id).toBe(errored.id);
    expect(check.usableSelfTest!.id).toBe(running.id);
    expect(check.findings.selfTest).toBe('failed');
    expect(check.runsToday).toBe(1);

    /* However many errored since. */
    for (let i = 0; i < 11; i += 1) await aTest(ree.id, owner, { status: 'error', errorCode: 'generation_failed' });
    check = (await publishCheck(db(), owner, ree.id))!;
    expect(check.usableSelfTest!.id).toBe(running.id);
    expect(check.findings.selfTest).toBe('failed');

    /* Rewriting the cited source makes it stale. */
    await db().update(schema.knowledge).set({ content: 'Rewritten' }).where(eq(schema.knowledge.id, a));
    check = (await publishCheck(db(), owner, ree.id))!;
    expect(check.usableSelfTest!.validity).toBe('knowledge_changed');
    expect(check.blockers).toEqual([{ code: 'upload_rights' }, { code: 'self_test_stale' }]);
    expect(check.readyToPublish).toBe(false);
  });
});
