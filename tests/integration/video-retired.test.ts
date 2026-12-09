/**
 * Videos are retired (docs/design/agent-first.md 1.2): every video route but
 * the cancel checks sign-in, then ownership, then answers 410
 * `video_retired` and changes nothing, saved files are a 404 for everyone,
 * and a Ree that had a video shows the default cover. Routes run with a real
 * session; Next's request context and Blob are stubbed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { randomUUID } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/lib/http/cookies';
import { avatarColor, reeInitials } from '@/lib/domain/ree-mark';

const request = vi.hoisted(() => ({ token: '' }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (request.token && name === SESSION_COOKIE ? { value: request.token } : undefined) }),
  headers: async () => new Headers(),
}));
/* Every call to the store, whatever it does. */
const store = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('@vercel/blob', async (original) => ({
  ...(await original<typeof import('@vercel/blob')>()),
  get: async (pathname: string) => (store.calls.push(`get ${pathname}`), null),
  head: async (pathname: string) => (store.calls.push(`head ${pathname}`), { size: 1 }),
  put: async (pathname: string) => void store.calls.push(`put ${pathname}`),
  del: async (pathname: string) => void store.calls.push(`del ${pathname}`),
}));
vi.mock('@vercel/blob/client', async (original) => ({
  ...(await original<typeof import('@vercel/blob/client')>()),
  generateClientTokenFromReadWriteToken: async ({ pathname }: { pathname: string }) => (store.calls.push(`token ${pathname}`), 'token'),
}));

const { createSession } = await import('@/lib/services/auth');
const { placeHold } = await import('@/lib/services/credits');
const { reeCards, explore } = await import('@/lib/services/explore');
const { ReeCover } = await import('@/components/discover/ree-card');
const { db, schema } = await import('@/lib/infra/db');
const videoRoute = await import('@/app/api/rees/[id]/video/route');
const scriptRoute = await import('@/app/api/rees/[id]/video/script/route');
const exportsRoute = await import('@/app/api/rees/[id]/video/exports/route');
const exportRoute = await import('@/app/api/rees/[id]/video/exports/[exportId]/route');
const completeRoute = await import('@/app/api/rees/[id]/video/exports/[exportId]/complete/route');
const uploadTokenRoute = await import('@/app/api/upload-token/route');
const media = await import('@/app/media/[...path]/route');

const suite = TEST_DATABASE_URL ? describe : describe.skip;
const ORIGIN = 'http://localhost:3000';

const CALLS = [
  ['video state', 'GET', 'video', videoRoute.GET],
  ['save', 'PATCH', 'video', videoRoute.PATCH],
  ['script', 'POST', 'video/script', scriptRoute.POST],
  ['export price', 'GET', 'video/exports', exportsRoute.GET],
  ['start an export', 'POST', 'video/exports', exportsRoute.POST],
  ['complete an export', 'POST', 'video/exports/x/complete', completeRoute.POST],
] as const;

async function account() {
  const subject = uniqueName('vr');
  const { userId, sessionToken } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: subject, avatarUrl: null }, 'en', '/');
  return { userId, sessionToken };
}

/** A published Ree with a saved video, a finished export and an unfinished one holding 50 credits. */
async function reeWithVideo(userId: string) {
  const audioId = randomUUID();
  const [ree] = await db().insert(schema.ree).values({ ownerId: userId, name: 'Refund Helper', slug: uniqueName('retired'), color: 'sage', isPublic: true, isPublished: true }).returning();
  const scenes = {
    demo: { headline: 'Find your refund window', summary: 's', steps: ['a', 'b', 'c'] as [string, string, string], cues: [], audioId, playbackRate: 1, exampleTitle: 't', exampleText: 'x', result: 'r' },
    opening: { name: 'Refund Helper', position: 'Refunds' }, sources: { titles: [] }, answer: { question: 'q', answer: 'a' }, closing: { cta: 'c' },
  };
  await db().insert(schema.reeVideo).values({ reeId: ree!.id, generated: true, revision: 3, scenes, exportsCount: 1 });
  const done = randomUUID();
  const started = randomUUID();
  const common = { reeId: ree!.id, userId, template: 'product-demo' as const, aspect: '16:9' as const };
  await db().insert(schema.videoExport).values([
    { ...common, id: done, contentVersion: done, status: 'done', blobUrl: `videos/${ree!.id}/${done}.mp4`, bytes: 10, finishedAt: new Date() },
    { ...common, id: started, contentVersion: started, costCredits: 50 },
  ]);
  await db().transaction((tx) => placeHold(tx, { userId, kind: 'video', ledger: 'video_export', amount: 50, refId: started, reeId: ree!.id }));
  return { ree: ree!, audioId, done, started };
}

/** Everything a video call could change for this user. */
async function snapshot(userId: string, reeId: string) {
  const database = db();
  return JSON.stringify([
    await database.select().from(schema.reeVideo).where(eq(schema.reeVideo.reeId, reeId)),
    await database.select().from(schema.videoExport).where(eq(schema.videoExport.reeId, reeId)).orderBy(schema.videoExport.id),
    await database.select().from(schema.creditHold).where(eq(schema.creditHold.userId, userId)).orderBy(schema.creditHold.id),
    await database.select().from(schema.creditEntry).where(eq(schema.creditEntry.userId, userId)).orderBy(schema.creditEntry.id),
    await database.select().from(schema.creditGrant).where(eq(schema.creditGrant.userId, userId)).orderBy(schema.creditGrant.id),
  ]);
}

beforeEach(() => {
  request.token = '';
  store.calls.length = 0;
  vi.stubEnv('APP_BASE_URL', ORIGIN);
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'vercel_blob_rw_teststore_secret');
});

