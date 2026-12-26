/**
 * IndexNow against the real database (lib/infra/indexnow.ts): which
 * addresses a post's or a Ree's change submits, by the sitemap's rules --
 * the post's content-language page, the question's primary and never its
 * duplicate, the Ree's canonical page -- through the services' own hooks,
 * to a transport that sends nothing. And that without a key the hooks
 * do nothing at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { publishForTest } from '../fixtures/publish';
import { answeredExampleFor } from '../fixtures/ree-example';
import { consoleAdministrator } from '../fixtures/console-administrator';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const rees = await import('@/lib/services/rees');
const posts = await import('@/lib/services/posts');
const { takeDownRee, restoreRee } = await import('@/lib/services/admin-rees');
const { reeIndexUrls } = await import('@/lib/services/ree-indexing');
const { db, schema } = await import('@/lib/infra/db');
const { newReeDraft } = await import('@/lib/domain/ree');
const { flushIndexNow, setIndexNowTransport } = await import('@/lib/infra/indexnow');
const { parseSitemapId, sitemapIds, sitemapPart } = await import('@/lib/sitemaps');
const { runIndexNowBackfill, sitemapUrls } = await import('@/lib/services/indexnow-backfill');

const KEY = 'integration-test-key-0001';
const BASE = 'https://re0.io';
let sent: string[][] = [];

beforeEach(async () => {
  vi.stubEnv('APP_BASE_URL', BASE);
  vi.stubEnv('INDEXNOW_KEY', KEY);
  vi.stubEnv('RE0_NOINDEX', '');
  vi.stubEnv('RE0_ENV', 'production');
  sent = [];
  setIndexNowTransport(async (body) => {
    expect(body).toMatchObject({ host: 're0.io', key: KEY, keyLocation: `${BASE}/${KEY}.txt` });
    sent.push(body.urlList);
    return 200;
  });
});
afterEach(async () => {
  await flushIndexNow();
  setIndexNowTransport(null);
  vi.unstubAllEnvs();
});

/** What the changes since the last call submitted, in one request or none. */
async function submitted(): Promise<string[]> {
  sent = [];
  await flushIndexNow();
  expect(sent.length).toBeLessThanOrEqual(1);
  return (sent[0] ?? []).slice().sort();
}

async function person() {
  const subject = uniqueName('p');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: subject, avatarUrl: null }, 'en', '/');
  return userId;
}

