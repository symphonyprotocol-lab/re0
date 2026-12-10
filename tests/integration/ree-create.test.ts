/**
 * Making a Ree as `/rees/new` does: the functions its buttons use
 * (components/ree-create), through the real routes, on a real database.
 * Nothing here reaches a model, storage or Firecrawl.
 */
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { SESSION_COOKIE } from '@/lib/http/cookies';
import { publishForTest } from '../fixtures/publish';

let token: string | undefined;
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === SESSION_COOKIE && token ? { value: token } : undefined) }),
}));
/* Work after the response is never run: it would process, or rebuild a profile. */
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: () => undefined }));
/* Suggesting questions is the paid call: counted, never made. */
const paid = vi.hoisted(() => ({ calls: 0 }));
vi.mock('@/lib/services/generation', async (original) => ({ ...(await original<Record<string, unknown>>()), generationForUser: async () => ({ model: 'fake' }) }));
vi.mock('@/lib/services/metered-work', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  meteredWork: async () => {
    paid.calls += 1;
    return { text: '' };
  },
}));

const draftRoute = await import('@/app/api/rees/draft/route');
const reesRoute = await import('@/app/api/rees/route');
const reeRoute = await import('@/app/api/rees/[id]/route');
const publicationRoute = await import('@/app/api/rees/[id]/publication/route');
const { db, schema } = await import('@/lib/infra/db');
const { createSession } = await import('@/lib/services/auth');
const { ownedRee, getDraft } = await import('@/lib/services/rees');
const { publicReeBySlug } = await import('@/lib/services/public-rees');
const { suggestQuestions } = await import('@/lib/services/profile');
const { coerceDraft, newReeDraft } = await import('@/lib/domain/ree');
const { attemptCreate } = await import('@/components/ree-create/create');
const { forgetMarker, hasMarker } = await import('@/components/ree-create/marker');
const { mainFormOf, saveRee } = await import('@/components/ree-create/save');
type Answer = import('@/components/ree-create/create').Answer;
type SaveAnswer = import('@/components/ree-create/save').SaveAnswer;
type ReeDraft = import('@/lib/domain/ree').ReeDraft;

const suite = TEST_DATABASE_URL ? describe : describe.skip;
const origin = 'http://localhost:3000';

/** An old draft with something in every field. */
const old: ReeDraft = coerceDraft({
  ...newReeDraft(), name: 'Tides', description: 'High and low', color: 'sage', category: 'learning', tags: ['sea', 'moon'],
  systemPrompt: 'Be brief.', sampleQuestions: 'Why tides?\nWhen?', isPublic: true, queryFee: 120, step: 3, reached: 3,
});

async function account() {
  const subject = uniqueName('create');
  const { userId, sessionToken } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'C', avatarUrl: null }, 'zh', '/');
  return { userId, sessionToken };
}

