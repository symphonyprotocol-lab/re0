/**
 * MCP call records (lib/services/mcp-calls.ts) through the official client
 * and the route: every call is recorded before it runs and closed with how
 * it ended, arguments that do not fit and unknown tools included; a call
 * whose record cannot be saved may only read; refused keys; the owner's own
 * list; the daily cleanup. Nothing a client sent reaches a record or a log
 * line.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { NextRequest } from 'next/server';
import { freezeDateAtWindowStart, pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';
import { SESSION_COOKIE } from '@/lib/http/cookies';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

/* What nothing may keep: sent as arguments, names and keys, and put into errors. */
const SECRET = 'sk-live-canary-do-not-keep';

const later: (() => unknown)[] = [];
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: (task: () => unknown) => void later.push(task) }));
let cookie: string | undefined;
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (name: string) => (name === SESSION_COOKIE && cookie ? { value: cookie } : undefined) }) }));

/** Replaces `list_favorite_rees`' work; and makes saving a call's start or end, or reading a key, fail. */
const hooks = vi.hoisted(() => ({
  favorites: null as null | (() => Promise<never>),
  noStart: false,
  noFinish: false,
  badKeyRead: null as null | Error,
  afterAnswer: null as null | Error,
}));
/* The question is answered and charged as usual, then the call fails. */
vi.mock('@/lib/services/private-posts', async (original) => {
  const real = await original<typeof import('@/lib/services/private-posts')>();
  return {
    ...real,
    processPrivatePost: async (...args: Parameters<typeof real.processPrivatePost>) => {
      const done = await real.processPrivatePost(...args);
      if (hooks.afterAnswer) throw hooks.afterAnswer;
      return done;
    },
  };
});
vi.mock('@/lib/services/ree-favorites', async (original) => {
  const real = await original<typeof import('@/lib/services/ree-favorites')>();
  return { ...real, listFavoriteRees: (...args: Parameters<typeof real.listFavoriteRees>) => (hooks.favorites ? hooks.favorites() : real.listFavoriteRees(...args)) };
});
vi.mock('@/lib/services/mcp-calls', async (original) => {
  const real = await original<typeof import('@/lib/services/mcp-calls')>();
  return {
    ...real,
    /* The real function, for an account that does not exist: the database refuses the row. */
    startCall: (caller: Parameters<typeof real.startCall>[0], start: Parameters<typeof real.startCall>[1]) =>
      real.startCall(hooks.noStart ? { keyId: caller.keyId, user: { ...caller.user, id: '00000000-0000-4000-8000-000000000000' } } : caller, start),
    /* The real function, with a code the table does not take. */
    finishCall: (id: string, end: Parameters<typeof real.finishCall>[1]) => real.finishCall(id, hooks.noFinish ? { ...end, errorCode: SECRET } : end),
  };
});
vi.mock('@/lib/services/api-keys', async (original) => {
  const real = await original<typeof import('@/lib/services/api-keys')>();
  return { ...real, identifyApiKey: (...args: Parameters<typeof real.identifyApiKey>) => (hooks.badKeyRead ? Promise.reject(hooks.badKeyRead) : real.identifyApiKey(...args)) };
});

const { createSession } = await import('@/lib/services/auth');
const { balanceOf } = await import('@/lib/services/credits');
const knowledge = await import('@/lib/services/knowledge');
const rees = await import('@/lib/services/rees');
const posts = await import('@/lib/services/posts');
const privatePosts = await import('@/lib/services/private-posts');
const { quietly } = await import('@/lib/services/mcp');
const models = await import('@/lib/infra/ai/models');
const apiKeys = await import('@/lib/services/api-keys');
const calls = await import('@/lib/services/mcp-calls');
const { hitRateBucket } = await import('@/lib/services/rate-limit');
const route = await import('@/app/api/mcp/route');
const listRoute = await import('@/app/api/account/mcp-calls/route');
const cronRoute = await import('@/app/api/cron/purge-mcp-calls/route');
const { db, schema } = await import('@/lib/infra/db');
const { MCP_CALL_DAYS, MCP_CALL_PAGE, MCP_RATE_LIMIT } = await import('@/lib/constants');

