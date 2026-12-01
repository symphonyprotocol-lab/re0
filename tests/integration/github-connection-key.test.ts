/**
 * A GitHub connection whose token can't be opened, in every NODE_ENV: it
 * stays exactly as it was and opens again with the right key, and everything
 * that asks for the token goes on without one. Only the user's own
 * disconnect, reconnect or deleted account changes it. GitHub is a fake.
 */
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';
import { authorization, jsonResponse, startFakeWeb, text, type FakeWeb } from '../fixtures/fake-web';
import { newReeDraft } from '@/lib/domain/ree';

const signedIn = vi.hoisted(() => ({ id: '' }));
vi.mock('@/lib/http/session', () => ({
  apiUser: async () => ({ id: signedIn.id }),
  currentUser: async () => ({ id: signedIn.id }),
  sameOrigin: () => true,
  setHandshakeCookie: () => {},
}));

/* Every start below shares this pool: each module reset would otherwise make another. */
const database = await import('@/lib/infra/db');
vi.doMock('@/lib/infra/db', () => database);
const { db, schema } = database;

const KEY = randomBytes(32).toString('hex');
const TOKEN = 'ghu_made_up_token';
const KEY_NAMES = ['ADMIN_SECRET_KEY', 'CREDENTIAL_ENCRYPTION_KEY'] as const;
const MODES = ['production', 'development', 'test'] as const;

const services = async () => ({
  auth: await import('@/lib/services/auth'),
  rees: await import('@/lib/services/rees'),
  connections: await import('@/lib/services/connections'),
  knowledge: await import('@/lib/services/knowledge'),
  repositories: await import('@/app/api/auth/[provider]/repositories/route'),
  connect: await import('@/app/api/auth/[provider]/connect/route'),
});

/** The app as a server started with this key (or none) and NODE_ENV has it: derived keys are kept per process. */
async function startedWith(key: string | undefined, mode: string = 'test') {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.stubEnv('GITHUB_READ_TOKEN', '');
  vi.stubEnv(KEY_NAMES[0], key);
  vi.stubEnv(KEY_NAMES[1], undefined);
  const started = await services();
  vi.stubEnv('NODE_ENV', mode);
  return started;
}

/** Every column and the row's version: writing the same values again would change the version. */
async function row(userId: string) {
  const { rows } = await db().execute(sql`select xmin::text, ctid::text, to_jsonb(${schema.githubConnection}) as columns from ${schema.githubConnection} where ${schema.githubConnection.userId} = ${userId}`);
  return rows;
}

const UNUSABLE = [
  { name: 'another key', key: randomBytes(32).toString('hex'), damage: null },
  { name: 'no key', key: undefined, damage: null },
  { name: 'a key that is too short', key: 'too-short', damage: null },
  { name: 'data that is not sealed', key: KEY, damage: 'not sealed' },
  { name: 'data with a changed end', key: KEY, damage: 'changed' },
  { name: 'data with no contents', key: KEY, damage: '.' },
] as const;