async function call<T>(handler: (request: never, context: never) => Promise<Response>, method: string, path: string, body?: unknown, id = ''): Promise<{ ok: boolean; status: number; data: T }> {
  const request = new Request(`${origin}${path}`, { method, headers: { origin, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const response = await handler(request as never, { params: Promise.resolve({ id }) } as never);
  return { ok: response.ok, status: response.status, data: (await response.json()) as T };
}

const save = (draft: ReeDraft) => call<Answer['data']>(draftRoute.PUT as never, 'PUT', '/api/rees/draft', { draft });
const post = () => call<Answer['data']>(reesRoute.POST as never, 'POST', '/api/rees');
const publish = (id: string) => call<{ error?: string }>(publicationRoute.POST as never, 'POST', `/api/rees/${id}/publication`, { isPublished: true }, id);
const load = (id: string) => call<SaveAnswer['data']>(reeRoute.GET as never, 'GET', `/api/rees/${id}`, undefined, id);
const patch = (id: string) => (fields: object) => call<SaveAnswer['data']>(reeRoute.PATCH as never, 'PATCH', `/api/rees/${id}`, fields, id);
const reesOf = (userId: string) => db().select().from(schema.ree).where(eq(schema.ree.ownerId, userId));

async function created(userId: string, draft = old) {
  const result = await attemptCreate(userId, draft, { save, post }, undefined);
  if (result.kind !== 'created') throw new Error(result.kind);
  return result.id;
}

suite('making a Ree', () => {
  beforeEach(() => {
    const items = new Map<string, string>();
    vi.stubGlobal('window', {
      sessionStorage: { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) },
    });
    paid.calls = 0;
  });
  afterEach(() => {
    token = undefined;
    vi.unstubAllGlobals();
  });

  it('keeps every field of an old draft, and never publishes: its public choice waits', async () => {
    const me = await account();
    token = me.sessionToken;
    const id = await created(me.userId);
    const [ree, ...more] = await reesOf(me.userId);
    expect(more).toEqual([]);
    expect(ree).toMatchObject({
      id, name: 'Tides', description: 'High and low', color: 'sage', category: 'learning', tags: ['sea', 'moon'],
      systemPrompt: 'Be brief.', sampleQuestions: ['Why tides?', 'When?'], isPublic: true, queryFee: 120, isPublished: false,
    });
    expect(await getDraft(me.userId)).toBeNull();
    expect(hasMarker(me.userId)).toBe(false);
    /* Others neither see it nor may ask it. */
    expect(await publicReeBySlug(ree!.slug)).toBeNull();
    /* Publishing runs the publish check, which needs a self-test first. */
    expect(await publish(id)).toMatchObject({ status: 422, data: { error: 'check_required' } });
    await publishForTest(me.userId, id);
    expect(await publicReeBySlug(ree!.slug)).toMatchObject({ id });
  });

  it('makes one however the answer is lost, and nothing more until its owner says so', async () => {
    const me = await account();
    token = me.sessionToken;
    const lost = async (): Promise<Answer> => {
      await post();
      return { ok: false, status: 0, data: { error: 'network' } };
    };
    expect(await attemptCreate(me.userId, old, { save, post: lost }, undefined)).toEqual({ kind: 'unknown' });
    expect(await attemptCreate(me.userId, old, { save, post }, undefined)).toEqual({ kind: 'unknown' });
    expect(await reesOf(me.userId)).toHaveLength(1);
    /* Saving would have brought the draft back. */
    expect(await getDraft(me.userId)).toBeNull();
    forgetMarker();
    await created(me.userId);
    expect(await reesOf(me.userId)).toHaveLength(2);
  });

  it('makes nothing when saving fails, or the server refuses a hidden field, which it keeps', async () => {
    const me = await account();
    token = me.sessionToken;
    expect(await attemptCreate(me.userId, old, { save: async () => ({ ok: false, status: 500, data: {} }), post }, undefined)).toEqual({ kind: 'unsaved' });
    const tooLong = coerceDraft({ ...old, tags: ['x'.repeat(21)] });
    expect(await attemptCreate(me.userId, tooLong, { save, post }, undefined)).toEqual({ kind: 'refused', code: 'length' });
    expect(await reesOf(me.userId)).toEqual([]);
    expect(await getDraft(me.userId)).toEqual(tooLong);
    expect(hasMarker(me.userId)).toBe(false);
    token = undefined;
    expect(await attemptCreate(me.userId, old, { save, post }, undefined)).toEqual({ kind: 'unsaved' });
  });

  it('is found by its owner only, and by nobody once deleted', async () => {
    const [me, other] = [await account(), await account()];
    token = me.sessionToken;
    const id = await created(me.userId);
    expect(await ownedRee(db(), me.userId, id)).toMatchObject({ id });
    expect(await ownedRee(db(), other.userId, id)).toBeNull();
    token = other.sessionToken;
    expect((await load(id)).status).toBe(404);
    expect((await patch(id)({ ...old })).status).toBe(404);
    expect((await publish(id)).status).toBe(404);
    token = me.sessionToken;
    expect((await call(reeRoute.DELETE as never, 'DELETE', `/api/rees/${id}`, undefined, id)).status).toBe(200);
    expect(await ownedRee(db(), me.userId, id)).toBeNull();
    const [row] = await reesOf(me.userId);
    expect(await saveRee(mainFormOf(row!), mainFormOf(row!), { load: () => load(id), patch: patch(id) })).toEqual({ kind: 'gone' });
  });

  it('keeps every field a step does not edit, what another page saved, and the cover', async () => {
    const me = await account();
    token = me.sessionToken;
    const id = await created(me.userId);
    const base = mainFormOf((await load(id)).data.ree!);
    const cover = `ree-covers/${id}/${crypto.randomUUID()}.webp`;
    await db().update(schema.ree).set({ name: 'Renamed elsewhere', coverBlob: cover, answersPosts: false }).where(eq(schema.ree.id, id));
    expect((await saveRee({ ...base, description: 'New' }, base, { load: () => load(id), patch: patch(id) })).kind).toBe('saved');
    const [row] = await reesOf(me.userId);
    expect(row).toMatchObject({
      name: 'Renamed elsewhere', description: 'New', color: 'sage', category: 'learning', tags: ['sea', 'moon'], systemPrompt: 'Be brief.',
      sampleQuestions: ['Why tides?', 'When?'], isPublic: true, queryFee: 120, coverBlob: cover, answersPosts: false, isPublished: false,
    });
    /* An emptied fee never reaches the server, where it would be 0. */
    expect(await saveRee({ ...base, queryFee: Number.NaN }, base, { load: () => load(id), patch: patch(id) })).toEqual({ kind: 'refused', code: 'fee' });
    expect((await reesOf(me.userId))[0]!.queryFee).toBe(120);
  });

  it('is edited in 设置 once published or taken down', async () => {
    const me = await account();
    token = me.sessionToken;
    const id = await created(me.userId);
    const form = mainFormOf((await load(id)).data.ree!);
    const again = () => saveRee({ ...form, name: 'Later' }, form, { load: () => load(id), patch: patch(id) });
    await publishForTest(me.userId, id);
    expect(await again()).toEqual({ kind: 'elsewhere' });
    await db().update(schema.ree).set({ isPublished: false, isPublic: false, moderatedAt: new Date() }).where(eq(schema.ree.id, id));
    expect(await again()).toEqual({ kind: 'elsewhere' });
    expect((await reesOf(me.userId))[0]!.name).toBe('Tides');
    expect((await publish(id)).status).toBe(422);
  });

  it('asks for no paid suggestions when example questions were given, and does as today when not', async () => {
    const me = await account();
    token = me.sessionToken;
    const source = async (reeId: string) => {
      const [knowledge] = await db().insert(schema.knowledge).values({ reeId, kind: 'text', title: 'Tides', originalTitle: 'Tides', status: 'ready', content: 'Tides follow the moon.' }).returning({ id: schema.knowledge.id });
      await db().insert(schema.chunk).values({ reeId, knowledgeId: knowledge!.id, ordinal: 0, content: 'Tides follow the moon.', embedding: Array.from({ length: 1536 }, () => 0.1) } as never);
    };
    const given = await created(me.userId);
    await source(given);
    await suggestQuestions(given);
    expect(paid.calls).toBe(0);
    const left = await created(me.userId, { ...old, sampleQuestions: '' });
    await source(left);
    await suggestQuestions(left);
    expect(paid.calls).toBe(1);
  });
});
