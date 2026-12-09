/**
 * The records of MCP calls (`mcp_call`): written around every tool call by
 * `lib/http/mcp.ts` and for refused keys by `lib/http/api-key.ts`, shown to
 * the account's owner in Settings → API, deleted after `MCP_CALL_DAYS`.
 *
 * A record is metadata only (lib/domain/mcp-call.ts) and is written on its
 * own, never in a call's transaction: what a call rolls back, its record
 * keeps. Saving one never throws; `startCall` answers null instead, and the
 * caller decides what may still run.
 */
import { and, desc, eq, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { MCP_CALL_DAYS, MCP_CALL_PAGE, MCP_RATE_LIMIT } from '@/lib/constants';
import { isUuid } from '@/lib/domain/list';
import { CONNECTION, MCP_CALL_UNFINISHED_MS, type McpCallEffect, type McpCallResult, type McpKeyRefusal, type McpUnauthorizedReason } from '@/lib/domain/mcp-call';
import { db, schema } from '@/lib/infra/db';
import { errorSummary } from '@/lib/infra/error-summary';
import type { ApiKeyCaller } from '@/lib/services/api-keys';
import { hitRateBucket } from '@/lib/services/rate-limit';

const call = schema.mcpCall;

export interface CallStart {
  tool: string;
  effect: McpCallEffect;
  clientName: string | null;
  /** The Ree the call is about: recorded, as its id, only when it is the caller's own. */
  reeRef?: ReeRef;
}

/** How a call's arguments name a Ree: itself (id or slug), or one of the caller's bounty entries or runs. */
export interface ReeRef {
  ree?: unknown;
  bountyEntry?: unknown;
  bountyRun?: unknown;
}

export interface CallEnd {
  result: Exclude<McpCallResult, 'started'>;
  errorCode?: string | null;
  costCredits?: number | null;
  /** A Ree the call made. */
  reeId?: string | null;
}

/** The id of the caller's own Ree that `ref` names, looked up as the record is saved. */
function ownReeId(userId: string, ref: ReeRef | undefined) {
  const mine = (match: SQL) => sql<string>`(select ${schema.ree.id} from ${schema.ree} where ${and(match, eq(schema.ree.ownerId, userId))} limit 1)`;
  const id = (value: unknown) => (typeof value === 'string' && isUuid(value.trim()) ? value.trim() : null);
  if (typeof ref?.ree === 'string') {
    const key = ref.ree.trim();
    const slug = /^[a-z0-9-]{1,80}$/i.test(key) ? key.toLowerCase() : null;
    return isUuid(key) ? mine(eq(schema.ree.id, key)) : slug ? mine(eq(schema.ree.slug, slug)) : null;
  }
  const entry = id(ref?.bountyEntry);
  if (entry) return mine(sql`${schema.ree.id} = (select ${schema.bountyEntry.reeId} from ${schema.bountyEntry} where ${schema.bountyEntry.id} = ${entry} and ${schema.bountyEntry.userId} = ${userId})`);
  const run = id(ref?.bountyRun);
  if (run) return mine(sql`${schema.ree.id} = (select ${schema.bountyRun.reeId} from ${schema.bountyRun} where ${schema.bountyRun.id} = ${run} and ${schema.bountyRun.userId} = ${userId})`);
  return null;
}

async function saved<T>(what: string, write: () => Promise<T>): Promise<T | null> {
  try {
    return await write();
  } catch (error) {
    console.error(`mcp call record not saved (${what}): ${errorSummary(error)}`);
    return null;
  }
}

/** Saves the call as `started`, before it runs; its id, or null when it could not be saved. */
export async function startCall(caller: Pick<ApiKeyCaller, 'keyId' | 'user'>, start: CallStart): Promise<string | null> {
  return saved('start', async () => {
    const [row] = await db()
      .insert(call)
      .values({ userId: caller.user.id, keyId: caller.keyId, tool: start.tool, effect: start.effect, clientName: start.clientName, reeId: ownReeId(caller.user.id, start.reeRef), createdAt: new Date() })
      .returning({ id: call.id });
    return row!.id;
  });
}

/** Closes a started record. If it cannot be saved the record stays `started`: the call itself is already done. */
export async function finishCall(id: string, end: CallEnd): Promise<void> {
  await saved('finish', () =>
    db()
      .update(call)
      .set({ result: end.result, errorCode: end.errorCode ?? null, costCredits: end.costCredits ?? null, ...(end.reeId ? { reeId: end.reeId } : {}), finishedAt: new Date() })
      .where(and(eq(call.id, id), eq(call.result, 'started'))),
  );
}

/**
 * A call refused by the MCP limits. At most `MCP_RATE_LIMIT.perKey` of these
 * are recorded a minute for each key, so calling past the limit cannot fill
 * the table.
 */
export async function recordRateLimited(caller: Pick<ApiKeyCaller, 'keyId' | 'user'>, start: CallStart): Promise<void> {
  await saved('rate limited', async () => {
    if (!(await hitRateBucket(`mcp:limited:${caller.keyId}`, MCP_RATE_LIMIT.perKey, MCP_RATE_LIMIT.windowSeconds))) return;
    const now = new Date();
    await db().insert(call).values({ userId: caller.user.id, keyId: caller.keyId, tool: start.tool, effect: start.effect, clientName: start.clientName, result: 'rate_limited', errorCode: 'rate_limited', createdAt: now, finishedAt: now });
  });
}

/** A 401 for a key re0 knows, recorded at most once a minute for each key. */
export async function recordRefusedKey(refused: { userId: string; keyId: string; reason: McpKeyRefusal }): Promise<void> {
  await saved('refused key', async () => {
    if (!(await hitRateBucket(`mcp:refused:${refused.keyId}`, 1, 60))) return;
    const now = new Date();
    await db().insert(call).values({ userId: refused.userId, keyId: refused.keyId, tool: CONNECTION, effect: 'connection', result: 'failed', errorCode: refused.reason, createdAt: now, finishedAt: now });
  });
}

/*
 * Counted in memory and written by one update at a time, so a flood of 401s
 * never holds more than one connection of this instance. Each 401 waits only
 * for the write that holds its own hit: the one starting now, or, while one
 * is under way, the next, which every 401 arriving meanwhile shares.
 */
const waiting: Record<McpUnauthorizedReason, number> = { missing_key: 0, unknown_key: 0 };
let flight: Promise<void> | null = null;
let queued: Promise<void> | null = null;

function writeCounts(): Promise<void> {
  const batch = (async () => {
    for (const reason of Object.keys(waiting) as McpUnauthorizedReason[]) {
      const hits = waiting[reason];
      if (!hits) continue;
      waiting[reason] = 0;
      await saved('unauthorized', () =>
        db()
          .insert(schema.mcpUnauthorized)
          .values({ day: new Date().toISOString().slice(0, 10), reason, hits })
          .onConflictDoUpdate({ target: [schema.mcpUnauthorized.day, schema.mcpUnauthorized.reason], set: { hits: sql`${schema.mcpUnauthorized.hits} + ${hits}` } }),
      );
    }
  })();
  flight = batch.finally(() => {
    flight = null;
  });
  return flight;
}

/** A 401 for no key, or one re0 does not know: only the day's count goes up. Resolves once a write holding this hit has ended. */
export function countUnauthorized(reason: McpUnauthorizedReason): Promise<void> {
  waiting[reason] += 1;
  if (queued) return queued;
  if (!flight) return writeCounts();
  return (queued = flight.then(() => {
    queued = null;
    return writeCounts();
  }));
}

/* ------------------------------------------------------- the owner's list */

export interface McpCallItem {
  id: string;
  tool: string;
  effect: string;
  /** `unfinished`: started long enough ago that it can no longer end. */
  result: McpCallResult | 'unfinished';
  errorCode: string | null;
  costCredits: number | null;
  clientName: string | null;
  keyName: string;
  keyTail: string;
  /** The name of the account's own Ree it was about, while that Ree exists. */
  reeName: string | null;
  createdAt: Date;
}

/** The user's own call records, newest first, a page at a time; `before` is the last one's id of the page before. */
export async function listCalls(userId: string, before?: string | null, now = new Date()): Promise<{ items: McpCallItem[]; next: string | null }> {
  if (before && !isUuid(before)) return { items: [], next: null };
  const rows = await db()
    .select({
      id: call.id,
      tool: call.tool,
      effect: call.effect,
      result: call.result,
      errorCode: call.errorCode,
      costCredits: call.costCredits,
      clientName: call.clientName,
      keyName: schema.apiKey.name,
      keyTail: schema.apiKey.keyTail,
      reeName: schema.ree.name,
      createdAt: call.createdAt,
    })
    .from(call)
    .innerJoin(schema.apiKey, eq(schema.apiKey.id, call.keyId))
    .leftJoin(schema.ree, and(eq(schema.ree.id, call.reeId), eq(schema.ree.ownerId, userId), isNull(schema.ree.deletedAt)))
    .where(
      and(
        eq(call.userId, userId),
        before ? sql`(${call.createdAt}, ${call.id}) < (select c.created_at, c.id from mcp_call c where c.id = ${before} and c.user_id = ${userId})` : undefined,
      ),
    )
    .orderBy(desc(call.createdAt), desc(call.id))
    .limit(MCP_CALL_PAGE + 1);
  const items = rows.slice(0, MCP_CALL_PAGE).map((row) => ({
    ...row,
    result: row.result === 'started' && now.getTime() - row.createdAt.getTime() > MCP_CALL_UNFINISHED_MS ? ('unfinished' as const) : (row.result as McpCallResult),
  }));
  return { items, next: rows.length > MCP_CALL_PAGE ? items.at(-1)!.id : null };
}

/* ----------------------------------------------------------------- cleanup */

const PURGE_BATCH = 5_000;

/** Deletes records and daily counts older than `MCP_CALL_DAYS`, a batch at a time until none is left or `deadline` passes. */
export async function purgeCalls(now = new Date(), options: { deadline?: number; batch?: number } = {}): Promise<{ calls: number; done: boolean }> {
  const cutoff = new Date(now.getTime() - MCP_CALL_DAYS * 86_400_000);
  const batch = options.batch ?? PURGE_BATCH;
  await db().delete(schema.mcpUnauthorized).where(lt(schema.mcpUnauthorized.day, cutoff.toISOString().slice(0, 10)));
  let calls = 0;
  for (;;) {
    const old = db().select({ id: call.id }).from(call).where(lt(call.createdAt, cutoff)).orderBy(call.createdAt).limit(batch);
    const deleted = await db().delete(call).where(inArray(call.id, old)).returning({ id: call.id });
    calls += deleted.length;
    if (deleted.length < batch) return { calls, done: true };
    if (Date.now() > (options.deadline ?? Infinity)) return { calls, done: false };
  }
}
