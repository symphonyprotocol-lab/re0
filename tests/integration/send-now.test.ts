/**
 * 发送 asks at once (components/ask/flow.ts `quickAsker`), through the real
 * routes: a double press makes one post and holds once; a send whose answer
 * was lost, pressed again, opens the post it made and charges nothing more;
 * a private ask holds the prices the box showed, and a raised one is refused
 * until the next press agrees to it. The box's own rules are
 * tests/unit/ask-send-now.test.ts.
 */
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';
import type { PrivateReeOption } from '@/lib/domain/post';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

let token: string | undefined;
const later: (() => unknown)[] = [];
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 're0_session' && token ? { value: token } : undefined) }),
  headers: async () => new Headers(),
}));
/* The answers are not written here: only what 发送 makes and holds. */
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: (task: () => unknown) => void later.push(task) }));

const { createSession, sessionTokenHash } = await import('@/lib/services/auth');
const rees = await import('@/lib/services/rees');
const knowledge = await import('@/lib/services/knowledge');
const { addGrant, balanceOf } = await import('@/lib/services/credits');
const { db, schema } = await import('@/lib/infra/db');
const { newReeDraft } = await import('@/lib/domain/ree');
const { forgetModelCache } = await import('@/lib/infra/ai/models');
const { QUERY_BASE_FEE: BASE } = await import('@/lib/constants');
const { afterRefusal, privateReesRequest, quickAskForm, quickAsker } = await import('@/components/ask/flow');
const { messages } = await import('@/i18n');
const { POST: publicRoute } = await import('@/app/api/posts/route');
const { POST: privateRoute } = await import('@/app/api/posts/private/route');
const { GET: reesRoute } = await import('@/app/api/posts/private/rees/route');

let fake: FakeOpenAi;
beforeAll(async () => {
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  forgetModelCache();
});
afterAll(async () => {
  token = undefined;
  await fake?.close();
});

async function user(prefix: string, credits = 0) {
  const subject = uniqueName(prefix);
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: prefix, avatarUrl: null }, 'en', '/');
  await db().update(schema.creditGrant).set({ remaining: 0 }).where(eq(schema.creditGrant.userId, userId));
  if (credits > 0) await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: credits, reason: 'admin_adjust', refId: crypto.randomUUID() }));
  return userId;
}

/** Signed in as this account for the routes. */
async function signIn(userId: string) {
  token = crypto.randomUUID();
  await db().insert(schema.session).values({ id: await sessionTokenHash(token), userId, expiresAt: new Date(Date.now() + 60_000) });
}

