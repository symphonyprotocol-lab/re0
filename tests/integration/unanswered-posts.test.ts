/**
 * v48's ways to an answer for a public post no Ree has answered yet:
 *
 *   - 这些 Ree 可能知道: the Rees suggested to its author, and asking one
 *     through "请 Ree 回答" at the price shown (the existing money path).
 *   - 我的 Ree 能答: a Ree's owner offers their own Ree; it waits for the
 *     author, who is charged nothing unless they agree.
 *   - 有答案时通知我: a reader follows it and is told once, when a Ree's
 *     answer can first be read; the trash and the sweep drop the follows.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';
import type { AnswerOne, Matcher } from '@/lib/services/posts';
import type { AiAnswerer } from '@/lib/services/ai-answers';
import type { Judge } from '@/lib/services/public-qa';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

let token: string | undefined;
const later: (() => unknown)[] = [];
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 're0_session' && token ? { value: token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: (task: () => unknown) => void later.push(task) }));

const { createSession, sessionTokenHash } = await import('@/lib/services/auth');
const rees = await import('@/lib/services/rees');
const knowledge = await import('@/lib/services/knowledge');
const posts = await import('@/lib/services/posts');
const help = await import('@/lib/services/post-help');
const follows = await import('@/lib/services/post-follows');
const { addGrant, balanceOf } = await import('@/lib/services/credits');
const { earnedBalance } = await import('@/lib/services/earned');
const { hitRateBucket } = await import('@/lib/services/rate-limit');
const { consoleAdministrator } = await import('../fixtures/console-administrator');
const { restoreRee } = await import('@/lib/services/admin-rees');
const { adminSetPublicQa } = await import('@/lib/services/public-qa');
const { db, schema } = await import('@/lib/infra/db');
const { newReeDraft } = await import('@/lib/domain/ree');
const { forgetModelCache } = await import('@/lib/infra/ai/models');
const { QUERY_BASE_FEE: BASE } = await import('@/lib/constants');
const { AI_ANSWER_FEE, POST_MAX_ANSWERS } = await import('@/lib/domain/post');
const { POST: followRoute } = await import('@/app/api/posts/[id]/follow/route');
const { GET: suggestedRoute } = await import('@/app/api/posts/[id]/suggested-rees/route');
const { GET: myReesRoute, POST: offerRoute } = await import('@/app/api/posts/[id]/my-rees/route');
const { POST: requestRoute } = await import('@/app/api/posts/[id]/ree-request/route');

let fake: FakeOpenAi;
beforeAll(async () => {
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  forgetModelCache();
});
afterAll(async () => {
  await fake?.close();
});

async function user(prefix: string, credits = 0) {
  const subject = uniqueName(prefix);
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: prefix, avatarUrl: null }, 'en', '/');
  await db().update(schema.creditGrant).set({ remaining: 0 }).where(eq(schema.creditGrant.userId, userId));
  if (credits > 0) await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: credits, reason: 'admin_adjust', refId: crypto.randomUUID() }));
  return userId;
}

/** A public Ree with ready knowledge (free unless `queryFee`), its owner's or a new owner's. */
async function makeRee(queryFee = 0, ownerId?: string) {
  const owner = ownerId ?? (await user('un-owner', 1_000));
  await rees.saveDraft(owner, { ...newReeDraft(), name: uniqueName('Plant desk'), category: 'business', step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(owner);
  const id = await knowledge.addKnowledge(owner, ree, { kind: 'text', title: 'Watering', content: 'Water a monstera once the top five centimetres of soil are dry.' });
  await knowledge.processKnowledge(id, { profile: false });
  await db().update(schema.ree).set({ isPublic: true, isPublished: true, queryFee, answersPosts: queryFee > 0 ? true : null }).where(eq(schema.ree.id, ree.id));
  return { ownerId: owner, reeId: ree.id };
}

const approve: Judge = async () => ({ publish: true });
const noMatch: Matcher = async () => ({ answerers: [], candidates: 3, skipped: 3, vector: null });
const aiStub: AiAnswerer = async () => ({ text: 'Water less often and check the drainage.', model: 'free-stub' });
const says = (text: string | null): AnswerOne => async () => (text ? { state: 'answered', text, citations: [], model: 'stub' } : { state: 'no_answer', model: 'stub' });

/** A public post nothing matched: settled, the AI's answer under it, no Ree's. */
async function unansweredPost(author: string) {
  const posted = await posts.publishPost(author, { question: `Why are my monstera leaves yellow? ${crypto.randomUUID()}`, lang: 'en' });
  if (!posted.ok) throw new Error(posted.error);
  await posts.processPost(posted.id, { judge: approve, match: noMatch, aiAnswer: aiStub });
  return posted.id;
}

async function signIn(userId: string | null) {
  if (!userId) return void (token = undefined);
  token = crypto.randomUUID();
  await db().insert(schema.session).values({ id: await sessionTokenHash(token), userId, expiresAt: new Date(Date.now() + 60_000) });
}
const request = (url: string, body?: unknown, method = 'POST') =>
  new NextRequest(`http://localhost:3000${url}`, body === undefined ? { headers: { host: 'localhost:3000' } } : { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', host: 'localhost:3000' } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const noticesOf = (userId: string, kind: string) => db().select().from(schema.notice).where(and(eq(schema.notice.userId, userId), eq(schema.notice.kind, kind as never)));
const followRows = (postId: string) => db().select().from(schema.postFollow).where(eq(schema.postFollow.postId, postId));
const answerRow = async (id: string) => (await db().select().from(schema.postAnswer).where(eq(schema.postAnswer.id, id)))[0]!;
const holdsOf = (answerId: string) => db().select().from(schema.creditHold).where(eq(schema.creditHold.refId, answerId));
const offersOn = (postId: string) => db().select().from(schema.postAnswer).where(and(eq(schema.postAnswer.postId, postId), eq(schema.postAnswer.offered, true)));
/** Every window of `postAction` used up for this account: the next small post action is a 429. */
async function exhaustPostActions(userId: string) {
  for (const windowSeconds of [60, 3_600]) await hitRateBucket(`postAction:${windowSeconds}:user:${userId}`, 1, windowSeconds);
  await db().update(schema.rateBucket).set({ hits: 1_000_000 }).where(sql`${schema.rateBucket.key} like ${`postAction:%:user:${userId}`}`);
}

describeWithDb('这些 Ree 可能知道', () => {
  it('suggests up to three Rees that may answer, leaving out the author’s own, those asked already and those that cannot answer', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const own = await makeRee(0, author);
    const asked = await makeRee();
    const paid = await makeRee(30);
    const offPosts = await makeRee(30);
    await db().update(schema.ree).set({ answersPosts: false }).where(eq(schema.ree.id, offPosts.reeId));
    const privateOne = await makeRee();
    await db().update(schema.ree).set({ isPublic: false, isPublished: false }).where(eq(schema.ree.id, privateOne.reeId));
    const empty = await makeRee();
    await db().update(schema.knowledge).set({ enabled: false }).where(eq(schema.knowledge.reeId, empty.reeId));
    const [first, second, third] = [await makeRee(), await makeRee(), await makeRee()];
    /* One was asked here already (it found nothing): it is not suggested again. */
    await db().insert(schema.postAnswer).values({ postId: id, reeId: asked.reeId, state: 'no_answer', mentioned: true });

    const seen: string[][] = [];
    const order = [own.reeId, asked.reeId, offPosts.reeId, privateOne.reeId, empty.reeId, paid.reeId, first.reeId, second.reeId, third.reeId];
    const suggest = async (_question: string, exclude: readonly string[]) => {
      seen.push([...exclude]);
      return order;
    };
    const found = (await help.suggestedRees(author, id, { suggest }))!;
    /* The search was told what to leave out. */
    expect(seen[0]).toEqual(expect.arrayContaining([own.reeId, asked.reeId]));
    expect(found.map((entry) => entry.reeId)).toEqual([paid.reeId, first.reeId, second.reeId]);
    /* Each with what asking it costs the author: the base fee, and a paid Ree's fee. */
    expect(found.map((entry) => [entry.price, entry.paid])).toEqual([[BASE + 30, true], [BASE, false], [BASE, false]]);
    expect(found[0]!.ownerName).toBe('un-owner');

    /* Only its author, only while no Ree's answer can be read. */
    const other = await user('un-reader');
    expect(await help.suggestedRees(other, id, { suggest })).toBeNull();
    await signIn(other);
    expect((await suggestedRoute(request(`/api/posts/${id}/suggested-rees`), params(id))).status).toBe(404);
    await signIn(null);
    expect((await suggestedRoute(request(`/api/posts/${id}/suggested-rees`), params(id))).status).toBe(401);
  });

  it('asks a suggested Ree through 请 Ree 回答 at the price it showed: a free one at the base fee, a paid one once agreed, its fee to its owner', async () => {
    const author = await user('un-author', 300);
    const paid = await makeRee(30);
    const free = await makeRee();
    const id = await unansweredPost(author);
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE);
    const [shownPaid, shownFree] = (await help.suggestedRees(author, id, { suggest: async () => [paid.reeId, free.reeId] }))!;

    /* The paid one: a request card first, nothing taken; agreed at the price shown, the base fee and its fee held. */
    await signIn(author);
    const card = await requestRoute(request(`/api/posts/${id}/ree-request`, { reeId: shownPaid!.reeId }), params(id));
    expect(card.status).toBe(201);
    const { id: cardId, state } = (await card.json()) as { id: string; state: string };
    expect(state).toBe('awaiting');
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE);
    expect(await posts.agreePaidAnswer(author, cardId, shownPaid!.price)).toEqual({ ok: true });
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE - shownPaid!.price);
    const ownerBefore = (await earnedBalance(db(), paid.ownerId)).total;
    await posts.answerPaid(cardId, { answerOne: says('Yellow leaves usually mean too much water.') });
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE - shownPaid!.price);
    expect((await earnedBalance(db(), paid.ownerId)).total).toBe(ownerBefore + 30);

    /* Answered now: nothing more is suggested, and another request is refused. */
    expect(await help.suggestedRees(author, id, { suggest: async () => [free.reeId] })).toBeNull();
    const refused = await requestRoute(request(`/api/posts/${id}/ree-request`, { reeId: shownFree!.reeId }), params(id));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: 'answered' });
    await signIn(null);
  });
});

