/**
 * What 首页 shows of other people's content (lib/services/home.ts): the
 * counts are public Rees only, split by whose they are, and reused for an
 * hour; the wall is public questions and answers only, and something taken
 * off the site is off the wall on the next request, whatever was kept. The
 * preview under the box takes the question in a body, under the search
 * limits.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { freezeDateAtWindowStart, pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

const { db, schema } = await import('@/lib/infra/db');
const home = await import('@/lib/services/home');
const { HOME_COUNTS_TTL_MS, PREVIEW_PER_MINUTE } = await import('@/lib/domain/home');
const exploreService = await import('@/lib/services/explore');
const { forgetRateLimitSettings } = await import('@/lib/services/rate-limit-settings');
const { allowSearch } = await import('@/lib/services/explore');
const { EXPLORE_RATE_LIMIT } = await import('@/lib/constants');
const { forgetModelCache } = await import('@/lib/infra/ai/models');
const { POST: matches } = await import('@/app/api/home/matches/route');

type PostInsert = typeof schema.post.$inferInsert;
type AnswerInsert = typeof schema.postAnswer.$inferInsert;
type ReeInsert = typeof schema.ree.$inferInsert;

async function user(role: 'normal' | 'verified' | 'official' = 'normal') {
  const name = uniqueName('home');
  const [row] = await db().insert(schema.user).values({ name, email: `${name}@example.test`, provider: 'github', providerSubject: name, role }).returning();
  return row!.id;
}

async function ree(ownerId: string, values: Partial<ReeInsert> = {}) {
  const name = uniqueName('home');
  const [row] = await db().insert(schema.ree).values({ ownerId, name, slug: name, isPublic: true, isPublished: true, ...values }).returning();
  return row!.id;
}

/* Deleted at the end: one is pending, and other files' sweeps take every such post in the shared database. */
const made: string[] = [];

/** One answered public post in English, made as a person would have, changed by what a test gives. */
async function qa(reeId: string, over: { post?: Partial<PostInsert>; answer?: Partial<AnswerInsert> } = {}) {
  const question = over.post?.question ?? `What is the ${uniqueName('tide')} for?`;
  /* In the future, so these are the newest whatever else the database holds. */
  const publishedAt = new Date(Date.now() + 86_400_000);
  const [post] = await db()
    .insert(schema.post)
    .values({ userId: await user(), source: 'post', lang: 'en', status: 'published', publishedAt, answerState: 'done', ...over.post, question })
    .returning();
  made.push(post!.id);
  const [answer] = await db()
    .insert(schema.postAnswer)
    .values({
      postId: post!.id,
      reeId,
      state: 'answered',
      text: 'It is how the harbour tells the time of the next high water [2].',
      citations: [{ index: 2, knowledgeId: crypto.randomUUID(), title: 'Harbour notes', kind: 'text', locator: {}, excerpt: '' }] as unknown as AnswerInsert['citations'],
      answeredAt: publishedAt,
      ...over.answer,
    })
    .returning();
  return { postId: post!.id, answerId: answer!.id };
}

const shown = async (locale: 'zh' | 'en' = 'en') => (await home.homeWall(locale)).map((item) => item.postId);

let fake: FakeOpenAi;
let owner: string;

