/**
 * Posts that only a refusal answered are not indexed: left out of the posts
 * sitemap (lib/services/posts.ts `hasIndexableAnswer`, in Postgres) and
 * `noindex` on their page (`postCover().indexable` → lib/og/post-meta.ts,
 * in JavaScript). A refusal is a shown answer marked `uncovered`, or one
 * that opens by saying its sources lack what was asked
 * (lib/domain/answer.ts `isRefusal`). The two sides must agree.
 */
import { describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { publishForTest } from '../fixtures/publish';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const rees = await import('@/lib/services/rees');
const posts = await import('@/lib/services/posts');
const { db, schema } = await import('@/lib/infra/db');
const { newReeDraft } = await import('@/lib/domain/ree');
const { postMetadata } = await import('@/lib/og/post-meta');
const { POSTS_PER_SITEMAP, sitemapPart } = await import('@/lib/sitemaps');

async function person() {
  const subject = uniqueName('p');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: subject, avatarUrl: null }, 'en', '/');
  return userId;
}

async function publicRee(ownerId: string) {
  await rees.saveDraft(ownerId, { ...newReeDraft(), name: uniqueName('Indexing').slice(0, 40), description: 'A Ree that answers posts.', category: 'business', isPublic: true, step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(ownerId);
  await publishForTest(ownerId, ree.id);
  return ree.id;
}

type Reply = { reeId: string; text: string; uncovered?: boolean; hidden?: boolean };

/** A public, published post with these answers in its first round. */
async function postWith(userId: string, replies: Reply[], { question = uniqueName('Question'), lang = 'en' as 'zh' | 'en' } = {}) {
  const [post] = await db().insert(schema.post).values({
    userId, source: 'post', question, lang, visibility: 'public', status: 'published', publishedAt: new Date(), answerState: 'done',
  }).returning({ id: schema.post.id });
  for (const reply of replies) {
    await db().insert(schema.postAnswer).values({
      postId: post!.id, reeId: reply.reeId, state: 'answered', text: reply.text, answeredAt: new Date(), uncovered: reply.uncovered ?? false, hiddenBy: reply.hidden ? 'owner' : null,
    });
  }
  return post!.id;
}

/** Whether Postgres counts the post as indexable, the way the sitemap reads it. */
async function inSitemap(id: string): Promise<boolean> {
  const rows = await db().select({ id: schema.post.id }).from(schema.post).where(and(eq(schema.post.id, id), posts.visiblePost(), posts.hasIndexableAnswer()));
  return rows.length === 1;
}

describeWithDb('indexing a post a refusal answered', () => {
  it('leaves out of the sitemap, and noindexes, a post whose every shown answer is a refusal; JavaScript and Postgres agree', async () => {
    const owner = await person();
    const [one, two] = [await publicRee(owner), await publicRee(owner)];
    const refusal = 'I cannot answer this from my sources.';
    const gap = 'The provided passages do not mention Horace Bleackley; they describe the trial itself [1].';
    const answer = 'Tea reached Japan in the ninth century [1].';
    const cases = {
      uncovered: { id: await postWith(owner, [{ reeId: one, text: refusal, uncovered: true }]), indexed: false },
      opensWithGap: { id: await postWith(owner, [{ reeId: one, text: gap }]), indexed: false },
      bothRefuse: { id: await postWith(owner, [{ reeId: one, text: refusal, uncovered: true }, { reeId: two, text: '根据提供的资料，没有关于他晚年的记载。' }]), indexed: false },
      /* A real answer hidden by its owner leaves only the refusal to read. */
      onlyRealOneHidden: { id: await postWith(owner, [{ reeId: one, text: gap }, { reeId: two, text: answer, hidden: true }]), indexed: false },
      oneAnswers: { id: await postWith(owner, [{ reeId: one, text: gap }, { reeId: two, text: answer }]), indexed: true },
      answers: { id: await postWith(owner, [{ reeId: one, text: answer }]), indexed: true },
      gapNotedLater: { id: await postWith(owner, [{ reeId: one, text: `${answer} The passages do not give a year.` }]), indexed: true },
      /* Spaces past what either side reads put the gap out of reach: still an answer, on both sides. */
      lateGap: { id: await postWith(owner, [{ reeId: one, text: `${' '.repeat(300)}The passages do not mention it.` }]), indexed: true },
    };
    for (const [name, { id, indexed }] of Object.entries(cases)) {
      expect(await inSitemap(id), name).toBe(indexed);
      const cover = await posts.postCover(id);
      expect(cover?.state, name).toBe('shown');
      if (cover?.state !== 'shown') continue;
      expect(cover.indexable > 0, name).toBe(indexed);
      expect(postMetadata(id, cover, 'en').robots, name).toEqual(indexed ? undefined : { index: false, follow: true });
      /* Still a post with a readable answer: listed and shown as before. */
      expect(cover.answers, name).toBeGreaterThan(0);
    }

    /* The sitemap's own read: every refusal-only post out, the others in. */
    const total = await posts.indexablePostCount();
    const listed = new Set<string>();
    for (let offset = 0; offset < total; offset += POSTS_PER_SITEMAP) {
      for (const row of await posts.indexablePosts({ offset, limit: POSTS_PER_SITEMAP })) listed.add(row.id);
    }
    expect(listed.size).toBe(total);
    for (const [name, { id, indexed }] of Object.entries(cases)) expect(listed.has(id), name).toBe(indexed);
  });

  it('describes a post with the first answer that is not a refusal, and with its question when there is none', async () => {
    const owner = await person();
    const [one, two] = [await publicRee(owner), await publicRee(owner)];
    const gap = 'The provided passages do not mention Horace Bleackley; they describe the trial itself [1].';
    const answer = '**Tea** reached Japan in the ninth century [1].\n\nMonks brought it from China [2].';
    const described = async (id: string) => {
      const cover = await posts.postCover(id);
      if (cover?.state !== 'shown') throw new Error('not shown');
      return { lead: cover.lead, question: cover.question, meta: postMetadata(id, cover, 'en') };
    };

    const answered = await described(await postWith(owner, [{ reeId: one, text: answer }]));
    expect(answered.lead).toBe(answer);
    expect(answered.meta.description).toBe('Tea reached Japan in the ninth century. Monks brought it from China.');
    expect(answered.meta.openGraph?.description).toBe(answered.meta.description);
    expect(answered.meta.title).toBe(answered.question);

    /* Whichever the page shows first, the refusal is passed over. */
    const mixed = await described(await postWith(owner, [{ reeId: one, text: gap }, { reeId: two, text: answer }]));
    expect(mixed.meta.description).toBe(answered.meta.description);

    for (const replies of [[], [{ reeId: one, text: gap }], [{ reeId: one, text: 'I cannot answer this from my sources.', uncovered: true }], [{ reeId: one, text: gap }, { reeId: two, text: answer, hidden: true }]] as Reply[][]) {
      const none = await described(await postWith(owner, replies));
      expect(none.lead).toBeNull();
      expect(none.meta.description).toBe(none.question);
    }
  });

  it('lists a post in the sitemap once, at the URL its page names as canonical', async () => {
    vi.stubEnv('APP_BASE_URL', 'https://re0.test');
    try {
      const owner = await person();
      const reeId = await publicRee(owner);
      const reply = [{ reeId, text: 'Tea reached Japan in the ninth century [1].' }];
      const english = await postWith(owner, reply);
      const chinese = await postWith(owner, reply, { question: `茶是什么时候传到日本的？${uniqueName('问')}`.slice(0, 60), lang: 'zh' });
      /* Asked in Chinese by someone reading the site in English: its language is not known. */
      const unknown = await postWith(owner, reply, { question: '茶是什么时候传到日本的？', lang: 'en' });

      const urls: string[] = [];
      for (let page = 1; ; page += 1) {
        const entries = await sitemapPart({ kind: 'posts', page });
        if (!entries?.length) break;
        urls.push(...entries.map((entry) => entry.url));
      }
      const listed = (id: string) => urls.filter((url) => url.endsWith(`/p/${id}`));
      expect(listed(english)).toEqual([`https://re0.test/en/p/${english}`]);
      expect(listed(chinese)).toEqual([`https://re0.test/zh/p/${chinese}`]);
      expect(listed(unknown)).toEqual([`https://re0.test/zh/p/${unknown}`, `https://re0.test/en/p/${unknown}`]);

      for (const locale of ['zh', 'en'] as const) {
        expect(postMetadata(english, await posts.postCover(english), locale).alternates).toEqual({ canonical: `https://re0.test/en/p/${english}` });
        expect(postMetadata(chinese, await posts.postCover(chinese), locale).alternates).toEqual({ canonical: `https://re0.test/zh/p/${chinese}` });
        expect(postMetadata(unknown, await posts.postCover(unknown), locale).alternates?.canonical).toBe(`https://re0.test/${locale}/p/${unknown}`);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