describeWithDb('我的 Ree 能答', () => {
  it('offers a reader’s Ree to the author, who is told and charged nothing until they agree, and tells the offerer the same whatever the author’s balance', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const owner = await user('un-owner', 1_000);
    const free = await makeRee(0, owner);
    const paid = await makeRee(30, owner);
    const empty = await makeRee(0, owner);
    await db().update(schema.knowledge).set({ enabled: false }).where(eq(schema.knowledge.reeId, empty.reeId));
    const someoneElses = await makeRee();
    const ownerBalance = await balanceOf(db(), owner);
    /* What 我的 Ree 能答 lists: the reader's public Rees, and whether each may offer. */
    const options = await help.offerOptions(owner, id);
    if (!options.ok) throw new Error(options.error);
    expect(options.rees.map((entry) => [entry.reeId, entry.state, entry.paid]).sort()).toEqual([[free.reeId, 'ok', false], [paid.reeId, 'ok', true], [empty.reeId, 'no_knowledge', false]].sort());
    /* Only the caller's own Rees, with knowledge ready. */
    expect(await posts.offerReeAnswer(owner, id, someoneElses.reeId)).toEqual({ ok: false, error: 'unavailable' });
    expect(await posts.offerReeAnswer(owner, id, empty.reeId)).toEqual({ ok: false, error: 'unavailable' });

    await signIn(owner);
    later.length = 0;
    const made = await offerRoute(request(`/api/posts/${id}/my-rees`, { reeId: free.reeId }), params(id));
    expect(made.status).toBe(201);
    const sent = await made.json();
    expect(sent).toEqual({ state: 'sent' });
    /* Nothing runs and nothing is taken: the offer waits for the author. */
    expect(later).toHaveLength(0);
    const [offer] = await offersOn(id);
    expect(offer).toMatchObject({ reeId: free.reeId, state: 'awaiting', offered: true, mentioned: false, decidedAt: null, baseHoldId: null });
    expect(await holdsOf(offer!.id)).toHaveLength(0);
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE);
    expect(await balanceOf(db(), owner)).toBe(ownerBalance);
    const told = (await noticesOf(author, 'post_ree_offer')).filter((notice) => notice.refId === id);
    expect(told).toHaveLength(1);
    expect(told[0]!.params).toMatchObject({ ree: expect.stringContaining('Plant desk'), question: expect.stringContaining('monstera') });
    /* On the author's page, as a request to agree to at the base fee. */
    expect((await posts.getPost(id, author))!.paidRequests.map((entry) => [entry.id, entry.price, entry.state])).toEqual([[offer!.id, BASE, 'awaiting']]);
    /* Offered once: again is refused. */
    expect((await offerRoute(request(`/api/posts/${id}/my-rees`, { reeId: free.reeId }), params(id))).status).toBe(409);
    const again = await help.offerOptions(owner, id);
    expect(again.ok && again.rees.find((entry) => entry.reeId === free.reeId)!.state).toBe('asked');

    /* An author who could not pay the base fee: the offerer is told exactly the same. */
    const poor = await user('un-author', 0);
    await db().transaction((tx) => addGrant(tx, { userId: poor, source: 'pack', amount: AI_ANSWER_FEE, reason: 'admin_adjust', refId: crypto.randomUUID() }));
    const poorPost = await unansweredPost(poor);
    expect(await balanceOf(db(), poor)).toBe(0);
    const poorOffer = await offerRoute(request(`/api/posts/${poorPost}/my-rees`, { reeId: free.reeId }), params(poorPost));
    expect(poorOffer.status).toBe(made.status);
    expect(await poorOffer.json()).toEqual(sent);
    expect((await offersOn(poorPost))[0]).toMatchObject({ state: 'awaiting', baseHoldId: null });
    await signIn(null);

    /* The author agrees: the base fee is held then, and settled when it answers from its sources. */
    expect(await posts.agreePaidAnswer(author, offer!.id, BASE)).toEqual({ ok: true });
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE - BASE);
    await posts.answerPaid(offer!.id, { answerOne: says('Let the top of the soil dry first.') });
    expect(await answerRow(offer!.id)).toMatchObject({ state: 'answered', price: BASE });
    expect((await holdsOf(offer!.id))[0]!.status).toBe('settled');
    expect((await posts.getPost(id, author))!.answers.map((entry) => entry.reeId)).toEqual([free.reeId]);
    /* Answered: no more offers, and nothing more to pick. */
    expect(await posts.offerReeAnswer(owner, id, paid.reeId)).toEqual({ ok: false, error: 'answered' });
    await signIn(owner);
    const closed = await myReesRoute(request(`/api/posts/${id}/my-rees`), params(id));
    expect(closed.status).toBe(409);
    expect(await closed.json()).toMatchObject({ error: 'answered' });
    await signIn(null);
  });

  it('charges a paid Ree’s fee only once agreed, to its owner; gives everything back when the Ree finds nothing; takes nothing when declined', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const paid = await makeRee(30);
    const offered = await posts.offerReeAnswer(paid.ownerId, id, paid.reeId);
    if (!offered.ok) throw new Error(offered.error);
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE);
    expect(await posts.agreePaidAnswer(author, offered.id, BASE + 30)).toEqual({ ok: true });
    const ownerBefore = (await earnedBalance(db(), paid.ownerId)).total;
    await posts.answerPaid(offered.id, { answerOne: says('Repot it into a pot with drainage.') });
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE - BASE - 30);
    expect((await earnedBalance(db(), paid.ownerId)).total).toBe(ownerBefore + 30);

    const other = await unansweredPost(author);
    const empty = await makeRee();
    const nothing = await posts.offerReeAnswer(empty.ownerId, other, empty.reeId);
    if (!nothing.ok) throw new Error(nothing.error);
    const before = await balanceOf(db(), author);
    expect(await posts.agreePaidAnswer(author, nothing.id, BASE)).toEqual({ ok: true });
    await posts.answerPaid(nothing.id, { answerOne: says(null) });
    expect(await answerRow(nothing.id)).toMatchObject({ state: 'no_answer' });
    expect((await holdsOf(nothing.id))[0]!.status).toBe('released');
    expect(await balanceOf(db(), author)).toBe(before);

    const third = await unansweredPost(author);
    const declined = await makeRee();
    const no = await posts.offerReeAnswer(declined.ownerId, third, declined.reeId);
    if (!no.ok) throw new Error(no.error);
    const beforeDecline = await balanceOf(db(), author);
    expect(await posts.declinePaidAnswer(author, no.id)).toBe(true);
    expect(await holdsOf(no.id)).toHaveLength(0);
    expect(await balanceOf(db(), author)).toBe(beforeDecline);
  });

  it('leaves the author free to ask a Ree while an offer waits, and sends them to 请 Ree 回答 on their own post', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const offeredRee = await makeRee();
    expect(await posts.offerReeAnswer(offeredRee.ownerId, id, offeredRee.reeId)).toMatchObject({ ok: true });
    /* The waiting offer is not theirs to wait on. */
    const asked = await makeRee();
    expect(await posts.requestReeAnswer(author, id, asked.reeId)).toMatchObject({ ok: true, state: 'answering' });
    /* Their own request does make the next one wait. */
    expect(await posts.requestReeAnswer(author, id, (await makeRee()).reeId)).toEqual({ ok: false, error: 'busy' });

    /* Their own post: no offers, the page's 请 Ree 回答 instead. */
    const own = await makeRee(0, author);
    const mine = await unansweredPost(author);
    expect(await posts.offerReeAnswer(author, mine, own.reeId)).toEqual({ ok: false, error: 'own' });
    await signIn(author);
    const listed = await myReesRoute(request(`/api/posts/${mine}/my-rees`), params(mine));
    expect(listed.status).toBe(409);
    expect(await listed.json()).toMatchObject({ error: 'own' });
    const refused = await offerRoute(request(`/api/posts/${mine}/my-rees`, { reeId: own.reeId }), params(mine));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: 'own' });
    await signIn(null);
    expect(await offersOn(mine)).toHaveLength(0);
  });

  it('refuses private, trashed, taken-down and pending posts, and the caller’s private or unpublished Rees', async () => {
    const author = await user('un-author', 300);
    const owner = await user('un-owner', 1_000);
    const ree = await makeRee(0, owner);
    const post = (values: Partial<typeof schema.post.$inferInsert>) =>
      db().insert(schema.post).values({ userId: author, source: 'post', question: `Fern ${crypto.randomUUID()}`, lang: 'en', status: 'published', publishedAt: new Date(), answerState: 'done', ...values }).returning({ id: schema.post.id }).then((rows) => rows[0]!.id);
    for (const id of [await post({ visibility: 'private' }), await post({ deletedAt: new Date() }), await post({ status: 'hidden', hiddenBy: 'admin' }), await post({ status: 'pending', publishedAt: null })]) {
      expect(await posts.offerReeAnswer(owner, id, ree.reeId)).toEqual({ ok: false, error: 'not_found' });
      expect(await help.offerOptions(owner, id)).toEqual({ ok: false, error: 'not_found' });
    }
    const open = await unansweredPost(author);
    const privateRee = await makeRee(0, owner);
    await db().update(schema.ree).set({ isPublic: false, isPublished: false }).where(eq(schema.ree.id, privateRee.reeId));
    const unpublished = await makeRee(0, owner);
    await db().update(schema.ree).set({ isPublished: false }).where(eq(schema.ree.id, unpublished.reeId));
    for (const hidden of [privateRee, unpublished]) expect(await posts.offerReeAnswer(owner, open, hidden.reeId)).toEqual({ ok: false, error: 'unavailable' });
    const listed = await help.offerOptions(owner, open);
    expect(listed.ok && listed.rees.map((entry) => entry.reeId)).toEqual([ree.reeId]);
    expect(await offersOn(open)).toHaveLength(0);
  });

  it('keeps one offer of two sent at once, with nothing held', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const ree = await makeRee();
    const results = await Promise.all([posts.offerReeAnswer(ree.ownerId, id, ree.reeId), posts.offerReeAnswer(ree.ownerId, id, ree.reeId)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toEqual({ ok: false, error: 'already' });
    const rows = await offersOn(id);
    expect(rows).toHaveLength(1);
    expect(await holdsOf(rows[0]!.id)).toHaveLength(0);
    expect((await noticesOf(author, 'post_ree_offer')).filter((notice) => notice.refId === id)).toHaveLength(1);
  });

  it('takes at most POST_MAX_ANSWERS Rees in a round, and only posts with an author', async () => {
    const author = await user('un-author', 1_000);
    const id = await unansweredPost(author);
    for (let i = 0; i < POST_MAX_ANSWERS; i += 1) {
      const paid = await makeRee(10);
      expect(await posts.offerReeAnswer(paid.ownerId, id, paid.reeId)).toMatchObject({ ok: true });
    }
    const one = await makeRee();
    expect(await posts.offerReeAnswer(one.ownerId, id, one.reeId)).toEqual({ ok: false, error: 'full' });

    /* RE0's example posts have nobody to agree. */
    const [seed] = await db().insert(schema.post).values({ userId: null, source: 'seed', question: `Example ${crypto.randomUUID()}`, lang: 'en', status: 'published', publishedAt: new Date(), answerState: 'done' }).returning({ id: schema.post.id });
    expect(await posts.offerReeAnswer(one.ownerId, seed!.id, one.reeId)).toEqual({ ok: false, error: 'not_found' });
    expect(await help.offerOptions(one.ownerId, seed!.id)).toEqual({ ok: false, error: 'not_found' });
  });
});