describeWithDb('首页', () => {
  beforeAll(async () => {
    fake = await startFakeOpenAi();
    pointModelsAt(fake.baseUrl);
    forgetModelCache();
    owner = await user();
  });
  afterAll(async () => {
    if (made.length) await db().delete(schema.post).where(inArray(schema.post.id, made));
    await fake?.close();
  });
  beforeEach(() => home.forgetHomeMemos());

  describe('the counts', () => {
    it('are public, published Rees that are neither taken down nor deleted, by whose they are', async () => {
      const before = await home.countPublicRees();
      const [normal, verified, official] = [await user(), await user('verified'), await user('official')];
      await ree(normal);
      await ree(verified);
      await ree(official);
      await ree(official);
      /* None of these count, official or not. */
      await ree(official, { isPublic: false, isPublished: false });
      await ree(normal, { isPublished: false });
      await ree(official, { isPublic: false, isPublished: false, moderatedAt: new Date() });
      await ree(normal, { isPublic: false, isPublished: false, deletedAt: new Date() });
      const after = await home.countPublicRees();
      expect({ official: after.official - before.official, shared: after.shared - before.shared, total: after.total - before.total }).toEqual({ official: 2, shared: 2, total: 4 });
    });

    it('are reused for up to an hour', async () => {
      const now = Date.now();
      const first = (await home.homeCounts(now))!;
      await ree(owner);
      expect(await home.homeCounts(now + HOME_COUNTS_TTL_MS - 1)).toEqual(first);
      expect((await home.homeCounts(now + HOME_COUNTS_TTL_MS))!.total).toBe(first.total + 1);
    });
  });

  describe('the wall', () => {
    it('shows a public question with its answer, its Ree and the source the answer cites -- and never who asked', async () => {
      const reeId = await ree(owner);
      const asker = await user();
      const [{ name }] = (await db().select({ name: schema.user.name }).from(schema.user).where(eq(schema.user.id, asker))) as [{ name: string }];
      const open = await qa(reeId, { post: { userId: asker } });
      const hidden = await qa(await ree(owner), { post: { userId: asker, anonymous: true } });
      const wall = await home.homeWall('en');
      const item = wall.find((entry) => entry.postId === open.postId)!;
      expect(item).toMatchObject({ ree: { id: reeId }, answer: 'It is how the harbour tells the time of the next high water.', source: { index: 2, title: 'Harbour notes' } });
      /* An anonymous post may be there, as it is in the feed; nobody's name or id is, on either. */
      expect(wall.map((entry) => entry.postId)).toContain(hidden.postId);
      expect(JSON.stringify(wall)).not.toContain(name);
      expect(JSON.stringify(wall)).not.toContain(asker);
    });

    it('never shows what the public cannot see, or what was not asked in public on the site', async () => {
      const key = uniqueName('key');
      const [apiKey] = await db().insert(schema.apiKey).values({ userId: owner, name: key, keyDigest: key, keyTail: 'tail' }).returning();
      const refused: [string, Parameters<typeof qa>[1], Partial<ReeInsert>?][] = [
        ['a private question', { post: { visibility: 'private' } }],
        ['an owner’s try', { post: { visibility: 'private', source: 'test' } }],
        ['an MCP question', { post: { visibility: 'private', source: 'api' } }],
        ['a public post made through an API key', { post: { apiKeyId: apiKey!.id } }],
        ['RE0’s own example', { post: { source: 'seed', userId: null } }],
        ['a share page visitor’s question', { post: { source: 'visitor', userId: null } }],
        ['a copied conversation', { post: { source: 'conversation' } }],
        ['one waiting for review', { post: { status: 'pending', publishedAt: null } }],
        ['a rejected one', { post: { status: 'rejected' } }],
        ['one an administrator took down', { post: { status: 'hidden', hiddenBy: 'admin' } }],
        ['one taken down after reports', { post: { status: 'hidden', hiddenBy: 'reports' } }],
        ['one in the trash', { post: { deletedAt: new Date() } }],
        ['one quoting something taken down', { post: { quoteReviewAt: new Date() } }],
        ['a hidden answer', { answer: { hiddenBy: 'owner' } }],
        ['an answer still being written', { answer: { state: 'answering' } }],
        ['an answer that does not cover it', { answer: { uncovered: true } }],
        ['an answer with no source', { answer: { citations: [] } }],
        ['an answer whose opening cites nothing', { answer: { text: 'It is how the harbour tells the time.' } }],
        ['a private Ree', {}, { isPublic: false, isPublished: false }],
        ['an unpublished Ree', {}, { isPublished: false }],
        ['a Ree taken down', {}, { isPublic: false, isPublished: false, moderatedAt: new Date() }],
        ['a deleted Ree', {}, { isPublic: false, isPublished: false, deletedAt: new Date() }],
      ];
      const ids = new Map<string, string>();
      for (const [what, over, values] of refused) ids.set((await qa(await ree(owner, values), over)).postId, what);
      const fine = await qa(await ree(owner));
      const wall = await shown();
      expect(wall).toContain(fine.postId);
      expect(wall.filter((id) => ids.has(id)).map((id) => ids.get(id))).toEqual([]);
    });

    it('drops something the moment it is taken off the site, though which answers to show is kept', async () => {
      const changes: [string, (made: { postId: string; answerId: string; reeId: string }) => Promise<unknown>][] = [
        ['trashed', ({ postId }) => db().update(schema.post).set({ deletedAt: new Date() }).where(eq(schema.post.id, postId))],
        ['taken down', ({ postId }) => db().update(schema.post).set({ status: 'hidden', hiddenBy: 'admin' }).where(eq(schema.post.id, postId))],
        ['made private', ({ postId }) => db().update(schema.post).set({ visibility: 'private' }).where(eq(schema.post.id, postId))],
        ['its answer hidden', ({ answerId }) => db().update(schema.postAnswer).set({ hiddenBy: 'reports' }).where(eq(schema.postAnswer.id, answerId))],
        ['its Ree made private', ({ reeId }) => db().update(schema.ree).set({ isPublic: false, isPublished: false }).where(eq(schema.ree.id, reeId))],
        ['deleted', ({ postId }) => db().delete(schema.post).where(eq(schema.post.id, postId))],
      ];
      const made = [];
      for (const [what, change] of changes) {
        const reeId = await ree(owner);
        made.push({ what, change, reeId, ...(await qa(reeId)) });
      }
      const before = await shown();
      for (const entry of made) expect(before, entry.what).toContain(entry.postId);
      for (const entry of made) {
        await entry.change(entry);
        /* No `forgetHomeMemos`: the kept choice still names it. */
        expect(await shown(), entry.what).not.toContain(entry.postId);
      }
    });

    it('is in the page’s language by its words, not by its author’s account', async () => {
      const zh = await qa(await ree(owner), { post: { lang: 'en', question: `潮汐表怎么看，${uniqueName('ce')}？` }, answer: { text: '先看日期，再看对应的高潮时间 [2]。' } });
      const en = await qa(await ree(owner), { post: { lang: 'zh' } });
      const mixed = await qa(await ree(owner), { answer: { text: '先看日期，再看对应的高潮时间 [2]。' } });
      const [english, chinese] = [await shown('en'), await shown('zh')];
      expect(english).toContain(en.postId);
      expect(english).not.toContain(zh.postId);
      expect(chinese).toContain(zh.postId);
      expect(chinese).not.toContain(en.postId);
      expect([...english, ...chinese]).not.toContain(mixed.postId);
    });
  });

  describe('POST /api/home/matches', () => {
    const ask = (body: unknown, headers: Record<string, string> = {}) =>
      matches(new NextRequest('http://localhost:3000/api/home/matches', { method: 'POST', body: JSON.stringify(body), headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...headers } }));

    it('refuses another site and an empty question, and is never stored', async () => {
      expect((await ask({ q: 'tides' }, { origin: 'https://elsewhere.test' })).status).toBe(403);
      expect((await ask({ q: '   ' })).status).toBe(400);
      const response = await ask({ q: 'When is the next high water?' });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const body = (await response.json()) as { total: number; items: unknown[] };
      expect(body.items.length).toBeLessThanOrEqual(3);
      expect(body.total).toBeGreaterThanOrEqual(body.items.length);
    });

    describe('limits', () => {
      const ip = () => `198.51.100.${Math.floor(Math.random() * 250)}:${uniqueName('ip')}`;
      const hits = async (key: string) => (await db().select({ hits: schema.rateBucket.hits }).from(schema.rateBucket).where(eq(schema.rateBucket.key, key)))[0]?.hits ?? 0;
      beforeEach(() => {
        freezeDateAtWindowStart();
      });
      afterEach(async () => {
        vi.useRealTimers();
        await db().delete(schema.limitCeilingSetting).where(eq(schema.limitCeilingSetting.key, 'exploreQuestions'));
        forgetRateLimitSettings();
      });
      const override = async (value: number) => {
        await db().insert(schema.limitCeilingSetting).values({ key: 'exploreQuestions', value }).onConflictDoUpdate({ target: schema.limitCeilingSetting.key, set: { value } });
        forgetRateLimitSettings();
      };

      it('previews have their own, checked first: past it nothing is searched and the search limit is untouched', async () => {
        const from = ip();
        const searched = vi.spyOn(exploreService, 'explore');
        for (let n = 0; n < PREVIEW_PER_MINUTE; n += 1) expect((await ask({ q: `tide ${n}` }, { 'x-forwarded-for': from })).status).toBe(200);
        /* Each one counted as a search too. */
        expect(await hits(`explore:ip:${from}`)).toBe(PREVIEW_PER_MINUTE);
        for (let n = 0; n < 5; n += 1) {
          const refused = await ask({ q: 'one more' }, { 'x-forwarded-for': from });
          expect([refused.status, await refused.json()]).toEqual([429, { error: 'preview_limited' }]);
        }
        expect(await hits(`explore:ip:${from}`)).toBe(PREVIEW_PER_MINUTE);
        expect(searched).toHaveBeenCalledTimes(PREVIEW_PER_MINUTE);
        searched.mockRestore();
        /* The rest of the minute's searches are still there, and no more than before. */
        for (let n = PREVIEW_PER_MINUTE; n < EXPLORE_RATE_LIMIT.perIp; n += 1) expect(await allowSearch({ ip: from, userId: null })).toBe(true);
        expect(await allowSearch({ ip: from, userId: null })).toBe(false);
      });

      it('an allowed preview is still refused once the searches are used up', async () => {
        const from = ip();
        for (let n = 0; n < EXPLORE_RATE_LIMIT.perIp; n += 1) await allowSearch({ ip: from, userId: null });
        const refused = await ask({ q: 'When is the next high water?' }, { 'x-forwarded-for': from });
        expect([refused.status, await refused.json()]).toEqual([429, { error: 'rate_limited' }]);
      });

      it('count per address and per account, and one that is full leaves the other alone', async () => {
        const [shared, account] = [ip(), await user()];
        for (let n = 0; n < PREVIEW_PER_MINUTE; n += 1) expect(await home.allowPreview({ ip: ip(), userId: account })).toBe('ok');
        expect(await home.allowPreview({ ip: shared, userId: account })).toBe('preview_limited');
        for (let n = 0; n < PREVIEW_PER_MINUTE; n += 1) expect(await home.allowPreview({ ip: shared, userId: null })).toBe('ok');
        expect(await home.allowPreview({ ip: shared, userId: await user() })).toBe('preview_limited');
      });

      it('follow the console’s search limit: a third of a lower one, none of a tiny one, never more than before of a higher one', async () => {
        for (const [set, previews] of [[12, 4], [2, 0], [600, PREVIEW_PER_MINUTE]] as const) {
          await override(set);
          const from = ip();
          const outcomes = [];
          for (let n = 0; n <= previews; n += 1) outcomes.push(await home.allowPreview({ ip: from, userId: null }));
          expect(outcomes, String(set)).toEqual([...Array<string>(previews).fill('ok'), 'preview_limited']);
          expect(await hits(`explore:ip:${from}`)).toBe(previews);
        }
      });
    });
  });
});
