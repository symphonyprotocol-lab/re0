/**
 * Images on posts (lib/domain/post-images.ts, lib/services/post-images.ts):
 * what a publish may name, the rows it keeps, the review reading the images
 * themselves with their description, the description standing in for them
 * in matching, the answers getting the images, private posts and 转为公开,
 * who may see an image, and a generation entry that cannot read images
 * being refused.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';
import type { AnswerOne, ProcessDeps } from '@/lib/services/posts';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));

/* An in-memory Blob store: what the browser uploaded, by pathname. */
const store = vi.hoisted(() => ({ blobs: new Map<string, { bytes: Uint8Array; contentType: string }>() }));
vi.mock('@/lib/infra/blob-access', async (original) => ({
  ...(await original<typeof import('@/lib/infra/blob-access')>()),
  blobInfo: async (pathname: string) => {
    const blob = store.blobs.get(pathname);
    return blob ? { size: blob.bytes.length, contentType: blob.contentType } : null;
  },
}));
vi.mock('@/lib/infra/blob', async (original) => ({
  ...(await original<typeof import('@/lib/infra/blob')>()),
  readBlob: async (pathname: string) => store.blobs.get(pathname)?.bytes ?? null,
  /* No store to sign for: the ticket says what it was scoped to. */
  uploadTicket: async (pathname: string, options: { contentTypes: string[]; maxBytes: number }) => ({ pathname, token: `${options.contentTypes.join(',')}:${options.maxBytes}` }),
}));
/* The gateway catalog, without the network: these two models are tagged. */
vi.mock('@/lib/infra/ai/gateway-generation-pricing', async (original) => ({
  ...(await original<typeof import('@/lib/infra/ai/gateway-generation-pricing')>()),
  gatewayModelVision: async (model: string) => (model === 'catalog/down' ? undefined : model === 'google/gemini-3.5-flash'),
}));

const { createSession } = await import('@/lib/services/auth');
const posts = await import('@/lib/services/posts');
const privatePosts = await import('@/lib/services/private-posts');
const images = await import('@/lib/services/post-images');
const models = await import('@/lib/services/models');
const { addGrant } = await import('@/lib/services/credits');
const { db, schema } = await import('@/lib/infra/db');
const { forgetModelCache } = await import('@/lib/infra/ai/models');
const { POST_IMAGE_MAX_BYTES, POST_IMAGE_THUMB_MAX_BYTES } = await import('@/lib/domain/post-images');
const { QUERY_BASE_FEE } = await import('@/lib/constants');
const rees = await import('@/lib/services/rees');
const knowledge = await import('@/lib/services/knowledge');
const { newReeDraft } = await import('@/lib/domain/ree');

/* A 1x1 PNG. */
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

let fake: FakeOpenAi;
beforeAll(async () => {
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  forgetModelCache();
});
afterAll(async () => {
  await fake?.close();
});

async function user(prefix: string, credits = 200) {
  const subject = uniqueName(prefix);
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: prefix, avatarUrl: null }, 'en', '/');
  if (credits > 0) await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: credits, reason: 'admin_adjust', refId: crypto.randomUUID() }));
  return userId;
}

/** One image this user "uploaded": in the store under their prefix. */
function upload(userId: string, contentType: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png', bytes = PNG): string {
  const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[contentType];
  const pathname = `post-images/${userId}/${crypto.randomUUID()}.${extension}`;
  store.blobs.set(pathname, { bytes, contentType });
  return pathname;
}

/** Takes every generation list out of the database (the environment's model answers) and gives back a function that puts them back. */
async function environmentModelsOnly(): Promise<() => Promise<void>> {
  const chains = await db().select().from(schema.modelChain).where(eq(schema.modelChain.kind, 'generation'));
  const enabled = await db().select({ id: schema.modelConfig.id, enabled: schema.modelConfig.enabled, enabledPlan: schema.modelConfig.enabledPlan }).from(schema.modelConfig).where(eq(schema.modelConfig.kind, 'generation'));
  await db().delete(schema.modelChain).where(eq(schema.modelChain.kind, 'generation'));
  await db().update(schema.modelConfig).set({ enabled: false, enabledPlan: false }).where(eq(schema.modelConfig.kind, 'generation'));
  forgetModelCache();
  return async () => {
    await db().delete(schema.modelChain).where(eq(schema.modelChain.kind, 'generation'));
    if (chains.length) await db().insert(schema.modelChain).values(chains);
    await db().update(schema.modelConfig).set({ enabled: false, enabledPlan: false }).where(eq(schema.modelConfig.kind, 'generation'));
    for (const row of enabled) if (row.enabled || row.enabledPlan) await db().update(schema.modelConfig).set({ enabled: row.enabled, enabledPlan: row.enabledPlan }).where(eq(schema.modelConfig.id, row.id));
    forgetModelCache();
  };
}