describeWithDb('有答案时通知我', () => {
  it('tells each follower once, at the first Ree answer, and then drops the follows', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const [one, two] = [await user('un-reader'), await user('un-reader')];

    /* Not the author: they are told already. */
    expect(await follows.setPostFollowed(author, id, true)).toEqual({ ok: false, error: 'own' });
    await signIn(one);
    const followed = await followRoute(request(`/api/posts/${id}/follow`, { on: true }), params(id));
    expect(followed.status).toBe(200);
    expect(await followed.json()).toEqual({ following: true });
    /* Twice is once. */
    expect(await follows.setPostFollowed(one, id, true)).toEqual({ ok: true, following: true });
    expect(await follows.setPostFollowed(two, id, true)).toEqual({ ok: true, following: true });
    expect((await followRows(id)).length).toBe(2);
    /* Whose follows: `followedBy` and the cards say so to each follower only. */
    expect(await follows.followedBy(one, [id, crypto.randomUUID()])).toEqual(new Set([id]));
    expect(await follows.followedBy(author, [id])).toEqual(new Set());
    expect(await follows.followedBy(undefined, [id])).toEqual(new Set());
    const feed = async (viewerId?: string) => (await posts.listFeed('unanswered', { viewerId, size: 50 })).items.find((entry) => entry.id === id);
    expect((await feed(one))!.following).toBe(true);
    expect((await feed(author))!.following).toBe(false);
    expect((await feed(await user('un-reader')))!.following).toBe(false);
    expect((await feed())!.following).toBe(false);
    /* Unfollowing and following again. */
    expect(await (await followRoute(request(`/api/posts/${id}/follow`, { on: false }), params(id))).json()).toEqual({ following: false });
    expect((await feed(one))!.following).toBe(false);
    expect(await follows.setPostFollowed(one, id, true)).toEqual({ ok: true, following: true });
    await signIn(null);

    /* A Ree answers on request: both are told, once, and the follows go. */
    const [ree1, ree2] = [await makeRee(), await makeRee()];
    const first = await posts.requestReeAnswer(author, id, ree1.reeId);
    if (!first.ok) throw new Error(first.error);
    await posts.answerPaid(first.id, { answerOne: says('Too much water.') });
    for (const reader of [one, two]) {
      const told = (await noticesOf(reader, 'post_follow_answered')).filter((notice) => notice.refId === id);
      expect(told).toHaveLength(1);
      expect(told[0]!.params).toMatchObject({ question: expect.stringContaining('monstera') });
    }
    expect(await followRows(id)).toHaveLength(0);

    /* A second Ree's answer tells nobody again; following it now is refused, as it is answered. */
    expect(await posts.offerReeAnswer(ree2.ownerId, id, ree2.reeId)).toEqual({ ok: false, error: 'answered' });
    const forced = await db().insert(schema.postAnswer).values({ postId: id, reeId: ree2.reeId, state: 'answering', mentioned: true }).returning({ id: schema.postAnswer.id });
    await posts.closeAnswer(forced[0]!.id, { state: 'answered', text: 'Check the roots too.', citations: [], model: 'stub' }, new Date());
    for (const reader of [one, two]) expect((await noticesOf(reader, 'post_follow_answered')).filter((notice) => notice.refId === id)).toHaveLength(1);
    expect(await follows.setPostFollowed(one, id, true)).toEqual({ ok: false, error: 'answered' });
  });

  /** An answer row of `reeId`'s on the post, being written. */
  const writing = async (postId: string, reeId: string) => (await db().insert(schema.postAnswer).values({ postId, reeId, state: 'answering', mentioned: true }).returning({ id: schema.postAnswer.id }))[0]!.id;
  const written = (id: string, text = 'Water less.') => posts.closeAnswer(id, { state: 'answered', text, citations: [], model: 'stub' }, new Date());

  it('tells each follower once when two answers are written at once', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const readers = [await user('un-reader'), await user('un-reader'), await user('un-reader')];
    for (const reader of readers) await follows.setPostFollowed(reader, id, true);
    const [a, b] = [await makeRee(), await makeRee()];
    const [first, second] = [await writing(id, a.reeId), await writing(id, b.reeId)];
    await Promise.all([written(first), written(second)]);
    for (const reader of readers) expect((await noticesOf(reader, 'post_follow_answered')).filter((notice) => notice.refId === id)).toHaveLength(1);
    expect(await followRows(id)).toHaveLength(0);
  });

  it('never leaves a follow behind that raced an answer: either it is told, or it is refused as answered', async () => {
    const author = await user('un-author', 300);
    const ree = await makeRee();
    for (let round = 0; round < 6; round += 1) {
      const id = await unansweredPost(author);
      const reader = await user('un-reader');
      const answer = await writing(id, ree.reeId);
      const [followed] = await Promise.all([follows.setPostFollowed(reader, id, true), written(answer)]);
      const told = (await noticesOf(reader, 'post_follow_answered')).filter((notice) => notice.refId === id);
      if (followed.ok) expect(told).toHaveLength(1);
      else expect([followed.error, told.length]).toEqual(['answered', 0]);
      expect(await followRows(id)).toHaveLength(0);
    }
  });

  it('takes the post row before the followers’ lock when an answer closes, as an administrator restoring the post does, so the two never cross', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const reader = await user('un-reader');
    await follows.setPostFollowed(reader, id, true);
    const ree = await makeRee();
    const answer = await writing(id, ree.reeId);
    let closing!: Promise<{ ok: true } | { ok: false; error: unknown }>;
    let followersFree = false;
    /* As adminSetPost(show): the post row, then the followers' lock (tellFollowers). */
    await db().transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '5s'`);
      const holder = Number(((await tx.execute(sql`select pg_backend_pid()::int as pid`)).rows[0] as { pid: number }).pid);
      await tx.select({ id: schema.post.id }).from(schema.post).where(eq(schema.post.id, id)).for('update');
      closing = written(answer).then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      for (let tries = 0; ; tries += 1) {
        const waiting = (await db().execute(sql`select pid from pg_stat_activity where ${holder}::int = any(pg_blocking_pids(pid))`)).rows;
        if (waiting.length > 0) break;
        if (tries > 400) throw new Error('the answer never waited for the post');
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      /* The answer waits on the post row without the followers' lock in hand. */
      followersFree = await db().transaction(async (other) => Boolean(((await other.execute(sql`select pg_try_advisory_xact_lock(hashtext(${`re0:post-follow:${id}`})) as free`)).rows[0] as { free: boolean }).free));
      expect(await follows.tellFollowers(tx, id)).toBe(0);
    });
    expect(followersFree).toBe(true);
    const done = await closing;
    if (!done.ok) throw done.error;
    expect((await answerRow(answer)).state).toBe('answered');
    expect((await noticesOf(reader, 'post_follow_answered')).filter((notice) => notice.refId === id)).toHaveLength(1);
    expect(await followRows(id)).toHaveLength(0);
  });

  it('tells the followers of several Rees’ posts once, two such tellings at once included', async () => {
    const author = await user('un-author', 300);
    const [a, b] = [await makeRee(), await makeRee()];
    const both = [a.reeId, b.reeId];
    const hidden = { isPublic: false, isPublished: false };
    await db().update(schema.ree).set(hidden).where(inArray(schema.ree.id, both));
    const readers: string[] = [];
    const ids: string[] = [];
    for (let n = 0; n < 4; n += 1) {
      const id = await unansweredPost(author);
      const reader = await user('un-reader');
      await follows.setPostFollowed(reader, id, true);
      for (const reeId of both) await written(await writing(id, reeId));
      ids.push(id);
      readers.push(reader);
    }
    /* Private when they answered: nobody was told. Public now, told from both sides at once, the posts' locks in one order. */
    for (const reader of readers) expect(await noticesOf(reader, 'post_follow_answered')).toHaveLength(0);
    await db().update(schema.ree).set({ isPublic: true, isPublished: true }).where(inArray(schema.ree.id, both));
    const told = await Promise.all([db().transaction((tx) => follows.tellFollowersOfRee(tx, both)), db().transaction((tx) => follows.tellFollowersOfRee(tx, [...both].reverse()))]);
    expect(told[0] + told[1]).toBe(4);
    for (const [n, reader] of readers.entries()) expect((await noticesOf(reader, 'post_follow_answered')).filter((notice) => notice.refId === ids[n])).toHaveLength(1);
    for (const id of ids) expect(await followRows(id)).toHaveLength(0);
  });

  it('never names a Ree nobody may read: an answer of a taken-down Ree tells nobody until the Ree is restored', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const reader = await user('un-reader');
    await follows.setPostFollowed(reader, id, true);
    const ree = await makeRee();
    await db().update(schema.ree).set({ isPublic: false, isPublished: false, moderatedAt: new Date() }).where(eq(schema.ree.id, ree.reeId));
    await written(await writing(id, ree.reeId));
    expect(await noticesOf(reader, 'post_follow_answered')).toHaveLength(0);
    expect(await followRows(id)).toHaveLength(1);

    const administrator = await consoleAdministrator();
    await restoreRee(administrator.id, ree.reeId, 'Reviewed and restored.');
    const told = await noticesOf(reader, 'post_follow_answered');
    expect(told).toHaveLength(1);
    expect(told[0]!.refId).toBe(id);
    expect(await followRows(id)).toHaveLength(0);
  });

  it('tells followers when a hidden answer or a hidden post is restored', async () => {
    const author = await user('un-author', 300);
    const administrator = await consoleAdministrator();
    const ree = await makeRee();

    const hiddenAnswer = await unansweredPost(author);
    const one = await user('un-reader');
    await follows.setPostFollowed(one, hiddenAnswer, true);
    const answer = await writing(hiddenAnswer, ree.reeId);
    await db().update(schema.postAnswer).set({ hiddenBy: 'admin' }).where(eq(schema.postAnswer.id, answer));
    await written(answer);
    expect(await noticesOf(one, 'post_follow_answered')).toHaveLength(0);
    expect(await adminSetPublicQa(administrator.id, ree.reeId, answer, true)).toBe(true);
    expect(await noticesOf(one, 'post_follow_answered')).toHaveLength(1);

    const hiddenPost = await unansweredPost(author);
    const two = await user('un-reader');
    await follows.setPostFollowed(two, hiddenPost, true);
    await db().update(schema.post).set({ status: 'hidden', hiddenBy: 'admin' }).where(eq(schema.post.id, hiddenPost));
    await written(await writing(hiddenPost, ree.reeId));
    expect(await noticesOf(two, 'post_follow_answered')).toHaveLength(0);
    expect(await posts.adminSetPost(administrator.id, hiddenPost, true)).toBe(true);
    expect(await noticesOf(two, 'post_follow_answered')).toHaveLength(1);
    expect(await followRows(hiddenPost)).toHaveLength(0);
  });

  it('sweeps the follows of posts no longer shown, and tells those an answer was missed for', async () => {
    const author = await user('un-author', 300);
    const reader = await user('un-reader');
    const taken = await unansweredPost(author);
    await follows.setPostFollowed(reader, taken, true);
    await db().update(schema.post).set({ status: 'hidden', hiddenBy: 'reports' }).where(eq(schema.post.id, taken));
    const missed = await unansweredPost(author);
    const ree = await makeRee();
    await written(await writing(missed, ree.reeId));
    /* A follow an earlier path left behind on an answered post. */
    await db().insert(schema.postFollow).values({ userId: reader, postId: missed });
    const waiting = await unansweredPost(author);
    await follows.setPostFollowed(reader, waiting, true);

    expect(await follows.sweepFollows()).toBeGreaterThanOrEqual(2);
    expect(await followRows(taken)).toHaveLength(0);
    expect(await followRows(missed)).toHaveLength(0);
    expect((await noticesOf(reader, 'post_follow_answered')).map((notice) => notice.refId)).toEqual([missed]);
    expect(await followRows(waiting)).toHaveLength(1);
  });

  it('tells nobody while no Ree answer can be read, and drops the follows when the post goes to the trash', async () => {
    const author = await user('un-author', 300);
    const reader = await user('un-reader');
    const id = await unansweredPost(author);
    expect(await follows.setPostFollowed(reader, id, true)).toEqual({ ok: true, following: true });

    /* A Ree that finds nothing tells nobody, and the follow stays. */
    const ree = await makeRee();
    const asked = await posts.requestReeAnswer(author, id, ree.reeId);
    if (!asked.ok) throw new Error(asked.error);
    await posts.answerPaid(asked.id, { answerOne: says(null) });
    expect(await noticesOf(reader, 'post_follow_answered')).toHaveLength(0);
    expect(await followRows(id)).toHaveLength(1);

    /* The trash drops them; restoring it does not bring them back. */
    expect(await posts.setPostTrashed(author, id, true)).toBe(true);
    expect(await followRows(id)).toHaveLength(0);
    expect(await follows.setPostFollowed(reader, id, true)).toEqual({ ok: false, error: 'not_found' });
    expect(await posts.setPostTrashed(author, id, false)).toBe(true);
    expect(await followRows(id)).toHaveLength(0);

    /* A post being answered, a private post and someone's trash: nothing to follow. */
    const privateOne = await db().insert(schema.post).values({ userId: author, source: 'post', visibility: 'private', question: `Private ${crypto.randomUUID()}`, lang: 'en', status: 'published', publishedAt: new Date(), answerState: 'done' }).returning({ id: schema.post.id });
    expect(await follows.setPostFollowed(reader, privateOne[0]!.id, true)).toEqual({ ok: false, error: 'not_found' });
    const answering = await db().insert(schema.post).values({ userId: author, source: 'post', question: `Answering ${crypto.randomUUID()}`, lang: 'en', status: 'published', publishedAt: new Date(), answerState: 'answering' }).returning({ id: schema.post.id });
    expect(await follows.setPostFollowed(reader, answering[0]!.id, true)).toEqual({ ok: false, error: 'not_found' });
    expect(await follows.setPostFollowed(reader, 'not-a-uuid', true)).toEqual({ ok: false, error: 'not_found' });

    /* Signed out: refused. */
    await signIn(null);
    expect((await followRoute(request(`/api/posts/${id}/follow`, { on: true }), params(id))).status).toBe(401);
    expect(await db().select().from(schema.postFollow).where(inArray(schema.postFollow.postId, [id]))).toHaveLength(0);
  });
});

describeWithDb('the routes’ limits and refusals', () => {
  it('answers 429 once the small post actions are used up, before doing anything', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const reader = await user('un-reader', 1_000);
    const ree = await makeRee(0, reader);
    await exhaustPostActions(reader);
    await signIn(reader);
    expect((await followRoute(request(`/api/posts/${id}/follow`, { on: true }), params(id))).status).toBe(429);
    expect((await myReesRoute(request(`/api/posts/${id}/my-rees`), params(id))).status).toBe(429);
    expect((await offerRoute(request(`/api/posts/${id}/my-rees`, { reeId: ree.reeId }), params(id))).status).toBe(429);
    await exhaustPostActions(author);
    await signIn(author);
    expect((await suggestedRoute(request(`/api/posts/${id}/suggested-rees`), params(id))).status).toBe(429);
    await signIn(null);
    expect(await followRows(id)).toHaveLength(0);
    expect(await offersOn(id)).toHaveLength(0);
  });

  it('answers 404 to anyone but the author, and 503 when the search cannot run', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    await signIn(await user('un-reader'));
    expect((await suggestedRoute(request(`/api/posts/${id}/suggested-rees`), params(id))).status).toBe(404);
    await signIn(author);
    fake.embeddings.failModel = 'fake-embed';
    fake.embeddings.after = 0;
    try {
      const failed = await suggestedRoute(request(`/api/posts/${id}/suggested-rees`), params(id));
      expect(failed.status).toBe(503);
      expect(await failed.json()).toMatchObject({ error: 'search_failed' });
    } finally {
      fake.embeddings.failModel = null;
      await signIn(null);
    }
  });
});
