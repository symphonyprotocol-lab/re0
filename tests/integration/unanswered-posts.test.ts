/**
 * v48's ways to an answer for a public post no Ree has answered yet:
 *
 *   - 这些 Ree 可能知道: the Rees suggested to its author, and asking one
 *     through "请 Ree 回答" at the price shown (the existing money path).
 *   - 我的 Ree 能答: a Ree's owner has their own Ree answer it, the author
 *     paying as for any answer to their post.
 *   - 有答案时通知我: a reader follows it and is told once, at its first
 *     Ree answer; the trash drops the follows.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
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
  it('has a free Ree of the reader’s answer at once, the author’s base fee held, settled when it answers, and tells the author', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const owner = await user('un-owner', 1_000);
    const free = await makeRee(0, owner);
    const paid = await makeRee(30, owner);
    const empty = await makeRee(0, owner);
    await db().update(schema.knowledge).set({ enabled: false }).where(eq(schema.knowledge.reeId, empty.reeId));
    const someoneElses = await makeRee();
    const ownerBalance = await balanceOf(db(), owner);
    /* What 我的 Ree 能答 lists: the reader's public Rees, and whether each may answer. */
    const options = (await help.offerOptions(owner, id))!;
    expect(options.map((entry) => [entry.reeId, entry.state, entry.paid]).sort()).toEqual([[free.reeId, 'ok', false], [paid.reeId, 'ok', true], [empty.reeId, 'no_knowledge', false]].sort());
    /* Only the caller's own Rees, with knowledge ready. */
    expect(await posts.offerReeAnswer(owner, id, someoneElses.reeId)).toEqual({ ok: false, error: 'unavailable' });
    expect(await posts.offerReeAnswer(owner, id, empty.reeId)).toEqual({ ok: false, error: 'unavailable' });

    await signIn(owner);
    later.length = 0;
    const made = await offerRoute(request(`/api/posts/${id}/my-rees`, { reeId: free.reeId }), params(id));
    expect(made.status).toBe(201);
    const { id: answerId, state } = (await made.json()) as { id: string; state: string };
    expect(state).toBe('answering');
    expect(later).toHaveLength(1);
    later.length = 0;
    /* The author pays, as for any answer to their post; the owner pays nothing. */
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE - BASE);
    expect(await balanceOf(db(), owner)).toBe(ownerBalance);
    expect((await holdsOf(answerId)).map((hold) => [hold.userId, hold.amount, hold.status])).toEqual([[author, BASE, 'held']]);
    /* Asked once: again is refused. */
    expect((await offerRoute(request(`/api/posts/${id}/my-rees`, { reeId: free.reeId }), params(id))).status).toBe(409);
    expect((await help.offerOptions(owner, id))!.find((entry) => entry.reeId === free.reeId)!.state).toBe('asked');

    await posts.answerPaid(answerId, { answerOne: says('Let the top of the soil dry first.') });
    expect(await answerRow(answerId)).toMatchObject({ state: 'answered', price: BASE });
    expect((await holdsOf(answerId))[0]!.status).toBe('settled');
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE - BASE);
    /* Out of 待回答, and the author is told (they did not ask for it). */
    expect((await posts.getPost(id, author))!.answers.map((entry) => entry.reeId)).toEqual([free.reeId]);
    expect((await noticesOf(author, 'post_answered')).filter((notice) => notice.refId === id)).toHaveLength(1);
    /* Answered: no more offers, and nothing more to pick. */
    expect(await posts.offerReeAnswer(owner, id, paid.reeId)).toEqual({ ok: false, error: 'answered' });
    expect((await myReesRoute(request(`/api/posts/${id}/my-rees`), params(id))).status).toBe(404);
    await signIn(null);
  });

  it('gives the author’s base fee back when the Ree finds nothing, and charges nothing', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const free = await makeRee();
    const made = await posts.offerReeAnswer(free.ownerId, id, free.reeId);
    if (!made.ok) throw new Error(made.error);
    await posts.answerPaid(made.id, { answerOne: says(null) });
    expect(await answerRow(made.id)).toMatchObject({ state: 'no_answer' });
    expect((await holdsOf(made.id))[0]!.status).toBe('released');
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE);
    expect((await noticesOf(author, 'post_answered')).filter((notice) => notice.refId === id)).toHaveLength(0);
  });

  it('makes a paid Ree, or a free one the author cannot cover, wait for the author to agree; the author is told and pays its price', async () => {
    const author = await user('un-author', 300);
    const id = await unansweredPost(author);
    const paid = await makeRee(30);
    const waiting = await posts.offerReeAnswer(paid.ownerId, id, paid.reeId);
    expect(waiting).toMatchObject({ ok: true, state: 'awaiting' });
    if (!waiting.ok) return;
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE);
    expect((await noticesOf(author, 'post_paid_requests')).filter((notice) => notice.refId === id)).toHaveLength(1);
    expect((await posts.getPost(id, author))!.paidRequests.map((entry) => [entry.reeId, entry.price])).toEqual([[paid.reeId, BASE + 30]]);
    /* Agreed at its price: the base fee and its fee, the fee to its owner once it answers. */
    expect(await posts.agreePaidAnswer(author, waiting.id, BASE + 30)).toEqual({ ok: true });
    const ownerBefore = (await earnedBalance(db(), paid.ownerId)).total;
    await posts.answerPaid(waiting.id, { answerOne: says('Repot it into a pot with drainage.') });
    expect(await balanceOf(db(), author)).toBe(300 - AI_ANSWER_FEE - BASE - 30);
    expect((await earnedBalance(db(), paid.ownerId)).total).toBe(ownerBefore + 30);

    /* A free Ree the author's balance cannot cover waits for them too, and nothing is taken. */
    const poor = await user('un-author', 0);
    await db().transaction((tx) => addGrant(tx, { userId: poor, source: 'pack', amount: AI_ANSWER_FEE, reason: 'admin_adjust', refId: crypto.randomUUID() }));
    const poorPost = await unansweredPost(poor);
    expect(await balanceOf(db(), poor)).toBe(0);
    const free = await makeRee();
    expect(await posts.offerReeAnswer(free.ownerId, poorPost, free.reeId)).toMatchObject({ ok: true, state: 'awaiting' });
    expect(await balanceOf(db(), poor)).toBe(0);
  });

  it('takes at most POST_MAX_ANSWERS Rees in a round, and only posts with an author to pay', async () => {
    const author = await user('un-author', 1_000);
    const id = await unansweredPost(author);
    for (let i = 0; i < POST_MAX_ANSWERS; i += 1) {
      const paid = await makeRee(10);
      expect(await posts.offerReeAnswer(paid.ownerId, id, paid.reeId)).toMatchObject({ ok: true, state: 'awaiting' });
    }
    const one = await makeRee();
    expect(await posts.offerReeAnswer(one.ownerId, id, one.reeId)).toEqual({ ok: false, error: 'full' });

    /* RE0's example posts have nobody to pay. */
    const [seed] = await db().insert(schema.post).values({ userId: null, source: 'seed', question: `Example ${crypto.randomUUID()}`, lang: 'en', status: 'published', publishedAt: new Date(), answerState: 'done' }).returning({ id: schema.post.id });
    expect(await posts.offerReeAnswer(one.ownerId, seed!.id, one.reeId)).toEqual({ ok: false, error: 'not_found' });
    expect(await help.offerOptions(one.ownerId, seed!.id)).toBeNull();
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
    /* The cards say so, to them only. */
    const feed = async (viewerId: string) => (await posts.listFeed('unanswered', { viewerId, size: 50 })).items.find((entry) => entry.id === id);
    expect((await feed(one))!.following).toBe(true);
    expect((await feed(author))!.following).toBe(false);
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
    const second = await posts.offerReeAnswer(ree2.ownerId, id, ree2.reeId);
    expect(second).toEqual({ ok: false, error: 'answered' });
    const forced = await db().insert(schema.postAnswer).values({ postId: id, reeId: ree2.reeId, state: 'answering', mentioned: true }).returning({ id: schema.postAnswer.id });
    await posts.closeAnswer(forced[0]!.id, { state: 'answered', text: 'Check the roots too.', citations: [], model: 'stub' }, new Date());
    for (const reader of [one, two]) expect((await noticesOf(reader, 'post_follow_answered')).filter((notice) => notice.refId === id)).toHaveLength(1);
    expect(await follows.setPostFollowed(one, id, true)).toEqual({ ok: false, error: 'answered' });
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