async function publicRee(queryFee = 0) {
  const ownerId = await user('sn-owner', 1_000);
  await rees.saveDraft(ownerId, { ...newReeDraft(), name: uniqueName('Refund desk'), category: 'business', step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(ownerId);
  const id = await knowledge.addKnowledge(ownerId, ree, { kind: 'text', title: 'Refund policy', content: 'Refunds are issued to the original payment method within 14 days of the request.' });
  await knowledge.processKnowledge(id, { profile: false });
  await db().update(schema.ree).set({ isPublic: true, isPublished: true, queryFee }).where(eq(schema.ree.id, ree.id));
  return ree.id;
}

const base = 'http://localhost:3000';
const routes = { '/api/posts': publicRoute, '/api/posts/private': privateRoute } as Record<string, (request: NextRequest) => Promise<Response>>;

/** The browser's fetch, as far as 发送 uses it, answered by the routes. `lose`: the post is made, and its answer never arrives. */
function browser({ lose = 0 } = {}) {
  let lost = 0;
  const calls: string[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    calls.push(url);
    const request = new NextRequest(`${base}${url}`, { method: init.method, body: init.body as string, headers: { ...(init.headers as Record<string, string>), origin: base, host: 'localhost:3000' } });
    const response = await routes[url]!(request);
    if (lost < lose) {
      lost += 1;
      throw new TypeError('Failed to fetch');
    }
    return response;
  };
  return { calls, ask: quickAsker({ fetch, mint: () => crypto.randomUUID() }) };
}

const postsOf = (userId: string) => db().select().from(schema.post).where(eq(schema.post.userId, userId));

describeWithDb('发送 asks at once, once', () => {
  it('a double press in public makes one post', async () => {
    const author = await user('sn-public', BASE);
    await signIn(author);
    const { calls, ask } = browser();
    const question = `When are refunds issued? ${uniqueName('q')}`;
    const [first, second] = await Promise.all([ask(quickAskForm('public', question)), ask(quickAskForm('public', question))]);
    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    expect(calls).toEqual(['/api/posts']);
    const made = await postsOf(author);
    expect(made.map((row) => [row.id, row.visibility, row.question])).toEqual([[(first as { id: string }).id, 'public', question]]);
    /* Posting holds nothing; the answers are charged on their own. */
    expect(await balanceOf(db(), author)).toBe(BASE);
  });

  it('pressed again after its answer was lost, opens the post it made', async () => {
    const author = await user('sn-lost', BASE);
    await signIn(author);
    const { calls, ask } = browser({ lose: 1 });
    const question = `How long do refunds take? ${uniqueName('q')}`;
    expect(await ask(quickAskForm('public', question))).toEqual({ ok: false, refusal: null });
    const again = await ask(quickAskForm('public', question));
    expect(again.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect((await postsOf(author)).map((row) => row.id)).toEqual([(again as { id: string }).id]);
  });

  it('asks a private draft’s Rees at the prices shown, holding once for a double press', async () => {
    const free = await publicRee();
    const paid = await publicRee(30);
    const author = await user('sn-private', 1_000);
    await signIn(author);
    const start = await balanceOf(db(), author);

    /* What the box shows: the matches at this account's prices, as 一起问 lists them. */
    const listed = await reesRoute(new NextRequest(`${base}${privateReesRequest([free, paid])}`, { headers: { origin: base, host: 'localhost:3000' } }));
    const shown = ((await listed.json()) as { items: PrivateReeOption[] }).items;
    expect(Object.fromEntries(shown.map((entry) => [entry.reeId, entry.price]))).toEqual({ [free]: BASE, [paid]: BASE + 30 });

    const { calls, ask } = browser();
    const form = quickAskForm('private', `Private refund timing ${uniqueName('q')}`, shown);
    const [first, second] = await Promise.all([ask(form), ask(form)]);
    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    expect(calls).toEqual(['/api/posts/private']);
    expect((await postsOf(author)).map((row) => [row.id, row.visibility])).toEqual([[(first as { id: string }).id, 'private']]);
    expect(await balanceOf(db(), author)).toBe(start - 2 * BASE - 30);
  });

  it('refuses a price raised since it was shown, holds nothing, and the next press agrees to the new one', async () => {
    const paid = await publicRee(30);
    const author = await user('sn-repriced', 1_000);
    await signIn(author);
    const start = await balanceOf(db(), author);
    const listed = await reesRoute(new NextRequest(`${base}${privateReesRequest([paid])}`, { headers: { origin: base, host: 'localhost:3000' } }));
    const shown = ((await listed.json()) as { items: PrivateReeOption[] }).items;
    await db().update(schema.ree).set({ queryFee: 45 }).where(eq(schema.ree.id, paid));

    const { calls, ask } = browser();
    const question = `Repriced refund ${uniqueName('q')}`;
    const refused = await ask(quickAskForm('private', question, shown));
    expect(refused).toEqual({ ok: false, refusal: { error: 'price_changed', prices: [{ reeId: paid, price: BASE + 45 }] } });
    expect(await balanceOf(db(), author)).toBe(start);
    expect(await postsOf(author)).toHaveLength(0);

    const after = afterRefusal(messages('en'), 'en', shown, (refused as { refusal: object }).refusal);
    const made = await ask(quickAskForm('private', question, after.rees));
    expect(made.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(await postsOf(author)).toHaveLength(1);
    expect(await balanceOf(db(), author)).toBe(start - BASE - 45);
  });

  it('is refused for an account that cannot pay, and makes nothing', async () => {
    const paid = await publicRee(30);
    const author = await user('sn-poor', BASE);
    await signIn(author);
    const listed = await reesRoute(new NextRequest(`${base}${privateReesRequest([paid])}`, { headers: { origin: base, host: 'localhost:3000' } }));
    const shown = ((await listed.json()) as { items: PrivateReeOption[] }).items;
    const { ask } = browser();
    const refused = await ask(quickAskForm('private', `Too dear ${uniqueName('q')}`, shown));
    expect(refused).toMatchObject({ ok: false, refusal: { error: 'insufficient_credits', balance: BASE } });
    expect(afterRefusal(messages('en'), 'en', shown, (refused as { refusal: object }).refusal).problem.topUp).toBe(true);
    expect(await postsOf(author)).toHaveLength(0);
    expect(await balanceOf(db(), author)).toBe(BASE);
  });

  it('is refused signed out: nothing is asked without an account', async () => {
    token = undefined;
    const { ask } = browser();
    const refused = await ask(quickAskForm('public', `Signed out ${uniqueName('q')}`));
    expect(refused.ok).toBe(false);
  });
});