const URL_ = 'http://localhost:3000/api/mcp';
const QUESTION = 'When are refunds issued to the original payment method?';

let fake: FakeOpenAi;
beforeAll(async () => {
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  models.forgetModelCache();
});
afterAll(() => fake?.close());

/* Every line logged during a test; none may hold the secret. */
let logged: string[] = [];
beforeEach(() => {
  logged = [];
  later.length = 0;
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args.map((arg) => (arg instanceof Error ? `${arg.stack} ${JSON.stringify(arg)}` : typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' ')));
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(hooks, { favorites: null, noStart: false, noFinish: false, badKeyRead: null });
  cookie = undefined;
  expect(logged.join('\n')).not.toContain(SECRET);
  expect(logged.join('\n')).not.toMatch(/re0_sk_[0-9a-f]{8}|params:/);
});

async function person() {
  const subject = uniqueName('mcpc');
  return createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: subject, avatarUrl: null }, 'en', '/');
}

async function reeOf(ownerId: string, isPublic = false) {
  const { ree } = await rees.createRee(ownerId, { name: uniqueName('Ree').slice(0, 40), description: '', category: 'business', tags: [], systemPrompt: '', sampleQuestions: [], queryFee: 0, isPublic, color: undefined });
  return ree;
}

const routeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const request = new Request(input, init);
  const handler = { GET: route.GET, POST: route.POST, DELETE: route.DELETE }[request.method as 'GET' | 'POST' | 'DELETE'];
  return handler(request as Parameters<typeof route.POST>[0]);
};

async function connect(userId: string, canWrite = true) {
  const { secret, key } = await apiKeys.createApiKey(userId, { name: 'Laptop', canWrite });
  const client = new Client({ name: SECRET, version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(URL_), { fetch: routeFetch, requestInit: { headers: { authorization: `Bearer ${secret}` } } }));
  return { client, secret, keyId: key.id };
}

type ToolResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content: { type: string; text?: string }[] };
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as ToolResult;

/** One raw JSON-RPC message (or whatever is given) to the route. */
const post = (body: unknown, authorization?: string) =>
  routeFetch(URL_, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(authorization ? { authorization } : {}) }, body: JSON.stringify(body) });
const listTools = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };

/** The account's records, oldest first; none may hold the secret. */
async function records(userId: string) {
  const rows = await db().select().from(schema.mcpCall).where(eq(schema.mcpCall.userId, userId)).orderBy(asc(schema.mcpCall.createdAt), asc(schema.mcpCall.id));
  expect(JSON.stringify(rows)).not.toContain(SECRET);
  return rows;
}

const counted = async (reason: string) => {
  const [row] = await db().select({ hits: sql<number>`coalesce(sum(hits), 0)::int` }).from(schema.mcpUnauthorized).where(eq(schema.mcpUnauthorized.reason, reason));
  return Number(row!.hits);
};