/** A public Ree with an answered question to show, so its page is one a search engine is asked to index; `answered: false` for one without. */
async function publicRee(ownerId: string, { answered = true } = {}) {
  await rees.saveDraft(ownerId, { ...newReeDraft(), name: uniqueName('IndexNow').slice(0, 40), description: 'A Ree that answers posts.', category: 'business', isPublic: true, step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(ownerId);
  await publishForTest(ownerId, ree.id);
  if (answered) await answeredExampleFor(ree.id, ownerId);
  return ree;
}

/** A public, published post one Ree answered. */
async function answeredPost(userId: string, reeId: string, { question = `${uniqueName('What is it')}?`, lang = 'en' as 'zh' | 'en', publishedAt = new Date(), text = 'Tea reached Japan in the ninth century [1].' } = {}) {
  const [post] = await db().insert(schema.post).values({ userId, source: 'post', question, lang, visibility: 'public', status: 'published', publishedAt, answerState: 'done', answerCount: 1 }).returning({ id: schema.post.id });
  await db().insert(schema.postAnswer).values({ postId: post!.id, reeId, state: 'answered', text, answeredAt: new Date() });
  return post!.id;
}

const en = (path: string) => `${BASE}/en${path}`;
const zh = (path: string) => `${BASE}/zh${path}`;

describeWithDb('IndexNow: posts', () => {
  it('submits a post\'s page in its own language when its first answers are in', async () => {
    const owner = await person();
    const ree = await publicRee(owner);
    await submitted();
    /* Settling a post as the answering run does: `finishPost` counts the answers and notes the change. */
    const [row] = await db().insert(schema.post).values({ userId: owner, source: 'post', question: `${uniqueName('When did tea reach Japan')}?`, lang: 'en', visibility: 'public', status: 'published', publishedAt: new Date(), answerState: 'answering' }).returning({ id: schema.post.id });
    await db().insert(schema.postAnswer).values({ postId: row!.id, reeId: ree.id, state: 'answered', text: 'In the ninth century [1].', answeredAt: new Date() });
    await posts.finishPost(row!.id);
    expect(await submitted()).toEqual([en(`/p/${row!.id}`)]);
    /* Settled already: a second pass changes nothing and submits nothing. */
    await posts.finishPost(row!.id);
    expect(await submitted()).toEqual([]);

    /* A question in Chinese under a Chinese interface: its /zh page. In neither language for sure: both, as the sitemap lists it. */
    const chinese = await answeredPost(owner, ree.id, { question: `押金怎么算 ${uniqueName('问')}？`, lang: 'zh' });
    const mixed = await answeredPost(owner, ree.id, { question: `押金怎么算 ${uniqueName('问')}？`, lang: 'en' });
    expect(await posts.postIndexUrls(chinese)).toEqual([zh(`/p/${chinese}`)]);
    expect((await posts.postIndexUrls(mixed)).sort()).toEqual([en(`/p/${mixed}`), zh(`/p/${mixed}`)].sort());
  });

  it('submits nothing for a post nobody answered, one only a refusal answered, or a private one', async () => {
    const owner = await person();
    const ree = await publicRee(owner);
    const [unanswered] = await db().insert(schema.post).values({ userId: owner, source: 'post', question: uniqueName('Unanswered'), lang: 'en', visibility: 'public', status: 'published', publishedAt: new Date(), answerState: 'answering' }).returning({ id: schema.post.id });
    await submitted();
    await posts.finishPost(unanswered!.id);
    expect(await submitted()).toEqual([]);
    expect(await posts.postIndexUrls(unanswered!.id)).toEqual([]);
    const refused = await answeredPost(owner, ree.id, { text: 'The provided passages do not mention it; they describe something else [1].' });
    expect(await posts.postIndexUrls(refused)).toEqual([]);
    const [secret] = await db().insert(schema.post).values({ userId: owner, source: 'post', question: uniqueName('Private'), lang: 'en', visibility: 'private', status: 'published', publishedAt: new Date(), answerState: 'done', answerCount: 1 }).returning({ id: schema.post.id });
    await db().insert(schema.postAnswer).values({ postId: secret!.id, reeId: ree.id, state: 'answered', text: 'An answer.', answeredAt: new Date() });
    expect(await posts.postIndexUrls(secret!.id)).toEqual([]);
    /* Trashing a private post is no news to anyone. */
    expect(await posts.setPostTrashed(owner, secret!.id, true)).toBe(true);
    expect(await submitted()).toEqual([]);
    expect(await posts.postIndexUrls('not-a-uuid')).toEqual([]);
    expect(await posts.postIndexUrls(crypto.randomUUID())).toEqual([]);
  });

  it('submits a post that goes away and one that comes back: trashed, restored, hidden by an administrator, shown again', async () => {
    const owner = await person();
    const ree = await publicRee(owner);
    const id = await answeredPost(owner, ree.id);
    const administrator = await consoleAdministrator();
    await submitted();
    for (const change of [
      () => posts.setPostTrashed(owner, id, true),
      () => posts.setPostTrashed(owner, id, false),
      () => posts.adminSetPost(administrator.id, id, false),
      () => posts.adminSetPost(administrator.id, id, true),
    ]) {
      expect(await change()).toBe(true);
      expect(await submitted()).toEqual([en(`/p/${id}`)]);
    }
    /* Asked for again with nothing to change: nothing changed, nothing submitted. */
    expect(await posts.adminSetPost(administrator.id, id, true)).toBe(false);
    expect(await posts.setPostTrashed(owner, id, false)).toBe(false);
    expect(await submitted()).toEqual([]);
    /* A report that does not hide the post is no change to its page. */
    expect(await posts.reportPost(id, 'reporter-1')).toBe(true);
    expect(await submitted()).toEqual([]);
  });

  it('never submits a duplicate; when the primary goes, submits it and the post that takes its place', async () => {
    const owner = await person();
    const ree = await publicRee(owner);
    const question = `${uniqueName('Who answers twice')}?`;
    const first = await answeredPost(owner, ree.id, { question, publishedAt: new Date(Date.now() - 60_000) });
    const second = await answeredPost(owner, ree.id, { question: question.toUpperCase(), publishedAt: new Date() });
    expect(await posts.postIndexUrls(first)).toEqual([en(`/p/${first}`)]);
    expect(await posts.postIndexUrls(second)).toEqual([]);
    /* What is submitted is what the sitemap lists. */
    const listed = async () => {
      const urls = new Set<string>();
      for (let page = 1; ; page += 1) {
        const part = await sitemapPart({ kind: 'posts', page });
        if (!part?.length) return urls;
        for (const entry of part) urls.add(entry.url);
      }
    };
    let urls = await listed();
    expect(urls.has(en(`/p/${first}`))).toBe(true);
    expect(urls.has(en(`/p/${second}`))).toBe(false);

    /* The duplicate trashed and restored: it never had a page of its own in the index. */
    await submitted();
    expect(await posts.setPostTrashed(owner, second, true)).toBe(true);
    expect(await submitted()).toEqual([]);
    expect(await posts.setPostTrashed(owner, second, false)).toBe(true);
    expect(await submitted()).toEqual([]);

    /* The primary trashed: its page is gone, and the other is the question's page now. */
    expect(await posts.setPostTrashed(owner, first, true)).toBe(true);
    expect(await submitted()).toEqual([en(`/p/${first}`), en(`/p/${second}`)].sort());
    urls = await listed();
    expect(urls.has(en(`/p/${first}`))).toBe(false);
    expect(urls.has(en(`/p/${second}`))).toBe(true);
    /* Back again: it is the primary once more, and the other a duplicate. */
    expect(await posts.setPostTrashed(owner, first, false)).toBe(true);
    expect(await submitted()).toEqual([en(`/p/${first}`)]);
  });
});

describeWithDb('IndexNow: Rees', () => {
  it('submits a Ree\'s canonical page when its name or description changes, it is unpublished, or it is deleted', async () => {
    const owner = await person();
    const ree = await publicRee(owner);
    const both = [en(`/r/${ree.slug}`), zh(`/r/${ree.slug}`)].sort();
    expect((await reeIndexUrls(ree.id)).sort()).toEqual(both);
    await submitted();
    const fields = { ...ree, isPublic: true, sampleQuestions: ree.sampleQuestions as string[] };

    /* Saved with nothing a search result shows changed: no submission. */
    expect(await rees.updateRee(owner, ree.id, { ...fields, systemPrompt: 'Answer briefly.' })).toMatchObject({ isPublished: true });
    expect(await submitted()).toEqual([]);
    expect(await rees.updateRee(owner, ree.id, { ...fields, name: `${ree.name} 2` })).toMatchObject({ name: `${ree.name} 2` });
    expect(await submitted()).toEqual(both);
    expect(await rees.updateRee(owner, ree.id, { ...fields, name: `${ree.name} 2`, description: 'Another description.' })).toMatchObject({ description: 'Another description.' });
    expect(await submitted()).toEqual(both);

    /* Unpublished: its page is gone. Then nothing more to tell while it has none. */
    expect(await rees.setReePublished(owner, ree.id, false)).toMatchObject({ isPublished: false });
    expect(await submitted()).toEqual(both);
    expect(await rees.setReePublished(owner, ree.id, false)).toMatchObject({ isPublished: false });
    expect(await rees.updateRee(owner, ree.id, { ...fields, name: 'Renamed in private' })).toMatchObject({ isPublished: false });
    expect(await rees.deleteRee(owner, ree.id)).toBe(true);
    expect(await submitted()).toEqual([]);

    /* Deleted while public: one submission. */
    const other = await publicRee(owner);
    await submitted();
    expect(await rees.deleteRee(owner, other.id)).toBe(true);
    expect(await submitted()).toEqual([en(`/r/${other.slug}`), zh(`/r/${other.slug}`)].sort());
  });

  it('submits only the English page of an official Ree; a takedown, a restore and going private are told too', async () => {
    const owner = await person();
    await db().update(schema.user).set({ role: 'official' }).where(eq(schema.user.id, owner));
    const ree = await publicRee(owner);
    const administrator = await consoleAdministrator();
    expect(await reeIndexUrls(ree.id)).toEqual([en(`/r/${ree.slug}`)]);
    await submitted();
    await takeDownRee(administrator.id, ree.id, 'Copied from a book');
    expect(await submitted()).toEqual([en(`/r/${ree.slug}`)]);
    await restoreRee(administrator.id, ree.id, 'Checked again');
    expect(await submitted()).toEqual([en(`/r/${ree.slug}`)]);
    expect((await rees.setReesVisibility(owner, [ree.id], false)).changes).toEqual([ree.id]);
    expect(await submitted()).toEqual([en(`/r/${ree.slug}`)]);
    /* Public again is not published again: still no page, nothing to tell. */
    expect((await rees.setReesVisibility(owner, [ree.id], true)).changes).toEqual([ree.id]);
    expect(await submitted()).toEqual([]);
    expect(await reeIndexUrls(crypto.randomUUID())).toEqual([]);
  });
});

describeWithDb('IndexNow: a Ree with no answered question', () => {
  it('is not submitted while its page says noindex, whatever changes; its first answered question submits it, a second one does not', async () => {
    const owner = await person();
    const ree = await publicRee(owner, { answered: false });
    const both = [en(`/r/${ree.slug}`), zh(`/r/${ree.slug}`)].sort();
    expect(await reeIndexUrls(ree.id)).toEqual([]);
    await submitted();
    const fields = { ...ree, isPublic: true, sampleQuestions: ree.sampleQuestions as string[] };
    expect(await rees.updateRee(owner, ree.id, { ...fields, name: `${ree.name} 2` })).toMatchObject({ name: `${ree.name} 2` });
    expect(await submitted()).toEqual([]);

    /* A post whose first round it answers, settled as the answering run settles it. */
    const settle = async (text: string) => {
      const [row] = await db().insert(schema.post).values({ userId: owner, source: 'post', question: `${uniqueName('When did tea reach Japan')}?`, lang: 'en', visibility: 'public', status: 'published', publishedAt: new Date(), answerState: 'answering' }).returning({ id: schema.post.id });
      await db().insert(schema.postAnswer).values({ postId: row!.id, reeId: ree.id, state: 'answered', text, answeredAt: new Date() });
      await posts.finishPost(row!.id);
      return row!.id;
    };
    /* A refusal is no example: the post is not indexed and the Ree's page stays out. */
    await settle('The provided passages do not mention it; they describe something else [1].');
    expect(await submitted()).toEqual([]);
    expect(await reeIndexUrls(ree.id)).toEqual([]);

    const first = await settle('In the ninth century [1].');
    expect(await submitted()).toEqual([en(`/p/${first}`), ...both].sort());
    expect((await reeIndexUrls(ree.id)).sort()).toEqual(both);
    expect((await posts.reeFirstExampleUrls(first)).sort()).toEqual(both);
    /* Indexable now: a change to what a result shows is told again. */
    expect(await rees.updateRee(owner, ree.id, { ...fields, name: `${ree.name} 3` })).toMatchObject({ name: `${ree.name} 3` });
    expect(await submitted()).toEqual(both);

    /* One more answered question: the post is new, the Ree's page was indexable already. */
    const second = await settle('Monks brought it from China [2].');
    expect(await submitted()).toEqual([en(`/p/${second}`)]);
    expect(await posts.reeFirstExampleUrls(second)).toEqual([]);
    expect(await posts.reeFirstExampleUrls(first)).toEqual([]);

    /* Down to one again and that one restored: the page became indexable again. Left with none: nothing, the page says noindex. */
    expect(await posts.setPostTrashed(owner, second, true)).toBe(true);
    await submitted();
    expect(await posts.setPostTrashed(owner, first, true)).toBe(true);
    expect(await submitted()).toEqual([en(`/p/${first}`)]);
    expect(await reeIndexUrls(ree.id)).toEqual([]);
    expect(await posts.setPostTrashed(owner, first, false)).toBe(true);
    expect(await submitted()).toEqual([en(`/p/${first}`), ...both].sort());

    /* Unpublished: the page is gone, which is told whether or not it was indexable. */
    expect(await rees.setReePublished(owner, ree.id, false)).toMatchObject({ isPublished: false });
    expect(await submitted()).toEqual(both);
    expect(await posts.reeFirstExampleUrls('not-a-uuid')).toEqual([]);
  });

  it('is submitted when an answer given on request, after the post settled, is its first', async () => {
    const owner = await person();
    const ree = await publicRee(owner, { answered: false });
    const other = await publicRee(owner);
    const id = await answeredPost(owner, other.id);
    const [row] = await db().insert(schema.postAnswer).values({ postId: id, reeId: ree.id, state: 'answering' }).returning({ id: schema.postAnswer.id });
    await submitted();
    await posts.closeAnswer(row!.id, { state: 'answered', text: 'In the ninth century [1].', citations: [], model: null }, new Date());
    expect(await submitted()).toEqual([en(`/r/${ree.slug}`), zh(`/r/${ree.slug}`)].sort());
    /* An answer that says nothing, or no answer: nothing to tell. */
    const [again] = await db().insert(schema.postAnswer).values({ postId: await answeredPost(owner, other.id), reeId: (await publicRee(owner, { answered: false })).id, state: 'answering' }).returning({ id: schema.postAnswer.id });
    await submitted();
    await posts.closeAnswer(again!.id, { state: 'no_answer', model: null }, new Date());
    expect(await submitted()).toEqual([]);
  });

  it('is left out of the backfill with the sitemap', async () => {
    const owner = await person();
    const bare = await publicRee(owner, { answered: false });
    const shown = await publicRee(owner);
    const urls = await sitemapUrls();
    expect(urls.rees).toContain(en(`/r/${shown.slug}`));
    expect(urls.rees.join('\n')).not.toContain(`/r/${bare.slug}`);
  });
});

describeWithDb('IndexNow without a key', () => {
  it('notes nothing and sends nothing, whatever changes', async () => {
    vi.stubEnv('INDEXNOW_KEY', '');
    const owner = await person();
    const ree = await publicRee(owner);
    const id = await answeredPost(owner, ree.id);
    expect(await posts.setPostTrashed(owner, id, true)).toBe(true);
    expect(await rees.deleteRee(owner, ree.id)).toBe(true);
    /* The key appears only now: what happened before it was never noted. */
    vi.stubEnv('INDEXNOW_KEY', KEY);
    expect(await submitted()).toEqual([]);
  });
});

describeWithDb('IndexNow: the backfill', () => {
  it('counts and submits exactly what the sitemap lists: the primary post in its language, the public Ree, never the duplicate, the hidden or the unpublished', async () => {
    const owner = await person();
    const ree = await publicRee(owner);
    const draft = await publicRee(owner);
    await rees.setReePublished(owner, draft.id, false);
    const question = `${uniqueName('Who is listed once')}?`;
    const first = await answeredPost(owner, ree.id, { question, publishedAt: new Date(Date.now() - 60_000) });
    const second = await answeredPost(owner, ree.id, { question, publishedAt: new Date() });
    const trashed = await answeredPost(owner, ree.id);
    await posts.setPostTrashed(owner, trashed, true);
    /* What those changes noted is sent and forgotten: from here only the backfill submits. */
    await submitted();
    sent = [];

    /* The sitemap, file by file, as it is served. */
    const inSitemap: string[] = [];
    for (const id of await sitemapIds()) for (const entry of (await sitemapPart(parseSitemapId(id)!)) ?? []) inSitemap.push(entry.url);
    const urls = await sitemapUrls();
    const all = [...urls.pages, ...urls.rees, ...urls.posts];
    expect(all.slice().sort()).toEqual([...new Set(inSitemap)].sort());
    expect(urls.posts).toContain(en(`/p/${first}`));
    expect(urls.posts).not.toContain(zh(`/p/${first}`));
    expect(urls.posts).not.toContain(en(`/p/${second}`));
    expect(urls.posts).not.toContain(en(`/p/${trashed}`));
    expect(urls.rees).toEqual(expect.arrayContaining([en(`/r/${ree.slug}`), zh(`/r/${ree.slug}`)]));
    expect(urls.rees).not.toContain(en(`/r/${draft.slug}`));
    expect(urls.pages).toEqual(expect.arrayContaining([`${BASE}/en`, `${BASE}/zh/explore`]));

    const dry = await runIndexNowBackfill();
    expect(dry).toMatchObject({ mode: 'dry-run', ok: true, counts: { pages: urls.pages.length, rees: urls.rees.length, posts: urls.posts.length, total: all.length }, submitted: 0 });
    expect(sent).toEqual([]);

    const done = await runIndexNowBackfill({ send: true, batch: 50, wait: async () => undefined });
    expect(done).toMatchObject({ mode: 'send', ok: true, submitted: all.length, stopped: null });
    expect(sent.every((list) => list.length <= 50)).toBe(true);
    expect(sent.flat().sort()).toEqual(all.slice().sort());
  });
});
