/**
 * A GitHub connection that cannot be opened is kept, in every NODE_ENV:
 * everything that asks for its token goes on as if there were none, and the
 * row stays exactly as it was. Only the user's own disconnect or reconnect
 * changes it. GitHub is a fake; every value is made up.
 *
 * Assertions compare digests and labels, never the values themselves, so a
 * failure prints none of them.
 */
import { createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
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

const FIRST = randomBytes(32).toString('hex');
const SECOND = randomBytes(32).toString('hex');
const SHORT = randomBytes(8).toString('hex');
const TOKEN = `made-up-${randomBytes(12).toString('hex')}`;
const NEXT_TOKEN = `made-up-${randomBytes(12).toString('hex')}`;
const SERVER_TOKEN = `made-up-${randomBytes(12).toString('hex')}`;
const MODES = ['production', 'development', 'test'] as const;

interface Start {
  main?: string;
  fallback?: string;
}

/** What a start is meant to seal and open with, as `inUse` names it. */
type InUse = 'first' | 'second' | 'none';

/** How a saved connection may not open. The names stay numbers on purpose: test names are printed. */
const UNOPENED: { n: number; start: Start; uses: InUse; damage: ((sealed: string) => string) | null }[] = [
  { n: 1, start: { main: SECOND }, uses: 'second', damage: null },
  { n: 2, start: { main: SECOND, fallback: FIRST }, uses: 'second', damage: null },
  { n: 3, start: {}, uses: 'none', damage: null },
  { n: 4, start: { main: SHORT }, uses: 'none', damage: null },
  /* The first character of the sealed part, so the decoded bytes always change. */
  { n: 5, start: { main: FIRST }, uses: 'first', damage: (sealed) => sealed.replace(/\.(.)/, (_, first: string) => `.${first === 'A' ? 'B' : 'A'}`) },
  { n: 6, start: { main: FIRST }, uses: 'first', damage: (sealed) => sealed.slice(0, -8) },
  { n: 7, start: { main: FIRST }, uses: 'first', damage: () => 'made up' },
  { n: 8, start: { main: FIRST }, uses: 'first', damage: () => '.' },
];

/** The app as a server started this way has it: what it derives is kept per process, so each start loads its modules afresh. */
async function startApp(start: Start, mode: string) {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.stubEnv('NODE_ENV', mode);
  vi.stubEnv('GITHUB_READ_TOKEN', '');
  vi.stubEnv('ADMIN_SECRET_KEY', start.main);
  vi.stubEnv('CREDENTIAL_ENCRYPTION_KEY', start.fallback);
  return {
    credentials: await import('@/lib/infra/crypto/credentials'),
    auth: await import('@/lib/services/auth'),
    rees: await import('@/lib/services/rees'),
    credits: await import('@/lib/services/credits'),
    connections: await import('@/lib/services/connections'),
    knowledge: await import('@/lib/services/knowledge'),
    library: await import('@/lib/services/knowledge-library'),
    repositories: await import('@/app/api/auth/[provider]/repositories/route'),
    connect: await import('@/app/api/auth/[provider]/connect/route'),
  };
}
type App = Awaited<ReturnType<typeof startApp>>;

/** Opens a sealed value without the app's code or anything it has cached. */
function opensWith(secret: string, sealed: string): boolean {
  try {
    const [iv, body] = sealed.split('.').map((part) => Buffer.from(part, 'base64url')) as [Buffer, Buffer];
    const opener = createDecipheriv('aes-256-gcm', Buffer.from(hkdfSync('sha256', secret, 're0/github-connection/v1', 'aes-gcm', 32)), iv, { authTagLength: 16 });
    opener.setAuthTag(body.subarray(-16));
    opener.update(body.subarray(0, -16));
    opener.final();
    return true;
  } catch {
    return false;
  }
}

/** What the app really used, from something it seals. Asked last: asking sooner would fill what the app caches. */
async function inUse(app: App): Promise<InUse | 'unknown'> {
  const sealed = await app.credentials.sealCredential('probe', 'github').catch(() => null);
  if (sealed === null) return 'none';
  if (opensWith(FIRST, sealed)) return 'first';
  return opensWith(SECOND, sealed) ? 'second' : 'unknown';
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

/** A digest of every column, and the row's version: writing the same values again would change the version. */
async function saved(userId: string) {
  const { rows } = await db().execute<{ version: string; place: string; columns: Record<string, unknown> }>(
    sql`select g.xmin::text as version, g.ctid::text as place, to_jsonb(g) as columns from ${schema.githubConnection} g where g.user_id = ${userId}`,
  );
  return rows.map(({ version, place, columns }) => ({ version, place, ...Object.fromEntries(Object.entries(columns).map(([name, value]) => [name, digest(value)])) }));
}

/** The sealed token, for checks whose result is only true or false. */
async function sealedToken(userId: string): Promise<string> {
  const [row] = await db().select({ value: schema.githubConnection.encryptedToken }).from(schema.githubConnection).where(eq(schema.githubConnection.userId, userId));
  return row!.value;
}

const named = (value: string | null): string | null =>
  value === null ? null : ({ [TOKEN]: 'owner', [NEXT_TOKEN]: 'next', [SERVER_TOKEN]: 'server' } as Record<string, string>)[value] ?? 'unknown';
const tokenOf = async (app: App, userId: string) => named(await app.connections.githubTokenFor(userId));

/** A refusal's code, and never an error's own text. */
const refusal = (promise: Promise<unknown>) => promise.then(() => 'accepted', (error: { code?: unknown }) => (typeof error.code === 'string' ? error.code : 'failed'));

async function listRepositories(app: App, userId: string) {
  signedIn.id = userId;
  const response = await app.repositories.GET(new NextRequest('http://localhost/api/auth/github/repositories'), { params: Promise.resolve({ provider: 'github' }) });
  return { status: response.status, body: (await response.json()) as unknown };
}

const add = (app: App, userId: string, reeId: string, name: string) => app.knowledge.addKnowledge(userId, { id: reeId }, { kind: 'github', url: `made-up/${name}` });

async function sourceOf(app: App, reeId: string, id: string) {
  const detail = await app.knowledge.knowledgeDetail(reeId, id);
  return { status: detail!.status, error: detail!.error, passages: detail!.chunks.length > 0 };
}

async function sourceCount(reeId: string) {
  return db().$count(schema.knowledge, eq(schema.knowledge.reeId, reeId));
}

describe.skipIf(!TEST_DATABASE_URL)('GitHub connections', () => {
  let fake: FakeOpenAi;
  let web: FakeWeb;
  /** Who each request to GitHub came from: 'owner', 'next', 'server', 'unknown', or null for nobody. */
  const seen: (string | null)[] = [];
  const printed: string[] = [];
  const consoles: { mockRestore(): void }[] = [];
  const users: string[] = [];

  /* The private repository answers the server's token too: it must still never be read on an owner's behalf. */
  const serve = (name: string, visibility: 'public' | 'private') => {
    const repo = `api.github.com/repos/made-up/${name}`;
    const answer = (body: () => Response) => (_url: URL, init: RequestInit | undefined) => {
      const caller = named(authorization(init)?.replace('Bearer ', '') ?? null);
      seen.push(caller);
      return visibility === 'public' || (caller !== null && caller !== 'unknown') ? body() : jsonResponse({ message: 'Not Found' }, 404);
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
      const caller = named(authorization(init)?.replace('Bearer ', '') ?? null);
      seen.push(caller);
      return caller === 'owner' || caller === 'next' ? jsonResponse([{ full_name: 'made-up/private' }]) : jsonResponse({}, 401);
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    for (const spy of consoles.splice(0)) spy.mockRestore();
  });
  afterAll(async () => {
    for (const id of users) await db().delete(schema.githubConnection).where(eq(schema.githubConnection.userId, id));
    web?.restore();
    await fake?.close();
  });

  function recordConsole() {
    printed.length = 0;
    for (const method of ['debug', 'error', 'info', 'log', 'warn'] as const) {
      consoles.push(vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => void printed.push(parts.map((part) => (part instanceof Error ? `${part.message} ${part.stack}` : String(part))).join(' '))));
    }
  }

  /** A user with a Ree, and a connection unless told otherwise. */
  async function account(app: App, connected = true) {
    const name = uniqueName('ghconn');
    const { userId } = await app.auth.createSession({ provider: 'github', subject: name, handle: name, email: `${name}@example.test`, displayName: 'G', avatarUrl: null }, 'en', '/');
    users.push(userId);
    if (connected) expect(await refusal(app.connections.saveGithubConnection(userId, { accessToken: TOKEN, login: 'made-up', scope: 'repo' }))).toBe('accepted');
    await app.rees.saveDraft(userId, { ...newReeDraft(), name: 'Sources', category: 'technology', step: 4, reached: 4 });
    const { ree } = await app.rees.createReeFromDraft(userId);
    return { userId, reeId: ree.id };
  }

  async function damageToken(userId: string, damage: ((sealed: string) => string) | null) {
    if (!damage) return;
    const sealed = await sealedToken(userId);
    const damaged = damage(sealed);
    expect(damaged === sealed).toBe(false);
    expect(await refusal(db().update(schema.githubConnection).set({ encryptedToken: damaged }).where(eq(schema.githubConnection.userId, userId)))).toBe('accepted');
  }

  const NOT_CONNECTED = { status: 422, body: expect.objectContaining({ error: 'github_not_connected' }) as unknown };
  const REFUSED = { status: 'failed', error: 'github_not_connected', passages: false };

  describe.each(MODES)('%s', (mode) => {
    it.each(UNOPENED)('keeps one that cannot be opened, and goes on without it: $n', async ({ start, uses, damage }) => {
      const first = await startApp({ main: FIRST }, mode);
      const { userId, reeId } = await account(first);
      const bystander = await account(first);
      /* One source read while the connection opened, and three whose imports run when it no longer does. */
      const ready = await add(first, userId, reeId, 'private');
      await first.knowledge.processKnowledge(ready, { profile: false });
      expect(await sourceOf(first, reeId, ready)).toEqual({ status: 'ready', error: null, passages: true });
      const beforeHolds = await first.credits.balanceOf(db(), userId);
      const queued: string[] = [];
      for (let at = 0; at < 3; at += 1) queued.push(await add(first, userId, reeId, 'private'));
      const original = await sealedToken(userId);
      await damageToken(userId, damage);
      expect(opensWith(FIRST, await sealedToken(userId))).toBe(damage === null);
      const before = await saved(userId);
      const others = await saved(bystander.userId);
      expect([before.length, others.length]).toEqual([1, 1]);
      const kept = async () => expect(await saved(userId)).toEqual(before);

      recordConsole();
      const app = await startApp(start, mode);
      const sources = await sourceCount(reeId);

      /* The token itself. */
      for (let call = 0; call < 2; call += 1) {
        expect(await tokenOf(app, userId)).toBeNull();
        await kept();
      }
      expect(await Promise.all(Array.from({ length: 6 }, () => tokenOf(app, userId)))).toEqual(Array(6).fill(null));
      await kept();

      /* The repository list: GitHub is not asked. */
      seen.length = 0;
      for (let call = 0; call < 2; call += 1) {
        expect(await listRepositories(app, userId)).toEqual(NOT_CONNECTED);
        await kept();
      }
      expect(seen).toEqual([]);

      /* Adding and reprocessing a private repository: one anonymous look each, then a refusal. */
      for (let call = 0; call < 2; call += 1) {
        seen.length = 0;
        expect(await refusal(add(app, userId, reeId, 'private'))).toBe('github_not_connected');
        expect(seen).toEqual([null]);
        await kept();
      }
      seen.length = 0;
      expect(await refusal(app.knowledge.refreshKnowledge(userId, reeId, ready))).toBe('github_not_connected');
      await kept();
      expect(await refusal(app.library.runBatch(userId, reeId, { action: 'reprocess', ids: [ready] }))).toBe('github_not_connected');
      await kept();
      expect(seen).toEqual([null, null]);
      /* What was read before stays readable, and nothing was added. */
      expect(await sourceOf(app, reeId, ready)).toEqual({ status: 'ready', error: null, passages: true });
      expect(await sourceCount(reeId)).toBe(sources);

      /* A waiting import fails after one anonymous look, and is not started again. */
      seen.length = 0;
      await app.knowledge.processKnowledge(queued[0]!, { profile: false });
      expect(await sourceOf(app, reeId, queued[0]!)).toEqual(REFUSED);
      await kept();
      await app.knowledge.processKnowledge(queued[0]!, { profile: false });
      expect(await app.knowledge.recoverStale(reeId)).not.toContain(queued[0]);
      expect(await app.knowledge.queuedKnowledge(500)).not.toContain(queued[0]);
      expect(seen).toEqual([null]);
      await kept();

      /* All of them at once. */
      seen.length = 0;
      const [tokens, lists, adds] = await Promise.all([
        Promise.all([tokenOf(app, userId), tokenOf(app, userId)]),
        Promise.all([listRepositories(app, userId), listRepositories(app, userId)]),
        Promise.all([refusal(add(app, userId, reeId, 'private')), refusal(add(app, userId, reeId, 'private')), refusal(app.knowledge.refreshKnowledge(userId, reeId, ready))]),
        app.knowledge.processQueued(queued.slice(1), { parallel: 2 }),
      ]);
      expect(tokens).toEqual([null, null]);
      expect(lists).toEqual([NOT_CONNECTED, NOT_CONNECTED]);
      expect(adds).toEqual(Array(3).fill('github_not_connected'));
      for (const id of queued.slice(1)) expect(await sourceOf(app, reeId, id)).toEqual(REFUSED);
      expect(seen).toEqual(Array(5).fill(null));
      expect(await app.credits.balanceOf(db(), userId)).toBe(beforeHolds);
      await kept();

      /* Public repositories are still read: anonymously, or with the server's token, which still never reads a private one. */
      for (const [serverToken, caller] of [['', null], [SERVER_TOKEN, 'server']] as const) {
        vi.stubEnv('GITHUB_READ_TOKEN', serverToken);
        seen.length = 0;
        const open = await add(app, userId, reeId, 'public');
        await app.knowledge.processKnowledge(open, { profile: false });
        expect(await sourceOf(app, reeId, open)).toEqual({ status: 'ready', error: null, passages: true });
        expect([...new Set(seen)]).toEqual([caller]);
        await kept();
        seen.length = 0;
        expect(await refusal(add(app, userId, reeId, 'private'))).toBe('github_not_connected');
        expect(seen).toEqual([caller]);
        await kept();
      }
      expect(await inUse(app)).toBe(uses);

      /* Nothing printed holds a value or says why. */
      const output = printed.join('\n');
      const values = [FIRST, SECOND, SHORT, TOKEN, SERVER_TOKEN, original, original.split('.')[1]!];
      expect(values.some((value) => output.includes(value))).toBe(false);
      expect(/decrypt|encrypt|cipher|credential|secret|sealed|ADMIN_SECRET_KEY|OperationError/i.test(output)).toBe(false);
      /* The three refused imports were recorded, so the check above had something to read. */
      expect(printed.filter((line) => line.includes('code=github_not_connected')).length).toBe(3);

      /* Undamaged, it opens again as it was. */
      const again = await startApp({ main: FIRST }, mode);
      expect(await tokenOf(again, userId)).toBe(damage === null ? 'owner' : null);
      expect(await inUse(again)).toBe('first');
      await kept();
      expect(await saved(bystander.userId)).toEqual(others);
    }, 60_000);

    it('uses one that opens, and changes nothing with or without one', async () => {
      const app = await startApp({ main: FIRST }, mode);
      const connected = await account(app);
      const none = await account(app, false);
      const before = await saved(connected.userId);
      expect(before).toHaveLength(1);

      expect(await tokenOf(app, connected.userId)).toBe('owner');
      seen.length = 0;
      expect(await listRepositories(app, connected.userId)).toEqual({ status: 200, body: expect.objectContaining({ repositories: ['made-up/private'] }) as unknown });
      for (const name of ['private', 'public']) {
        const id = await add(app, connected.userId, connected.reeId, name);
        await app.knowledge.processKnowledge(id, { profile: false });
        expect(await sourceOf(app, connected.reeId, id)).toEqual({ status: 'ready', error: null, passages: true });
      }
      expect([...new Set(seen)]).toEqual(['owner']);
      expect(await saved(connected.userId)).toEqual(before);

      expect(await tokenOf(app, none.userId)).toBeNull();
      seen.length = 0;
      expect(await listRepositories(app, none.userId)).toEqual(NOT_CONNECTED);
      expect(seen).toEqual([]);
      expect(await refusal(add(app, none.userId, none.reeId, 'private'))).toBe('github_not_connected');
      expect(seen).toEqual([null]);
      const open = await add(app, none.userId, none.reeId, 'public');
      await app.knowledge.processKnowledge(open, { profile: false });
      expect(await sourceOf(app, none.reeId, open)).toEqual({ status: 'ready', error: null, passages: true });
      expect([...new Set(seen)]).toEqual([null]);
      expect(await saved(none.userId)).toEqual([]);
      expect(await inUse(app)).toBe('first');
    }, 30_000);

    it.each([
      { state: 'opens', damage: null },
      { state: 'cannot be opened', damage: () => 'made up' },
    ])('one that $state changes only when its user disconnects or reconnects', async ({ damage }) => {
      const app = await startApp({ main: FIRST }, mode);
      const leaving = await account(app);
      const returning = await account(app);
      const bystander = await account(app);
      for (const { userId } of [leaving, returning, bystander]) await damageToken(userId, damage);
      const others = await saved(bystander.userId);
      const [before] = await saved(returning.userId);
      expect(await tokenOf(app, leaving.userId)).toBe(damage ? null : 'owner');
      /* The connections tab offers to reauthorize one that cannot be opened (v48 gh-stale). */
      expect(await app.connections.githubConnectionFor(leaving.userId)).toMatchObject({ stale: Boolean(damage) });
      expect(await saved(leaving.userId)).toHaveLength(1);

      signedIn.id = leaving.userId;
      const left = await app.connect.DELETE(new NextRequest('http://localhost/api/auth/github/connect', { method: 'DELETE' }), { params: Promise.resolve({ provider: 'github' }) });
      expect([left.status, await left.json(), await saved(leaving.userId)]).toEqual([200, { connection: null }, []]);
      expect(await saved(returning.userId)).toEqual([before]);

      vi.stubEnv('GITHUB_OAUTH_CLIENT_ID', 'made-up-client');
      vi.stubEnv('GITHUB_OAUTH_CLIENT_SECRET', 'made-up-value');
      const redirectUri = 'http://localhost/api/auth/github/callback/connect';
      const handshake = await app.connections.beginGithubConnect({ returnTo: '/', redirectUri });
      const complete = (state: string | null) => app.connections.completeGithubConnect({
        userId: returning.userId,
        code: 'made-up-code',
        state,
        sealedHandshake: handshake.handshake,
        redirectUri,
        exchange: async () => ({ accessToken: NEXT_TOKEN, login: 'made-up-again', scope: 'repo read:org' }),
      });
      /* Started, and not finished: still nothing changes. */
      expect(await refusal(complete('made-up-state'))).not.toBe('accepted');
      expect(await saved(returning.userId)).toEqual([before]);

      expect(await refusal(complete(new URL(handshake.redirectUrl).searchParams.get('state')))).toBe('accepted');
      const after = await saved(returning.userId);
      expect(after).toHaveLength(1);
      const changed = Object.keys(after[0]!).filter((name) => (after[0] as Record<string, string>)[name] !== (before as Record<string, string>)[name]);
      expect(changed.filter((name) => name !== 'version' && name !== 'place').sort()).toEqual(['connected_at', 'encrypted_token', 'github_login', 'scope']);
      expect(await tokenOf(app, returning.userId)).toBe('next');
      expect((await listRepositories(app, returning.userId)).status).toBe(200);
      expect(await saved(returning.userId)).toEqual(after);
      expect(await saved(bystander.userId)).toEqual(others);
      expect(await inUse(app)).toBe('first');
    }, 30_000);
  });

  it('asked GitHub only at its API and file hosts', () => {
    expect(web.requests.length).toBeGreaterThan(0);
    expect([...new Set(web.requests.map((url) => new URL(url).host))].sort()).toEqual(['api.github.com', 'raw.githubusercontent.com']);
  });
});