describeWithDb('MCP call records: results', () => {
  it('records a read, a write, a refusal and an error with the key, and the account’s own Ree only', async () => {
    const { userId } = await person();
    const { client, keyId } = await connect(userId);
    const mine = await reeOf(userId);
    const other = await reeOf((await person()).userId, true);
    /* Published as the publish check would leave it: someone else's public Ree. */
    await db().update(schema.ree).set({ isPublished: true, publishedAt: new Date() }).where(eq(schema.ree.id, other.id));

    await call(client, 'get_ree', { ree: mine.slug });
    await call(client, 'get_ree', { ree: other.id });
    const created = await call(client, 'create_ree', { name: 'Made through MCP', category: 'business', intro: SECRET });
    await call(client, 'delete_ree', { ree: mine.id });
    await call(client, 'get_ree', { ree: SECRET });
    hooks.favorites = () => Promise.reject(new DrizzleQueryError('select $1', [SECRET], Object.assign(new Error(SECRET), { name: 'DatabaseError', code: '42703', detail: SECRET })));
    const broken = await call(client, 'list_favorite_rees');
    expect(broken).toMatchObject({ isError: true, structuredContent: { error: 'internal_error' } });
    expect(JSON.stringify(broken)).not.toContain(SECRET);

    const rows = await records(userId);
    expect(rows.map((row) => [row.tool, row.effect, row.result, row.errorCode, row.reeId])).toEqual([
      ['get_ree', 'read', 'ok', null, mine.id],
      ['get_ree', 'read', 'ok', null, null],
      ['create_ree', 'write', 'ok', null, created.structuredContent!.id],
      ['delete_ree', 'write', 'ok', null, mine.id],
      ['get_ree', 'read', 'failed', 'not_found', null],
      ['list_favorite_rees', 'read', 'failed', 'internal_error', null],
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({ keyId, costCredits: null });
      expect(row.finishedAt!.getTime()).toBeGreaterThanOrEqual(row.createdAt.getTime());
    }
    /* The log names the failed record. */
    expect(logged.find((line) => line.startsWith('mcp tool list_favorite_rees failed'))).toMatch(new RegExp(`cause=DatabaseError code=42703 ref=${rows.at(-1)!.id}$`));
    await client.close();
  });

  it('records what ask_ree cost, and a read-only key’s refused write', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    const source = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: 'Refunds', content: 'Refunds are issued to the original payment method within 14 days of the request.' });
    await knowledge.processKnowledge(source, { profile: false });
    const { client } = await connect(userId, false);
    const answer = await call(client, 'ask_ree', { ree: ree.id, question: QUESTION });
    expect(answer.structuredContent).toMatchObject({ status: 'answered' });
    await call(client, 'ask_ree', { ree: ree.id, question: `${QUESTION} ${SECRET}`, max_cost: 0 });
    await call(client, 'update_ree', { ree: ree.id, name: SECRET });
    expect((await records(userId)).map((row) => [row.tool, row.effect, row.result, row.errorCode, row.costCredits, row.reeId])).toEqual([
      ['ask_ree', 'ask', 'ok', null, answer.structuredContent!.cost, ree.id],
      ['ask_ree', 'ask', 'failed', 'max_cost_exceeded', null, ree.id],
      ['update_ree', 'write', 'failed', 'write_not_allowed', null, ree.id],
    ]);
    await client.close();
  });

  it('records what ask_ree was charged when it fails after the answer settled', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    const source = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: 'Refunds', content: 'Refunds are issued to the original payment method within 14 days of the request.' });
    await knowledge.processKnowledge(source, { profile: false });
    const { client } = await connect(userId, false);
    const before = await balanceOf(db(), userId);
    hooks.afterAnswer = new Error(SECRET);
    try {
      expect(await call(client, 'ask_ree', { ree: ree.id, question: QUESTION })).toMatchObject({ isError: true, structuredContent: { error: 'internal_error' } });
    } finally {
      hooks.afterAnswer = null;
    }
    const charged = before - (await balanceOf(db(), userId));
    expect(charged).toBeGreaterThan(0);
    expect((await records(userId)).map((row) => [row.tool, row.result, row.errorCode, row.costCredits, row.reeId])).toEqual([['ask_ree', 'failed', 'internal_error', charged, ree.id]]);
    await client.close();
  });

  it('saves the record as started before the work; one that never ends stays so, and later shows as unfinished', async () => {
    const { userId } = await person();
    const { client } = await connect(userId);
    let seen: string[] = [];
    let release!: () => void;
    const cutOff = new Promise<void>((resolve) => (release = resolve));
    hooks.favorites = async () => {
      seen = (await records(userId)).map((row) => row.result);
      release();
      return new Promise<never>(() => undefined);
    };
    void call(client, 'list_favorite_rees').catch(() => undefined);
    await cutOff;
    expect(seen).toEqual(['started']);
    const [row] = await records(userId);
    expect(row).toMatchObject({ result: 'started', finishedAt: null, errorCode: null });
    expect((await calls.listCalls(userId)).items[0]).toMatchObject({ result: 'started' });
    expect((await calls.listCalls(userId, null, new Date(row!.createdAt.getTime() + 16 * 60_000))).items[0]).toMatchObject({ result: 'unfinished' });
  });

  it('records the client by its known name when the request says it, other for any other, null without one', async () => {
    const { userId } = await person();
    const { secret } = await apiKeys.createApiKey(userId, { name: 'k' });
    /* Only the newer protocol sends the client's name with each call. */
    for (const [name, mode] of [['claude-code', 'auto'], [SECRET, 'auto'], ['claude-code', 'legacy']] as const) {
      const client = new Client({ name, version: '1.0.0' }, { versionNegotiation: { mode } });
      await client.connect(new StreamableHTTPClientTransport(new URL(URL_), { fetch: routeFetch, requestInit: { headers: { authorization: `Bearer ${secret}` } } }));
      expect((await call(client, 'list_my_rees')).isError).toBeFalsy();
      const bad = await call(client, 'get_ree', { ree: 7 });
      expect(bad.content[0]!.text).toContain('Input validation error');
      await client.close();
    }
    expect((await records(userId)).map((row) => [row.clientName, row.result])).toEqual(['claude-code', 'other', null].flatMap((name) => [[name, 'ok'], [name, 'failed']]));
  });

  it('keeps a failed record when the call’s own transaction rolls back', async () => {
    const { userId } = await person();
    const { client } = await connect(userId);
    const name = uniqueName('rolled');
    hooks.favorites = () =>
      db().transaction(async (tx) => {
        await tx.update(schema.user).set({ name }).where(eq(schema.user.id, userId));
        throw new Error(SECRET);
      });
    await call(client, 'list_favorite_rees');
    expect((await records(userId)).map((row) => [row.result, row.errorCode])).toEqual([['failed', 'internal_error']]);
    const [user] = await db().select({ name: schema.user.name }).from(schema.user).where(eq(schema.user.id, userId));
    expect(user!.name).not.toBe(name);
    await client.close();
  });
});