describe.skipIf(!TEST_DATABASE_URL)('a GitHub connection whose token cannot be opened', () => {
  let fake: FakeOpenAi;
  let web: FakeWeb;
  /** Authorization headers GitHub saw, null for anonymous requests. */
  const seen: (string | null)[] = [];
  const users: string[] = [];

  const serve = (name: string, visibility: 'public' | 'private') => {
    const repo = `api.github.com/repos/made-up/${name}`;
    const answer = (body: () => Response) => (_url: URL, init: RequestInit | undefined) => {
      seen.push(authorization(init));
      return visibility === 'public' || authorization(init) === `Bearer ${TOKEN}` ? body() : jsonResponse({ message: 'Not Found' }, 404);
    };
    web.routes.set(repo, answer(() => jsonResponse({ full_name: `made-up/${name}`, private: visibility === 'private', default_branch: 'main' })));
    web.routes.set(`${repo}/branches/main`, answer(() => jsonResponse({ commit: { sha: 'abc1234def' } })));
    web.routes.set(`${repo}/git/trees/abc1234def?recursive=1`, answer(() => jsonResponse({ tree: [{ path: 'README.md', type: 'blob', size: 20 }] })));
    const file = visibility === 'private' ? `${repo}/contents/README.md?ref=abc1234def` : `raw.githubusercontent.com/made-up/${name}/abc1234def/README.md`;
    web.routes.set(file, answer(() => text('# Made up\n\nA made-up repository.\n')));
  };

  beforeAll(async () => {
    fake = await startFakeOpenAi();
    pointModelsAt(fake.baseUrl);
    web = startFakeWeb(['api.github.com', 'raw.githubusercontent.com', 'github.com']);
    serve('public', 'public');
    serve('private', 'private');
    web.routes.set('api.github.com/user/repos', (_url, init) => {
      seen.push(authorization(init));
      return authorization(init) === `Bearer ${TOKEN}` ? jsonResponse([{ full_name: 'made-up/private' }]) : jsonResponse({}, 401);
    });
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    for (const id of users) await db().delete(schema.githubConnection).where(eq(schema.githubConnection.userId, id));
    web?.restore();
    await fake?.close();
  });

  /** A user, with a connection sealed under the right key unless told otherwise. */
  async function account(connected = true) {
    const { auth, connections } = await startedWith(KEY);
    const name = uniqueName('ghkey');
    const { userId } = await auth.createSession({ provider: 'github', subject: name, handle: name, email: `${name}@example.test`, displayName: 'G', avatarUrl: null }, 'en', '/');
    users.push(userId);
    if (connected) await connections.saveGithubConnection(userId, { accessToken: TOKEN, login: 'made-up', scope: 'repo' });
    return userId;
  }

  async function damage(userId: string, how: string | null) {
    if (how === null) return;
    const [stored] = await db().select().from(schema.githubConnection).where(eq(schema.githubConnection.userId, userId));
    /* The first character of the sealed part, so the decoded bytes always change. */
    const [nonce, body] = stored!.encryptedToken.split('.') as [string, string];
    const value = how === 'changed' ? `${nonce}.${body.startsWith('A') ? 'B' : 'A'}${body.slice(1)}` : how;
    await db().update(schema.githubConnection).set({ encryptedToken: value }).where(eq(schema.githubConnection.userId, userId));
  }

  const listRepositories = ({ repositories }: Awaited<ReturnType<typeof services>>, userId: string) => {
    signedIn.id = userId;
    return repositories.GET(new NextRequest('http://localhost/api/auth/github/repositories'), { params: Promise.resolve({ provider: 'github' }) });
  };

  const refusal = (promise: Promise<unknown>) => promise.then(() => 'accepted', (error: { code?: string }) => error.code ?? String(error));

  for (const mode of MODES) {
    describe(mode, () => {
      it('returns a readable token, and null without a connection, and writes nothing', async () => {
        const connected = await account();
        const none = await account(false);
        const before = await row(connected);
        const { connections } = await startedWith(KEY, mode);
        expect(await connections.githubTokenFor(connected)).toBe(TOKEN);
        expect(await connections.githubTokenFor(none)).toBeNull();
        expect(before).toHaveLength(1);
        expect(await row(connected)).toEqual(before);
        expect(await row(none)).toEqual([]);
      });

      it.each(UNUSABLE)('$name: null, the row unchanged, and the right key opens undamaged data', async ({ key, damage: how }) => {
        const userId = await account();
        await damage(userId, how);
        const before = await row(userId);
        expect(before).toHaveLength(1);
        const wrong = await startedWith(key, mode);
        for (let call = 0; call < 2; call += 1) {
          expect(await wrong.connections.githubTokenFor(userId)).toBeNull();
          expect(await row(userId)).toEqual(before);
        }
        const right = await startedWith(KEY, mode);
        expect(await right.connections.githubTokenFor(userId)).toBe(how === null ? TOKEN : null);
        expect(await row(userId)).toEqual(before);
      }, 20_000);

      it.each(UNUSABLE)('$name: the repository list, adding and importing say so, use no token and stop; public imports work', async ({ key, damage: how }) => {
        const userId = await account();
        const first = await startedWith(KEY);
        await first.rees.saveDraft(userId, { ...newReeDraft(), name: 'Sources', category: 'technology', step: 4, reached: 4 });
        const { ree } = await first.rees.createReeFromDraft(userId);
        /* Added while the token worked; its import runs when it no longer opens. */
        const queued = await first.knowledge.addKnowledge(userId, ree, { kind: 'github', url: 'made-up/private' });
        await damage(userId, how);
        const before = await row(userId);
        expect(before).toHaveLength(1);

        const app = await startedWith(key, mode);
        seen.length = 0;
        const list = await listRepositories(app, userId);
        expect([list.status, await list.json()]).toEqual([422, expect.objectContaining({ error: 'github_not_connected' })]);
        expect(seen).toEqual([]);
        expect(await row(userId)).toEqual(before);

        expect(await refusal(app.knowledge.addKnowledge(userId, ree, { kind: 'github', url: 'made-up/private' }))).toBe('github_not_connected');
        /* One anonymous look, and no second try. */
        expect(seen).toEqual([null]);
        expect(await row(userId)).toEqual(before);

        seen.length = 0;
        await app.knowledge.processKnowledge(queued, { profile: false });
        expect(await app.knowledge.knowledgeDetail(ree.id, queued)).toMatchObject({ status: 'failed', error: 'github_not_connected' });
        expect(seen).toEqual([null]);
        /* A failed import is not picked up again. */
        await app.knowledge.processKnowledge(queued, { profile: false });
        expect(await app.knowledge.queuedKnowledge(500)).not.toContain(queued);
        expect(await app.knowledge.recoverStale(ree.id)).not.toContain(queued);
        expect(seen).toEqual([null]);
        expect(await row(userId)).toEqual(before);

        seen.length = 0;
        const open = await app.knowledge.addKnowledge(userId, ree, { kind: 'github', url: 'made-up/public' });
        await app.knowledge.processKnowledge(open, { profile: false });
        expect(await app.knowledge.knowledgeDetail(ree.id, open)).toMatchObject({ status: 'ready' });
        expect(seen.length).toBeGreaterThan(0);
        expect(new Set(seen)).toEqual(new Set([null]));
        expect(await row(userId)).toEqual(before);
      }, 30_000);

      it('is removed by the user disconnecting, and replaced by the user reconnecting', async () => {
        const leaving = await account();
        const returning = await account();
        for (const userId of [leaving, returning]) await damage(userId, 'changed');
        const before = await row(returning);
        const app = await startedWith(KEY, mode);
        expect(await app.connections.githubTokenFor(leaving)).toBeNull();
        expect(await row(leaving)).toHaveLength(1);

        signedIn.id = leaving;
        const left = await app.connect.DELETE(new NextRequest('http://localhost/api/auth/github/connect', { method: 'DELETE' }), { params: Promise.resolve({ provider: 'github' }) });
        expect([left.status, await row(leaving)]).toEqual([200, []]);

        vi.stubEnv('GITHUB_OAUTH_CLIENT_ID', 'made-up-client');
        vi.stubEnv('GITHUB_OAUTH_CLIENT_SECRET', 'made-up-secret');
        const redirectUri = 'http://localhost/api/auth/github/callback/connect';
        const started = await app.connections.beginGithubConnect({ returnTo: '/', redirectUri });
        await app.connections.completeGithubConnect({
          userId: returning,
          code: 'made-up-code',
          state: new URL(started.redirectUrl).searchParams.get('state'),
          sealedHandshake: started.handshake,
          redirectUri,
          exchange: async () => ({ accessToken: TOKEN, login: 'made-up-again', scope: 'repo' }),
        });
        expect(await app.connections.githubTokenFor(returning)).toBe(TOKEN);
        const after = await row(returning);
        expect(after).toHaveLength(1);
        expect(after).not.toEqual(before);
        expect((await app.connections.githubConnectionFor(returning))?.login).toBe('made-up-again');
        const list = await listRepositories(app, returning);
        expect([list.status, (await list.json() as { repositories: string[] }).repositories]).toEqual([200, ['made-up/private']]);
      });
    });
  }

  it('goes with the account when its row is deleted', async () => {
    /* No account deletion exists yet; the foreign key takes the connection along when one does. */
    const [leaver] = await db().insert(schema.user).values({ name: 'Leaver', email: `${uniqueName('leaver')}@example.test`, provider: 'github', providerSubject: uniqueName('leaver') }).returning({ id: schema.user.id });
    const { connections } = await startedWith(KEY);
    await connections.saveGithubConnection(leaver!.id, { accessToken: TOKEN, login: 'made-up', scope: 'repo' });
    await damage(leaver!.id, 'changed');
    expect(await row(leaver!.id)).toHaveLength(1);
    await db().delete(schema.user).where(eq(schema.user.id, leaver!.id));
    expect(await row(leaver!.id)).toEqual([]);
  });

  it('made no request outside the fake GitHub', () => {
    expect(web.requests.length).toBeGreaterThan(0);
    expect(new Set(web.requests.map((url) => new URL(url).host))).toEqual(new Set(['api.github.com', 'raw.githubusercontent.com']));
  });
});