suite('retired video routes', () => {
  it('check sign-in and ownership, then answer video_retired, and change nothing', async () => {
    const owner = await account();
    const other = await account();
    const { ree, started } = await reeWithVideo(owner.userId);
    const before = await snapshot(owner.userId, ree.id);
    for (const [name, method, path, handler] of CALLS) {
      const call = async (token: string, id: string = ree.id, origin = ORIGIN) => {
        request.token = token;
        const response = await handler(
          new NextRequest(`${ORIGIN}/api/rees/${id}/${path}`, { method, headers: { origin, 'content-type': 'application/json' }, ...(method === 'GET' ? {} : { body: JSON.stringify({ template: 'user-manual', revision: 3, accent: '#112233', maxCost: 500 }) }) }),
          { params: Promise.resolve({ id, exportId: started }) },
        );
        return [response.status, await response.json()];
      };
      expect(await call(''), `${name}, signed out`).toEqual([401, { error: 'unauthorized' }]);
      if (method !== 'GET') expect(await call(owner.sessionToken, ree.id, 'https://other.example.test'), `${name}, another origin`).toEqual([403, { error: 'cross_origin' }]);
      expect(await call(other.sessionToken), `${name}, another user`).toEqual([404, { error: 'not_found' }]);
      expect(await call(owner.sessionToken, 'not-a-uuid'), `${name}, no such Ree`).toEqual([404, { error: 'not_found' }]);
      expect(await call(owner.sessionToken), `${name}, the owner`).toEqual([410, { error: 'video_retired' }]);
    }
    expect(await snapshot(owner.userId, ree.id)).toBe(before);
    expect(store.calls).toEqual([]);
  });

  it('still let the owner, and only the owner, cancel an unfinished export', async () => {
    const owner = await account();
    const other = await account();
    const { ree, started, done } = await reeWithVideo(owner.userId);
    const cancel = async (token: string, exportId: string) => {
      request.token = token;
      return (await exportRoute.DELETE(new NextRequest(`${ORIGIN}/api/rees/${ree.id}/video/exports/${exportId}`, { method: 'DELETE', headers: { origin: ORIGIN } }), { params: Promise.resolve({ id: ree.id, exportId }) })).status;
    };
    expect(await cancel('', started)).toBe(401);
    expect(await cancel(other.sessionToken, started)).toBe(404);
    expect(await cancel(owner.sessionToken, done)).toBe(409);
    expect(await cancel(owner.sessionToken, started)).toBe(200);
    expect(await cancel(owner.sessionToken, started)).toBe(409);
    expect(store.calls).toEqual([`head videos/${ree.id}/${started}.mp4`, `del videos/${ree.id}/${started}.mp4`]);
    const [hold] = await db().select().from(schema.creditHold).where(eq(schema.creditHold.refId, started));
    expect(hold!.status).toBe('released');
  });

  it('issue no upload token for a video', async () => {
    const { sessionToken } = await account();
    request.token = sessionToken;
    for (const purpose of ['video', 'video-export', 'video-narration', 'document', 'audio', 'avatar', 'ree-cover', 'post-image', undefined]) {
      const response = await uploadTokenRoute.POST(new NextRequest(`${ORIGIN}/api/upload-token`, {
        method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ purpose, fileName: 'intro.mp4', contentType: 'video/mp4', size: 1000 }),
      }));
      expect(response.status, String(purpose)).toBeGreaterThanOrEqual(400);
    }
    expect(store.calls).toEqual([]);
  });
});

suite('saved video files', () => {
  it('are a 404 for everyone, the owner included, without reading the store', async () => {
    const owner = await account();
    const other = await account();
    const { ree, audioId, done } = await reeWithVideo(owner.userId);
    for (const token of ['', other.sessionToken, owner.sessionToken]) {
      request.token = token;
      for (const path of [['videos', ree.id, `${done}.mp4`], ['video-narration', ree.id, `${audioId}.wav`]]) {
        for (const query of ['', '?download=1']) {
          const response = await media.GET(new NextRequest(`${ORIGIN}/media/${path.join('/')}${query}`, { headers: { range: 'bytes=0-1' } }), { params: Promise.resolve({ path }) });
          expect(response.status).toBe(404);
        }
      }
    }
    expect(store.calls).toEqual([]);
  });
});

suite('a Ree that had a video', () => {
  it('shows its uploaded cover, else the default one, and its cards carry no video', async () => {
    const { userId } = await account();
    const { ree } = await reeWithVideo(userId);
    const [card] = await reeCards([ree.id]);
    expect(card).toMatchObject({ id: ree.id, coverBlob: null });
    expect(card).not.toHaveProperty('video');
    for (const item of (await explore({ q: '', category: null, sort: 'active' }, { cursor: null, size: 24 })).items) expect(item).not.toHaveProperty('video');
    const html = renderToStaticMarkup(createElement(ReeCover, { ree: card! }));
    expect(html).toContain('class="default-cover');
    expect(html).toContain(`--cover:var(--color-re-${avatarColor(card!)})`);
    expect(html).toContain(`>${reeInitials(card!.name)}</span>`);
    expect([avatarColor(card!), reeInitials(card!.name)]).toEqual(['c1', 'RH']);
    const uploaded = renderToStaticMarkup(createElement(ReeCover, { ree: { ...card!, coverBlob: 'ree-covers/a/b.png' } }));
    expect(uploaded).toContain('src="/media/ree-covers/a/b.png"');
    expect(uploaded).not.toContain('default-cover');
  });
});