describeWithDb('MCP call records: rejected arguments and limits', () => {
  it('records arguments that do not fit and unknown tools, in the SDK’s words to the client', async () => {
    const { userId } = await person();
    const { client, secret } = await connect(userId);
    const bad = await call(client, 'create_ree', { name: 7, category: SECRET });
    expect(bad.isError).toBe(true);
    expect(bad.structuredContent).toBeUndefined();
    expect(bad.content[0]!.text).toMatch(/^Input validation error: Invalid arguments for tool create_ree: name: Invalid input: expected string, received number, category: /);
    await expect(call(client, SECRET)).rejects.toThrow(`Tool ${SECRET} not found`);
    await expect(call(client, 'constructor')).rejects.toThrow('Tool constructor not found');

    /* Refused by the SDK before any handler: recorded by the route; a notification is not a call. */
    const raw = (params: unknown, id: number | undefined = 1) => ({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), method: 'tools/call', params });
    for (const params of [{ name: 'publish_ree', arguments: SECRET }, { name: { text: SECRET } }]) {
      const response = await post(raw(params), `Bearer ${secret}`);
      expect(await response.text()).toContain('error');
    }
    await post({ jsonrpc: '2.0', method: 'tools/call', params: { name: 7 } }, `Bearer ${secret}`);

    expect((await records(userId)).map((row) => [row.tool, row.effect, row.result, row.errorCode])).toEqual([
      ['create_ree', 'write', 'failed', 'invalid_arguments'],
      ['unknown', 'unknown', 'failed', 'unknown_tool'],
      ['unknown', 'unknown', 'failed', 'unknown_tool'],
      ['publish_ree', 'write', 'failed', 'invalid_arguments'],
      ['unknown', 'unknown', 'failed', 'invalid_arguments'],
    ]);
    expect(await db().select().from(schema.ree).where(eq(schema.ree.ownerId, userId))).toHaveLength(0);
    await client.close();
  });

  it('counts rejected arguments towards the limit, then records calls over it, up to a number a minute', async () => {
    freezeDateAtWindowStart(MCP_RATE_LIMIT.windowSeconds);
    try {
      const { userId } = await person();
      const { client, secret, keyId } = await connect(userId);
      for (let at = 3; at < MCP_RATE_LIMIT.perKey; at += 1) await hitRateBucket(`mcp:key:${keyId}`, MCP_RATE_LIMIT.perKey, MCP_RATE_LIMIT.windowSeconds);
      /* The last three: arguments that do not fit, an unknown tool, and a malformed call. */
      expect((await call(client, 'create_ree', {})).content[0]!.text).toContain('Input validation error');
      await expect(call(client, 'nope')).rejects.toThrow('not found');
      await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_ree', arguments: 'x' } }, `Bearer ${secret}`);
      expect(await call(client, 'create_ree', {})).toMatchObject({ isError: true, structuredContent: { error: 'rate_limited' } });
      expect(await call(client, 'nope')).toMatchObject({ isError: true, structuredContent: { error: 'rate_limited' } });
      const limited = async () => (await records(userId)).filter((row) => row.result === 'rate_limited');
      expect((await limited()).map((row) => [row.tool, row.errorCode, Boolean(row.finishedAt)]).sort()).toEqual([
        ['create_ree', 'rate_limited', true],
        ['unknown', 'rate_limited', true],
      ]);
      for (let at = 0; at < MCP_RATE_LIMIT.perKey + 5; at += 1) await call(client, 'list_my_rees');
      expect(await limited()).toHaveLength(MCP_RATE_LIMIT.perKey);
      await client.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describeWithDb('MCP call records: when one cannot be saved', () => {
  it('refuses writes and questions before anything happens, and still reads', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    const { client } = await connect(userId);
    const before = await balanceOf(db(), userId);
    hooks.noStart = true;
    for (const [name, args] of [
      ['create_ree', { name: SECRET, category: 'business' }],
      ['update_ree', { ree: ree.id, name: SECRET }],
      ['delete_ree', { ree: ree.id }],
      ['add_knowledge', { ree: ree.id, kind: 'text', title: 't', content: SECRET }],
      ['create_post', { visibility: 'private', question: SECRET, rees: [ree.id] }],
      ['ask_ree', { ree: ree.id, question: SECRET }],
    ] as const) {
      expect(await call(client, name, args), name).toMatchObject({ isError: true, structuredContent: { error: 'record_unavailable' } });
    }
    expect(later).toHaveLength(0);
    expect(await balanceOf(db(), userId)).toBe(before);
    expect((await db().select().from(schema.ree).where(eq(schema.ree.ownerId, userId))).map((row) => [row.name, row.deletedAt])).toEqual([[ree.name, null]]);
    expect(await db().select().from(schema.knowledge).where(eq(schema.knowledge.reeId, ree.id))).toHaveLength(0);
    expect(await db().select().from(schema.post).where(eq(schema.post.userId, userId))).toHaveLength(0);

    for (const [name, args] of [['get_ree', { ree: ree.id }], ['list_my_rees', {}], ['list_posts', { feed: 'mine' }]] as const) expect((await call(client, name, args)).isError, name).toBeFalsy();
    expect((await call(client, 'get_ree', {})).content[0]!.text).toContain('Input validation error');
    expect(await records(userId)).toHaveLength(0);
    expect(logged.filter((line) => /^mcp call record not saved \(start\): type=\w+ cause=\w+ code=23503 ref=/.test(line)).length).toBeGreaterThanOrEqual(9);
    await client.close();
  });

  it('list_knowledge lists, but starts and recovers nothing', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId);
    const waiting = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: 'Waiting', content: 'One.' });
    const dead = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: 'Dead', content: 'Two.' });
    const long = new Date(Date.now() - 3_600_000);
    await db().update(schema.knowledge).set({ updatedAt: long }).where(eq(schema.knowledge.id, waiting));
    await db().update(schema.knowledge).set({ status: 'processing', updatedAt: long }).where(eq(schema.knowledge.id, dead));
    const state = () => db().select({ id: schema.knowledge.id, status: schema.knowledge.status, updatedAt: schema.knowledge.updatedAt }).from(schema.knowledge).where(inArray(schema.knowledge.id, [waiting, dead])).orderBy(asc(schema.knowledge.title));
    const before = await state();
    const { client } = await connect(userId);

    hooks.noStart = true;
    expect((await call(client, 'list_knowledge', { ree: ree.id })).structuredContent!.sources).toHaveLength(2);
    expect(later).toHaveLength(0);
    expect(await state()).toEqual(before);

    /* Recorded, it recovers the dead run and starts the waiting source, as the library page does. */
    hooks.noStart = false;
    expect((await call(client, 'list_knowledge', { ree: ree.id })).isError).toBeFalsy();
    expect(later).toHaveLength(1);
    expect((await state()).map((row) => row.status)).toEqual(['failed', 'pending']);
    await client.close();
  });

  it('answers a finished call even when its end cannot be saved: the record stays started', async () => {
    const { userId } = await person();
    const { client } = await connect(userId);
    hooks.noFinish = true;
    expect((await call(client, 'create_ree', { name: 'Kept', category: 'business' })).structuredContent).toMatchObject({ name: 'Kept' });
    expect((await records(userId)).map((row) => row.result)).toEqual(['started']);
    expect(logged.some((line) => /not saved \(finish\).* code=23514 /.test(line))).toBe(true);
    await client.close();
  });
});