async function imageId(postId: string): Promise<string> {
  const [row] = await db().select({ id: schema.postImage.id }).from(schema.postImage).where(eq(schema.postImage.postId, postId)).orderBy(asc(schema.postImage.position));
  return row!.id;
}

async function publicRee() {
  const ownerId = await user('img-owner', 1_000);
  await rees.saveDraft(ownerId, { ...newReeDraft(), name: uniqueName('Refund desk'), category: 'business', step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(ownerId);
  const id = await knowledge.addKnowledge(ownerId, ree, { kind: 'text', title: 'Refund policy', content: 'Refunds are issued to the original payment method within 14 days of the request.' });
  await knowledge.processKnowledge(id, { profile: false });
  await db().update(schema.ree).set({ isPublic: true, isPublished: true }).where(eq(schema.ree.id, ree.id));
  return ree.id;
}

/** The real review and description (the fake model), a fixed match, and answers that record what they were given. */
function recording(reeIds: string[]) {
  const seen: { subject: string; images: number }[] = [];
  const matched: string[] = [];
  const answerOne: AnswerOne = async ({ subject, images: given }) => {
    seen.push({ subject, images: given?.length ?? 0 });
    return { state: 'answered', text: 'Within 14 days [1].', citations: [], model: 'stub' };
  };
  const deps: ProcessDeps = {
    match: async ({ question }) => {
      matched.push(question);
      return { answerers: reeIds.map((reeId) => ({ reeId, similarity: 0.8, mentioned: false })), candidates: reeIds.length, skipped: 0, vector: null };
    },
    answerOne,
    aiAnswer: async () => ({ text: 'AI', model: 'stub' }),
  };
  return { deps, seen, matched };
}

describeWithDb('post images', () => {
  it('refuses images that are not the author\'s own uploads, too many, missing or too large', async () => {
    const author = await user('img-author');
    const other = await user('img-other');
    const question = 'What does this receipt say about my refund?';
    expect(await posts.publishPost(author, { question, lang: 'en', images: [upload(other)] })).toEqual({ ok: false, error: 'invalid_images' });
    expect(await posts.publishPost(author, { question, lang: 'en', images: 'post-images/x' })).toEqual({ ok: false, error: 'invalid_images' });
    expect(await posts.publishPost(author, { question, lang: 'en', images: Array.from({ length: 5 }, () => upload(author)) })).toEqual({ ok: false, error: 'too_many_images' });
    const twice = upload(author);
    expect(await posts.publishPost(author, { question, lang: 'en', images: [twice, twice] })).toEqual({ ok: false, error: 'invalid_images' });
    expect(await posts.publishPost(author, { question, lang: 'en', images: [`post-images/${author}/${crypto.randomUUID()}.png`] })).toEqual({ ok: false, error: 'invalid_images' });
    expect(await posts.publishPost(author, { question, lang: 'en', images: [upload(author, 'image/png', new Uint8Array(POST_IMAGE_MAX_BYTES + 1))] })).toEqual({ ok: false, error: 'invalid_images' });
    /* The stored type must match the name: a webp object named .png is refused. */
    const misnamed = `post-images/${author}/${crypto.randomUUID()}.png`;
    store.blobs.set(misnamed, { bytes: PNG, contentType: 'image/webp' });
    expect(await posts.publishPost(author, { question, lang: 'en', images: [misnamed] })).toEqual({ ok: false, error: 'invalid_images' });
    expect(await db().select().from(schema.post).where(eq(schema.post.userId, author))).toHaveLength(0);
  });

  it('reviews a public post with its images, writes their description for matching, and answers with the images', async () => {
    const reeId = await publicRee();
    const author = await user('img-author');
    const paths = [upload(author), upload(author, 'image/jpeg')];
    const made = await posts.publishPost(author, { question: 'Is this refund on time?', lang: 'en', images: paths });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const rows = await db().select().from(schema.postImage).where(eq(schema.postImage.postId, made.id)).orderBy(asc(schema.postImage.position));
    expect(rows.map((row) => [row.position, row.pathname, row.contentType, row.bytes])).toEqual([[0, paths[0], 'image/png', PNG.length], [1, paths[1], 'image/jpeg', PNG.length]]);

    /* The same submit again (same text, same uploads) is the same post; other uploads are another. */
    expect(await posts.publishPost(author, { question: 'Is this refund on time?', lang: 'en', images: paths })).toEqual({ ok: true, id: made.id, duplicate: true });

    const before = fake.requests.length;
    const { deps, seen, matched } = recording([reeId]);
    await posts.processPost(made.id, deps);
    const after = fake.requests.slice(before).filter((request) => request.path.endsWith('/chat/completions'));
    /* The description, then the review: both read both images. */
    const describing = after.find((request) => request.system?.includes('You describe the images attached'));
    const reviewing = after.find((request) => request.system?.includes('You review a question before it is posted publicly'));
    expect(describing?.images).toBe(2);
    expect(reviewing?.images).toBe(2);

    const [row] = await db().select().from(schema.post).where(eq(schema.post.id, made.id));
    expect(row).toMatchObject({ status: 'published', answerState: 'done', answerCount: 1 });
    expect(row!.imageText).toContain('REFUND ISSUED 14 DAYS');
    /* Matching reads the description; the answer reads it and the images themselves. */
    expect(matched[0]).toContain('REFUND ISSUED 14 DAYS');
    expect(seen).toEqual([{ subject: expect.stringContaining('[Images] Image 1: A receipt'), images: 2 }]);

    /* The page shows them by row id, where /media serves them. */
    const view = await posts.getPost(made.id);
    /* No thumbnails uploaded: the feed shows the images themselves. */
    expect(view?.images).toEqual(rows.map((entry) => ({ url: `/media/post-images/${entry.id}`, thumbUrl: `/media/post-images/${entry.id}` })));
  });

  it('never puts the author\'s id in an anonymous post\'s image URLs, nor ties two of their posts together', async () => {
    const author = await user('img-anon');
    const first = await posts.publishPost(author, { question: 'Anonymous: what is this rash?', lang: 'en', anonymous: true, images: [upload(author)] });
    const second = await posts.publishPost(author, { question: 'Anonymous: and this one?', lang: 'en', anonymous: true, images: [upload(author)] });
    if (!first.ok || !second.ok) throw new Error('not published');
    await db().update(schema.post).set({ status: 'published', publishedAt: new Date() }).where(eq(schema.post.userId, author));
    const urls = [...((await posts.getPost(first.id))?.images ?? []), ...((await posts.getPost(second.id))?.images ?? [])].map((image) => image.url);
    expect(urls).toHaveLength(2);
    for (const url of urls) {
      expect(url).toMatch(/^\/media\/post-images\/[0-9a-f-]{36}$/);
      expect(url).not.toContain(author);
    }
    expect(JSON.stringify(await posts.getPost(first.id))).not.toContain(author);
  });

  describe('the same words, publicly and privately', () => {
    /* Nothing is left pending or answering: other files' sweeps take every such post in the shared database. */
    const authors: string[] = [];
    const asker = async (prefix: string) => {
      const id = await user(prefix, 1_000);
      authors.push(id);
      return id;
    };
    afterEach(async () => {
      for (const id of authors.splice(0)) await db().delete(schema.post).where(eq(schema.post.userId, id));
    });
    const visibilities = async (userId: string) => (await db().select({ visibility: schema.post.visibility }).from(schema.post).where(eq(schema.post.userId, userId)).orderBy(asc(schema.post.createdAt))).map((row) => row.visibility);

    it.each([['without images', 0], ['with the same images', 2]] as const)('are two posts, %s, whichever is first; sending either twice is still one', async (_what, count) => {
      const reeId = await publicRee();
      for (const order of [['private', 'public'], ['public', 'private']] as const) {
        const author = await asker('dup-visibility');
        const paths = Array.from({ length: count }, () => upload(author));
        const question = 'Is this refund on time, asked both ways?';
        const send = (visibility: 'public' | 'private', clientToken: string = crypto.randomUUID()) =>
          visibility === 'public'
            ? posts.publishPost(author, { question, lang: 'en', images: paths, clientToken })
            : privatePosts.publishPrivatePost(author, { question, reeIds: [reeId], fees: { [reeId]: QUERY_BASE_FEE }, lang: 'en', images: paths, clientToken });
        const ids: string[] = [];
        for (const visibility of order) {
          const token = crypto.randomUUID();
          const made = await send(visibility, token);
          if (!made.ok) throw new Error(made.error);
          expect(made, `${order.join()}: ${visibility}`).not.toHaveProperty('duplicate');
          ids.push(made.id);
          /* Its answer lost and sent again, and the same words again with a new token. */
          expect(await send(visibility, token)).toEqual({ ok: true, id: made.id, duplicate: true });
          expect(await send(visibility)).toEqual({ ok: true, id: made.id, duplicate: true });
        }
        expect(new Set(ids).size).toBe(2);
        expect(await visibilities(author)).toEqual([...order]);
        for (const id of ids) expect(await images.imagesFor([id]).then((found) => found.get(id)?.length ?? 0)).toBe(count);
      }
    });

    it('through MCP’s create_post too', async () => {
      const reeId = await publicRee();
      const author = await asker('dup-mcp');
      const [key] = await db().insert(schema.apiKey).values({ userId: author, name: 'dup', keyDigest: crypto.randomUUID(), keyTail: 'tail', canWrite: true }).returning();
      const { createPostTool } = await import('@/lib/services/mcp-posts');
      const caller = { keyId: key!.id, canWrite: true, user: { id: author, lang: 'en' } } as unknown as Parameters<typeof createPostTool>[0];
      const create = (visibility: 'public' | 'private') => createPostTool(caller, { visibility, question: 'Asked both ways through MCP?', rees: visibility === 'private' ? [reeId] : undefined } as Parameters<typeof createPostTool>[1], () => undefined);
      const [closed, open] = [await create('private'), await create('public')];
      expect([closed.duplicate, open.duplicate]).toEqual([false, false]);
      expect(open.id).not.toBe(closed.id);
      expect(await create('public')).toMatchObject({ id: open.id, duplicate: true });
      expect(await create('private')).toMatchObject({ id: closed.id, duplicate: true });
      expect(await visibilities(author)).toEqual(['private', 'public']);
    });

    it('转为公开 makes its one public copy, and posting the same words then is that copy', async () => {
      const reeId = await publicRee();
      const author = await asker('dup-convert');
      const question = 'Turned public, then posted?';
      const closed = await privatePosts.publishPrivatePost(author, { question, reeIds: [reeId], fees: { [reeId]: QUERY_BASE_FEE }, lang: 'en' });
      if (!closed.ok) throw new Error(closed.error);
      const copy = await privatePosts.convertToPublic(author, closed.id);
      if (!copy.ok) throw new Error(copy.error);
      expect(copy.id).not.toBe(closed.id);
      expect(await posts.publishPost(author, { question, lang: 'en' })).toEqual({ ok: true, id: copy.id, duplicate: true });
      expect(await visibilities(author)).toEqual(['private', 'public']);
    });
  });

  it('treats only the same uploads in the same order as the same submit', async () => {
    const author = await user('img-dedup');
    const [a, b, c] = [upload(author), upload(author), upload(author)];
    const question = 'Which of these receipts is the refund?';
    const first = await posts.publishPost(author, { question, lang: 'en', images: [a, b] });
    if (!first.ok) throw new Error(first.error);
    expect(await posts.publishPost(author, { question, lang: 'en', images: [a, b] })).toEqual({ ok: true, id: first.id, duplicate: true });
    for (const other of [[a, c], [a], [b, a], []]) {
      const made = await posts.publishPost(author, { question, lang: 'en', images: other });
      expect(made).toMatchObject({ ok: true });
      expect(made.ok && made.id).not.toBe(first.id);
    }
    const reeId = await publicRee();
    const ask = (images: string[]) => privatePosts.publishPrivatePost(author, { question: 'Private: which receipt?', reeIds: [reeId], fees: { [reeId]: QUERY_BASE_FEE }, lang: 'en', images });
    const privateFirst = await ask([a, b]);
    if (!privateFirst.ok) throw new Error(privateFirst.error);
    expect(await ask([a, b])).toEqual({ ok: true, id: privateFirst.id, duplicate: true });
    const differing = await ask([a, c]);
    expect(differing.ok && differing.id).not.toBe(privateFirst.id);
  });

  it('refuses images while a generation list a post reaches cannot read them', async () => {
    const author = await user('img-blind', 500);
    const reeId = await publicRee();
    /* Only the environment's model answers here, whatever lists earlier files left; it cannot read images. */
    const restore = await environmentModelsOnly();
    vi.stubEnv('GENERATION_SUPPORTS_IMAGES', 'false');
    forgetModelCache();
    try {
      expect(await posts.publishPost(author, { question: 'Can you read this?', lang: 'en', images: [upload(author)] })).toEqual({ ok: false, error: 'images_unsupported' });
      expect(await privatePosts.publishPrivatePost(author, { question: 'Private: can you read this?', reeIds: [reeId], fees: { [reeId]: QUERY_BASE_FEE }, lang: 'en', images: [upload(author)] })).toEqual({ ok: false, error: 'images_unsupported' });
      /* Without images nothing changes. */
      expect(await posts.publishPost(author, { question: 'Can you answer this?', lang: 'en' })).toMatchObject({ ok: true });
    } finally {
      vi.unstubAllEnvs();
      await restore();
    }
    expect(await posts.publishPost(author, { question: 'Can you read this now?', lang: 'en', images: [upload(author)] })).toMatchObject({ ok: true });
  });

  it('keeps a post pending when an image cannot be read or described, and refuses it when the review does', async () => {
    const author = await user('img-author');
    const gone = `post-images/${author}/${crypto.randomUUID()}.png`;
    store.blobs.set(gone, { bytes: PNG, contentType: 'image/png' });
    const made = await posts.publishPost(author, { question: 'What is in this picture?', lang: 'en', images: [gone] });
    if (!made.ok) throw new Error(made.error);
    store.blobs.delete(gone);
    expect(await posts.moderatePost(made.id)).toBe('pending');

    const undescribed = await posts.publishPost(author, { question: 'IMAGES UNREADABLE here?', lang: 'en', images: [upload(author)] });
    if (!undescribed.ok) throw new Error(undescribed.error);
    expect(await posts.moderatePost(undescribed.id)).toBe('pending');

    const refused = await posts.publishPost(author, { question: 'UNPUBLISHABLE picture', lang: 'en', images: [upload(author)] });
    if (!refused.ok) throw new Error(refused.error);
    expect(await posts.moderatePost(refused.id)).toBe('rejected');
  });

  it('lets the author always see their images, anyone else only while the post is public and live, administrators those the console lists', async () => {
    const author = await user('img-author');
    const reader = await user('img-reader');
    const pathname = upload(author);
    const made = await posts.publishPost(author, { question: 'Who may see this image?', lang: 'en', images: [pathname] });
    if (!made.ok) throw new Error(made.error);
    const id = await imageId(made.id);
    const seen = { pathname, contentType: 'image/png', thumbPathname: null };
    expect(await images.visiblePostImage(id, author)).toEqual(seen);
    expect(await images.visiblePostImage(id, reader)).toBeNull();
    expect(await images.visiblePostImage(id, null)).toBeNull();
    expect(await images.visiblePostImage(id, null, true)).toBeNull();
    await db().update(schema.post).set({ status: 'published', publishedAt: new Date() }).where(eq(schema.post.id, made.id));
    expect(await images.visiblePostImage(id, reader)).toEqual(seen);
    expect(await images.visiblePostImage(id, null)).toEqual(seen);
    expect(await images.visiblePostImage(id, null, true)).toEqual(seen);
    /* No such row, or not an id. */
    expect(await images.visiblePostImage(crypto.randomUUID(), author)).toBeNull();
    expect(await images.visiblePostImage('nope', author)).toBeNull();
  });

  it('keeps each image\'s thumbnail when the composer uploaded a good one, and shows the image where there is none', async () => {
    const author = await user('img-thumbs');
    const other = await user('img-thumbs-other');
    const withThumb = upload(author);
    const thumbPath = withThumb.replace(/\.png$/, '.thumb.jpg');
    store.blobs.set(thumbPath, { bytes: new Uint8Array(4_000), contentType: 'image/jpeg' });
    const tooBig = upload(author);
    store.blobs.set(tooBig.replace(/\.png$/, '.thumb.jpg'), { bytes: new Uint8Array(POST_IMAGE_THUMB_MAX_BYTES + 1), contentType: 'image/jpeg' });
    const notJpeg = upload(author);
    store.blobs.set(notJpeg.replace(/\.png$/, '.thumb.jpg'), { bytes: new Uint8Array(100), contentType: 'image/png' });
    const none = upload(author);

    const made = await posts.publishPost(author, { question: 'Which of these receipts is valid?', lang: 'en', images: [withThumb, tooBig, notJpeg, none] });
    if (!made.ok) throw new Error(made.error);
    const rows = await db().select().from(schema.postImage).where(eq(schema.postImage.postId, made.id)).orderBy(asc(schema.postImage.position));
    expect(rows.map((row) => row.thumbPathname)).toEqual([thumbPath, null, null, null]);
    /* Pending review: the author sees it. */
    const view = await posts.getPost(made.id, author);
    expect(view?.images).toEqual(rows.map((row, index) => ({ url: `/media/post-images/${row.id}`, thumbUrl: index === 0 ? `/media/post-images/${row.id}?size=thumb` : `/media/post-images/${row.id}` })));
    /* The thumbnail is served behind the image's own check. */
    expect(await images.visiblePostImage(rows[0]!.id, author)).toEqual({ pathname: withThumb, contentType: 'image/png', thumbPathname: thumbPath });
    expect(await images.visiblePostImage(rows[0]!.id, other)).toBeNull();
    /* A row naming some other object as its thumbnail is never served it. */
    await db().update(schema.postImage).set({ thumbPathname: tooBig }).where(eq(schema.postImage.id, rows[1]!.id));
    expect((await images.visiblePostImage(rows[1]!.id, author))?.thumbPathname).toBeNull();

    /* Tickets: only beside one of the caller's own uploads, JPEG, small. */
    expect(await images.postImageThumbTicket(author, { of: withThumb, size: 20_000 })).toEqual({ pathname: thumbPath, token: `image/jpeg:${POST_IMAGE_THUMB_MAX_BYTES}`, contentType: 'image/jpeg' });
    expect(await images.postImageThumbTicket(other, { of: withThumb, size: 20_000 })).toBeNull();
    expect(await images.postImageThumbTicket(author, { of: withThumb, size: POST_IMAGE_THUMB_MAX_BYTES + 1 })).toBeNull();
    expect(await images.postImageThumbTicket(author, { of: thumbPath, size: 20_000 })).toBeNull();
    expect(await images.postImageThumbTicket(author, { of: `avatars/${author}/${crypto.randomUUID()}.png`, size: 20_000 })).toBeNull();
    expect(await images.postImageThumbTicket(author, { size: 20_000 })).toBeNull();
  });

  it('gives a private post\'s images to its answers, with a description for retrieval, and copies them on 转为公开', async () => {
    const reeId = await publicRee();
    const author = await user('img-private', 500);
    const reader = await user('img-reader');
    const pathname = upload(author, 'image/webp');
    const thumbPath = pathname.replace(/\.webp$/, '.thumb.jpg');
    store.blobs.set(thumbPath, { bytes: new Uint8Array(3_000), contentType: 'image/jpeg' });
    const made = await privatePosts.publishPrivatePost(author, { question: 'Private: is this refund on time?', reeIds: [reeId], fees: { [reeId]: QUERY_BASE_FEE }, lang: 'en', images: [pathname] });
    if (!made.ok) throw new Error(made.error);
    const { deps, seen } = recording([reeId]);
    await privatePosts.processPrivatePost(made.id, deps);
    expect(seen).toEqual([{ subject: expect.stringContaining('REFUND ISSUED 14 DAYS'), images: 1 }]);
    const privateImage = await imageId(made.id);
    expect(await images.visiblePostImage(privateImage, author)).not.toBeNull();
    expect(await images.visiblePostImage(privateImage, reader)).toBeNull();
    expect(await images.visiblePostImage(privateImage, null, true)).toBeNull();

    const copy = await privatePosts.convertToPublic(author, made.id);
    if (!copy.ok) throw new Error(copy.error);
    const [copied] = await db().select().from(schema.post).where(eq(schema.post.id, copy.id));
    expect(copied!.imageText).toContain('REFUND ISSUED 14 DAYS');
    expect((await db().select().from(schema.postImage).where(eq(schema.postImage.postId, copy.id))).map((row) => [row.pathname, row.thumbPathname])).toEqual([[pathname, thumbPath]]);
    /* Published after review: the copy shows the image to anyone; the private post's row stays private. */
    await posts.processPost(copy.id, {});
    expect((await db().select().from(schema.post).where(eq(schema.post.id, copy.id)))[0]!.status).toBe('published');
    const copiedImage = await imageId(copy.id);
    expect(copiedImage).not.toBe(privateImage);
    expect(await images.visiblePostImage(copiedImage, reader)).not.toBeNull();
    /* The private post's own row stays private. */
    expect(await images.visiblePostImage(privateImage, reader)).toBeNull();
  });

  it('refuses to enable or add a generation entry that cannot read images', async () => {
    /* Whatever lists earlier files left: put back afterwards. */
    const restore = await environmentModelsOnly();
    const [admin] = await db().insert(schema.administrator).values({ email: `${uniqueName('vision')}@example.test`, passwordHash: 'x', totpSecretCipher: 'x', name: 'Vision' }).returning();
    const compatible = (name: string, supportsImages?: boolean) =>
      models.createModelConfig(admin!.id, { name: uniqueName(name), kind: 'generation', transport: 'openai_compatible', baseUrl: fake.baseUrl, model: 'fake-gen-1', apiKey: 'k', ...(supportsImages === undefined ? {} : { supportsImages }) });
    const blind = await compatible('blind');
    expect(blind).toMatchObject({ supportsImages: false, readsImages: false });
    await expect(models.activateModelConfig(admin!.id, blind.id, 'free')).rejects.toMatchObject({ message: 'no_vision' });
    const seeing = await compatible('seeing', true);
    expect(seeing.readsImages).toBe(true);
    await models.activateModelConfig(admin!.id, seeing.id, 'free');
    await expect(models.addToChain(admin!.id, 'generation', 'free', blind.id)).rejects.toMatchObject({ message: 'no_vision' });
    /* An entry in use keeps its mark. */
    await expect(models.updateModelConfig(admin!.id, seeing.id, { name: 'seeing', transport: 'openai_compatible', baseUrl: fake.baseUrl, model: 'fake-gen-1', supportsImages: false })).rejects.toMatchObject({ message: 'locked' });
    /* Gateway entries by the catalog's vision tag; a catalog that cannot say refuses too. */
    const gateway = (model: string) => models.createModelConfig(admin!.id, { name: uniqueName('gw'), kind: 'generation', transport: 'gateway', model, apiKey: 'k' });
    await expect(models.activateModelConfig(admin!.id, (await gateway('deepseek/deepseek-v4-flash')).id, 'plan')).rejects.toMatchObject({ message: 'no_vision' });
    const down = await gateway('catalog/down');
    await expect(models.activateModelConfig(admin!.id, down.id, 'plan')).rejects.toMatchObject({ message: 'vision_unknown' });
    /* A catalog answer is kept on the entry, so an outage later falls back to it. */
    const vision = await gateway('google/gemini-3.5-flash');
    expect(vision.readsImages).toBe(true);
    expect((await db().select().from(schema.modelConfig).where(eq(schema.modelConfig.id, vision.id)))[0]!.supportsImages).toBe(true);
    await db().update(schema.modelConfig).set({ supportsImages: true }).where(eq(schema.modelConfig.id, down.id));
    await models.activateModelConfig(admin!.id, down.id, 'plan');
    await models.activateModelConfig(admin!.id, vision.id, 'plan');
    await restore();
  });
});
