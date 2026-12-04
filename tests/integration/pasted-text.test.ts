/**
 * Pasting text through the same request as the add window sends
 * (`POST /api/rees/[id]/knowledge`): what is stored and reserved, both
 * limits, and each refusal, which leaves nothing behind.
 */
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { KNOWLEDGE_INITIAL_HOLD, TEXT_SOURCE_LIMITS } from '@/lib/constants';
import { SESSION_COOKIE } from '@/lib/http/cookies';

let token: string | undefined;
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === SESSION_COOKIE && token ? { value: token } : undefined) }),
}));
/* Processing starts after the response. These tests are about the request, so it is only counted. */
const started = vi.hoisted(() => ({ count: 0 }));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: () => {
    started.count += 1;
  },
}));

const { POST } = await import('@/app/api/rees/[id]/knowledge/route');
const { db, schema } = await import('@/lib/infra/db');
const { createSession } = await import('@/lib/services/auth');
const { newReeDraft } = await import('@/lib/domain/ree');
const rees = await import('@/lib/services/rees');
const { createFolder } = await import('@/lib/services/knowledge-library');

const suite = TEST_DATABASE_URL ? describe : describe.skip;
const origin = 'http://localhost:3000';

async function account() {
  const subject = uniqueName('paste');
  const { userId, sessionToken } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'P', avatarUrl: null }, 'zh', '/');
  await rees.saveDraft(userId, { ...newReeDraft(), name: 'Notes', category: 'learning' });
  const { ree } = await rees.createReeFromDraft(userId);
  return { userId, sessionToken, ree };
}

async function paste(reeId: string, input: Record<string, unknown>) {
  const request = new Request(`${origin}/api/rees/${reeId}/knowledge`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'text', folderId: null, ...input }),
  });
  const response = await POST(request as never, { params: Promise.resolve({ id: reeId }) });
  return { status: response.status, body: (await response.json()) as { id?: string; error?: string; needed?: number } };
}

const sources = (reeId: string) => db().select().from(schema.knowledge).where(eq(schema.knowledge.reeId, reeId));
const holds = (userId: string) => db().select().from(schema.creditHold).where(eq(schema.creditHold.userId, userId));

suite('pasting text', () => {
  afterEach(() => {
    token = undefined;
    started.count = 0;
  });

  it('stores it trimmed in its folder, reserves what every kind does, and starts processing', async () => {
    const me = await account();
    token = me.sessionToken;
    const folder = await createFolder(me.ree.id, 'Tides');
    const answer = await paste(me.ree.id, { title: '  Tide notes ', content: '\nHigh water at dawn.\n', folderId: folder.id });
    expect(answer.status).toBe(201);
    const rows = await sources(me.ree.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: answer.body.id, kind: 'text', title: 'Tide notes', content: 'High water at dawn.', source: null, status: 'pending', folderId: folder.id });
    expect((await holds(me.userId)).map((hold) => ({ kind: hold.kind, status: hold.status, amount: hold.amount, refId: hold.refId }))).toEqual([
      { kind: 'knowledge', status: 'held', amount: KNOWLEDGE_INITIAL_HOLD, refId: answer.body.id },
    ]);
    expect(started.count).toBe(1);
  });

  it('takes both limits exactly, and refuses one more or nothing at all', async () => {
    const me = await account();
    token = me.sessionToken;
    const title = '潮'.repeat(TEXT_SOURCE_LIMITS.title);
    const content = 'a'.repeat(TEXT_SOURCE_LIMITS.content);
    for (const input of [{ title: `${title}x`, content: 'c' }, { title: 't', content: `${content}x` }, { title: '   ', content: 'c' }, { title: 't', content: ' \n ' }, {}]) {
      expect(await paste(me.ree.id, input)).toEqual({ status: 422, body: { error: 'invalid_text' } });
    }
    expect(await sources(me.ree.id)).toEqual([]);
    expect(await holds(me.userId)).toEqual([]);
    expect(started.count).toBe(0);
    expect((await paste(me.ree.id, { title, content })).status).toBe(201);
    expect((await sources(me.ree.id)).map((row) => [row.title, row.content?.length])).toEqual([[title, TEXT_SOURCE_LIMITS.content]]);
  });

  it('says when the balance is short, and keeps and reserves nothing', async () => {
    const me = await account();
    token = me.sessionToken;
    await db().update(schema.creditGrant).set({ remaining: 0 }).where(eq(schema.creditGrant.userId, me.userId));
    const answer = await paste(me.ree.id, { title: 't', content: 'c' });
    expect(answer.status).toBe(402);
    expect(answer.body).toMatchObject({ error: 'insufficient_credits', needed: KNOWLEDGE_INITIAL_HOLD });
    expect(await sources(me.ree.id)).toEqual([]);
    expect(await holds(me.userId)).toEqual([]);
    expect(started.count).toBe(0);
  });

  it('is refused signed out, for someone else’s Ree, and for another Ree’s folder', async () => {
    const [me, other] = [await account(), await account()];
    expect((await paste(me.ree.id, { title: 't', content: 'c' })).status).toBe(401);
    token = me.sessionToken;
    expect((await paste(other.ree.id, { title: 't', content: 'c' })).status).toBe(404);
    const folder = await createFolder(other.ree.id, 'Not mine');
    expect(await paste(me.ree.id, { title: 't', content: 'c', folderId: folder.id })).toEqual({ status: 422, body: { error: 'invalid_folder' } });
    expect(await db().select().from(schema.knowledge).where(inArray(schema.knowledge.reeId, [me.ree.id, other.ree.id]))).toEqual([]);
    expect(await holds(me.userId)).toEqual([]);
    expect(started.count).toBe(0);
  });
});