describeWithDb('MCP call records: refused keys', () => {
  it('records a revoked or expired key and a disabled account, once a minute each, with the same 401', async () => {
    freezeDateAtWindowStart();
    try {
      const { userId } = await person();
      const [revoked, expired, live] = await Promise.all(['revoked', 'expired', 'live'].map((name) => apiKeys.createApiKey(userId, { name })));
      await apiKeys.revokeApiKey(userId, revoked!.key.id);
      await db().update(schema.apiKey).set({ expiresAt: new Date(Date.now() - 1_000) }).where(eq(schema.apiKey.id, expired!.key.id));
      await db().update(schema.user).set({ disabledAt: new Date() }).where(eq(schema.user.id, userId));
      const bodies = new Set<string>();
      for (const key of [revoked!, revoked!, expired!, live!, live!]) {
        const response = await post(listTools, `Bearer ${key.secret}`);
        expect(response.status).toBe(401);
        bodies.add(await response.text());
      }
      bodies.add(await (await post(listTools, `Bearer re0_sk_${'e'.repeat(64)}`)).text());
      expect(bodies.size).toBe(1);
      const rows = await records(userId);
      expect(rows.map((row) => [row.keyId, row.tool, row.effect, row.result, row.errorCode]).sort()).toEqual(
        [
          [revoked!.key.id, 'connection', 'connection', 'failed', 'key_revoked'],
          [expired!.key.id, 'connection', 'connection', 'failed', 'key_expired'],
          [live!.key.id, 'connection', 'connection', 'failed', 'account_disabled'],
        ].sort(),
      );
      vi.setSystemTime(Date.now() + 60_000);
      await post(listTools, `Bearer ${revoked!.secret}`);
      expect(await records(userId)).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('only counts requests with no key or an unknown one, at once too', async () => {
    const [missing, unknown, [{ n: rows } = { n: 0 }]] = [await counted('missing_key'), await counted('unknown_key'), await db().select({ n: sql<number>`count(*)::int` }).from(schema.mcpCall)];
    const responses = await Promise.all([
      ...Array.from({ length: 12 }, () => post(listTools)),
      ...Array.from({ length: 7 }, (_, at) => post(listTools, `Bearer ${at % 2 ? SECRET : `re0_sk_${'f'.repeat(64)}`}`)),
    ]);
    expect(responses.every((response) => response.status === 401)).toBe(true);
    expect([await counted('missing_key'), await counted('unknown_key')]).toEqual([missing + 12, unknown + 7]);
    const [after] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.mcpCall);
    expect(after!.n).toBe(rows);
    expect(JSON.stringify(await db().select().from(schema.mcpUnauthorized))).not.toContain(SECRET);
  });
});

describeWithDb('MCP call records: log lines', () => {
  it('answers and logs a failure before any tool without its message', async () => {
    hooks.badKeyRead = new DrizzleQueryError('select from api_key where key_digest = $1', [SECRET], Object.assign(new Error(SECRET), { code: '57P01', detail: SECRET }));
    const response = await post(listTools, `Bearer re0_sk_${'a'.repeat(64)}`);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'internal_error' });
    expect(logged).toEqual([expect.stringMatching(/^mcp request failed: type=\w+ cause=Error code=57P01 ref=/)]);
  });

  it('logs the work a call starts by type and code: deferred tasks, answers, reviews and knowledge', async () => {
    const { userId } = await person();
    const ree = await reeOf(userId, true);
    const broken = new DrizzleQueryError('insert $1', [SECRET], Object.assign(new Error(SECRET), { code: '23505', detail: SECRET }));
    const fails = () => Promise.reject(broken);
    await quietly('post x', fails)();

    const source = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: 'Refunds', content: 'Refunds are issued within 14 days of the request.' });
    await knowledge.processKnowledge(source, { profile: false });
    const { key } = await apiKeys.createApiKey(userId, { name: 'k', canWrite: true });
    const asked = await privatePosts.publishPrivatePost(userId, { question: QUESTION, detail: '', reeIds: [ree.id], fees: { [ree.id]: 20 }, lang: 'en' }, { source: 'api', apiKeyId: key.id });
    if (!asked.ok) throw new Error(asked.error);
    await privatePosts.processPrivatePost(asked.id, { answerOne: fails, aiAnswer: fails });

    /* A post made through MCP: a review that breaks, then one that refuses with a reason. */
    const posted = await posts.publishPost(userId, { question: `Is this reviewed ${uniqueName('ask')}`, detail: '', lang: 'en', apiKeyId: key.id });
    if (!posted.ok) throw new Error(posted.error);
    expect(await posts.moderatePost(posted.id, fails)).toBe('pending');
    expect(await posts.moderatePost(posted.id, async () => ({ publish: false, reason: SECRET }))).toBe('rejected');
    /* A private post asked on the web and made public. */
    const onWeb = await privatePosts.publishPrivatePost(userId, { question: `And this one ${uniqueName('ask')}`, detail: '', reeIds: [ree.id], fees: { [ree.id]: 20 }, lang: 'en' }, { source: 'post' });
    if (!onWeb.ok) throw new Error(onWeb.error);
    const copy = await privatePosts.convertToPublic(userId, onWeb.id, { anonymous: false });
    if (!copy.ok) throw new Error(copy.error);
    expect(await posts.moderatePost(copy.id, async () => ({ publish: false, reason: SECRET }))).toBe('rejected');

    const second = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: SECRET, content: `${SECRET} in the text.` });
    vi.spyOn(models, 'embedTexts').mockRejectedValue(broken);
    await knowledge.processKnowledge(second, { profile: false });

    for (const line of ['mcp post x failed: type=', `private answer ree=${ree.id} failed: type=`, `post ${posted.id} review failed: type=`, `post ${posted.id} refused by review: reason not logged`, `post ${copy.id} refused by review: reason not logged`, `knowledge ${second} failed code=embedding_unavailable type=`]) {
      expect(logged.some((entry) => entry.startsWith(line)), `${line}\n${logged.join('\n')}`).toBe(true);
    }
  });
});

describeWithDb('MCP call records: the owner’s list and the cleanup', () => {
  const insert = (userId: string, keyId: string, rows: { tool: string; createdAt: Date; reeId?: string }[]) =>
    db().insert(schema.mcpCall).values(rows.map((row) => ({ userId, keyId, effect: 'read', result: 'ok', ...row })));
  const get = (query = '') => listRoute.GET(new NextRequest(`http://localhost:3000/api/account/mcp-calls${query}`));

  it('shows each account only its own records, a page at a time, and nobody signed out', async () => {
    const [me, other] = [await person(), await person()];
    const mine = await apiKeys.createApiKey(me.userId, { name: 'My laptop' });
    const theirs = await apiKeys.createApiKey(other.userId, { name: 'Their laptop' });
    const [myRee, theirRee] = [await reeOf(me.userId), await reeOf(other.userId)];
    const at = Date.now();
    /* Pairs share a time: the id decides their order. */
    await insert(me.userId, mine.key.id, Array.from({ length: MCP_CALL_PAGE * 2 + 1 }, (_, n) => ({ tool: 'get_ree', createdAt: new Date(at - Math.floor(n / 2) * 1_000), reeId: n % 2 ? theirRee.id : myRee.id })));
    await insert(other.userId, theirs.key.id, [{ tool: 'list_posts', createdAt: new Date(at) }]);
    const [theirRow] = await records(other.userId);

    expect((await get()).status).toBe(401);
    expect((await listRoute.GET(new NextRequest('http://localhost:3000/api/account/mcp-calls', { headers: { authorization: `Bearer ${mine.secret}` } }))).status).toBe(401);

    cookie = me.sessionToken;
    const seen: { id: string; tool: string; keyName: string; keyTail: string; reeName: string | null; createdAt: string }[] = [];
    const sizes: number[] = [];
    for (let next: string | null = ''; next !== null; ) {
      const page = (await (await get(next ? `?before=${next}` : '')).json()) as { items: typeof seen; next: string | null };
      sizes.push(page.items.length);
      seen.push(...page.items);
      next = page.next;
    }
    expect(sizes).toEqual([MCP_CALL_PAGE, MCP_CALL_PAGE, 1]);
    expect(new Set(seen.map((item) => item.id)).size).toBe(MCP_CALL_PAGE * 2 + 1);
    expect(seen.map((item) => item.createdAt)).toEqual(seen.map((item) => item.createdAt).sort().reverse());
    expect(new Set(seen.map((item) => item.tool))).toEqual(new Set(['get_ree']));
    expect(new Set(seen.map((item) => `${item.keyName} ${item.keyTail}`))).toEqual(new Set([`My laptop ${mine.secret.slice(-4)}`]));
    /* Someone else's Ree is never named, even if a record held its id. */
    expect(new Set(seen.map((item) => item.reeName))).toEqual(new Set([myRee.name, null]));
    expect(JSON.stringify(seen)).not.toMatch(/digest|userId/i);
    /* Another account's record, or anything else, is no place to page from. */
    for (const before of [theirRow!.id, 'x']) expect(await (await get(`?before=${before}`)).json()).toEqual({ items: [], next: null });

    cookie = other.sessionToken;
    expect(((await (await get()).json()) as { items: { tool: string }[] }).items.map((item) => item.tool)).toEqual(['list_posts']);
  });

  it('deletes records and counts past 90 days, in batches, behind the cron secret', async () => {
    const { userId } = await person();
    const { key } = await apiKeys.createApiKey(userId, { name: 'k' });
    const now = new Date();
    const edge = now.getTime() - MCP_CALL_DAYS * 86_400_000;
    const day = (time: number) => new Date(time).toISOString().slice(0, 10);
    await insert(userId, key.id, [...[1, 2, 3, 4, 5].map((n) => ({ tool: 'old', createdAt: new Date(edge - n) })), { tool: 'kept', createdAt: new Date(edge) }, { tool: 'kept', createdAt: now }]);
    const days = [day(edge - 86_400_000), day(edge)];
    await db().insert(schema.mcpUnauthorized).values(days.map((value) => ({ day: value, reason: 'unknown_key', hits: 1 }))).onConflictDoNothing();

    /* Out of time after one batch: the next run goes on. */
    expect(await calls.purgeCalls(now, { batch: 2, deadline: 0 })).toEqual({ calls: 2, done: false });
    expect(await calls.purgeCalls(now, { batch: 2 })).toEqual({ calls: 3, done: true });
    expect((await records(userId)).map((row) => row.tool)).toEqual(['kept', 'kept']);
    expect((await db().select({ day: schema.mcpUnauthorized.day }).from(schema.mcpUnauthorized).where(inArray(schema.mcpUnauthorized.day, days))).map((row) => row.day)).toEqual([days[1]]);

    const run = (authorization?: string) => cronRoute.GET(new NextRequest('http://localhost:3000/api/cron/purge-mcp-calls', authorization ? { headers: { authorization } } : undefined));
    vi.stubEnv('CRON_SECRET', 'cron-test');
    try {
      expect((await run()).status).toBe(401);
      expect((await run('Bearer wrong')).status).toBe(401);
      const response = await run('Bearer cron-test');
      expect([response.status, (await response.json()).done]).toEqual([200, true]);
      vi.stubEnv('CRON_SECRET', '');
      expect((await run('Bearer ')).status).toBe(401);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
