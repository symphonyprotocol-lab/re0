/**
 * Knowledge: the six kinds of rebuild-proposal.md 2.1, from added to ready.
 *
 * Adding one checks it first -- the upload against Blob, a repository's
 * access (public, or through the owner's GitHub connection), a website's
 * domain claim -- outside any transaction, then writes the row and
 * reserves its processing cost in one transaction. Processing runs after the
 * response (Next's `after`, inside the route's `maxDuration`): read or fetch
 * or transcribe → chunk → embed → store, and settle the reservation to the
 * real price, or release all of it when anything fails. Every step lands in
 * the row's processing record.
 *
 * Large sources (a repository of a thousand files, a 500-page site) take
 * minutes, so three things keep them from dying half-way:
 *   - repositories and websites claim one of a few slots per owner and in
 *     all (`claimRun`); a burst waits in `pending` and the queue cron
 *     (`/api/cron/knowledge`, every minute) or the library's poll starts
 *     each as a slot frees, rather than ten runs starving each other;
 *   - embedded passages are staged slice by slice (`knowledge_stage`), and a
 *     run beats a heartbeat while it works; a run that stops beating was
 *     killed, and `recoverStale` settles what it spent and queues the source
 *     again on a fresh reservation -- the next attempt embeds only what was
 *     not staged, so nothing is paid for twice -- up to
 *     `KNOWLEDGE_MAX_RESUMES` times before it fails as `interrupted`;
 *   - the routes allow 800 s, Vercel's maximum on Pro (`KNOWLEDGE_RUN_MAX_MS`).
 */
import { createHash } from 'node:crypto';
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, lt, not, or, sql, type SQL } from 'drizzle-orm';
import {
  AUDIO_MAX_BYTES,
  CRAWL_PROGRESS_MS,
  DOCUMENT_MAX_BYTES,
  KNOWLEDGE_BATCH_MAX,
  KNOWLEDGE_CLAIM_WINDOW_MS,
  KNOWLEDGE_EXTRACT_MAX_BYTES,
  KNOWLEDGE_HEARTBEAT_MS,
  KNOWLEDGE_HEARTBEAT_STALE_MS,
  KNOWLEDGE_MAX_RESUMES,
  KNOWLEDGE_QUEUE_BATCH,
  KNOWLEDGE_QUEUE_PARALLEL,
  KNOWLEDGE_RUN_MAX_MS,
  KNOWLEDGE_SLOT_POOLS,
  KNOWLEDGE_STAGE_SLICE,
  KNOWLEDGE_TITLE_MAX,
  LIST_PAGE_SIZES,
  PREVIEW_CHUNKS_MAX,
} from '@/lib/constants';
import {
  activity,
  assemble,
  audioFormat,
  audioProblem,
  chunkSections,
  CHUNK_TARGET_TOKENS,
  estimateTokens,
  holdFor,
  progressThrottle,
  stripNul,
  validDocument,
  validText,
  type CrawlProgress,
  type DraftChunk,
  type KnowledgeActivity,
  type KnowledgeChild,
  type KnowledgeKind,
  type Section,
} from '@/lib/domain/knowledge';
import type { Locator } from '@/lib/domain/answer';
import { clampPage, likePattern, type ListResult } from '@/lib/domain/list';
import { parseGithubRepo, parseWebUrl, repositoryTitle, repositoryUrl, type RepositoryRef } from '@/lib/domain/sources';
import { embedTexts, endpointFor, forgetModelCache, type ModelEndpoint } from '@/lib/infra/ai/models';
import { storingSpace } from '@/lib/services/reembed';
import { transcribeAudio } from '@/lib/infra/ai/transcription';
import { isKnowledgeUploadPath } from '@/lib/domain/blob-path';
import { blobSize, readBlob } from '@/lib/infra/blob';
import { documentSections, ProcessingFailure } from '@/lib/infra/connectors';
import { simulatedFailureFor } from '@/lib/infra/connectors/failure';
import { checkRepositoryScope, fetchRepositoryFiles, resolveRepository } from '@/lib/infra/connectors/github';
import { crawlSite, fetchPage } from '@/lib/infra/connectors/web';
import { db, schema, type Tx } from '@/lib/infra/db';
import { githubTokenFor, hasVerifiedDomainFor } from '@/lib/services/connections';
import { heldFor, InsufficientCredits, placeHold, reserveKnowledgeUsage, settleHold } from '@/lib/services/credits';
import { afterKnowledgeReady } from '@/lib/services/profile';
import { drainProviderCalls, flushTransfer, meterTransfer, withProviderMeter } from '@/lib/infra/ai/provider-meter';
import { chargeLateReceipt, settleRun } from '@/lib/services/metered-work';
import { ProviderCostUnavailable, providerTotal, type ProviderCharge } from '@/lib/domain/provider-cost';
import { providerPrices } from '@/lib/services/provider-pricing';

export type NewKnowledge = (
  | { kind: 'document'; blobPath: string; fileName: string }
  | { kind: 'audio'; blobPath: string; fileName: string; consent: boolean }
  | { kind: 'text'; title: string; content: string }
  | { kind: 'github'; url: string }
  | { kind: 'page'; url: string }
  | { kind: 'site'; url: string }
) & { folderId?: string | null };

/** A new source whose input has been checked: uploads carry their stored size, URLs their parsed form. */
export type CheckedKnowledge = (
  | { kind: 'document'; blobPath: string; fileName: string; size: number }
  | { kind: 'audio'; blobPath: string; fileName: string; size: number }
  | { kind: 'text'; title: string; content: string }
  | { kind: 'github'; ref: RepositoryRef; fullName: string; private: boolean }
  | { kind: 'page'; url: URL }
  | { kind: 'site'; url: URL }
) & { folderId?: string | null };

export type KnowledgeInputCode =
  | 'invalid_document'
  | 'invalid_audio'
  | 'm4a_too_long'
  | 'consent_required'
  | 'invalid_text'
  | 'invalid_url'
  | 'invalid_github_url'
  | 'github_not_connected'
  | 'github_repo_not_found'
  | 'github_ref_not_found'
  | 'domain_unverified'
  | 'source_unreachable'
  | 'upload_missing'
  | 'invalid_folder'
  | 'invalid_title'
  | 'busy'
  | 'not_found';

export class KnowledgeInputError extends Error {
  constructor(readonly code: KnowledgeInputCode) {
    super(code);
    this.name = 'KnowledgeInputError';
  }
}

/** The HTTP status a refusal answers with: missing rows 404, a busy row 409, the rest 422. */
export function inputErrorStatus(code: KnowledgeInputCode): number {
  if (code === 'not_found') return 404;
  if (code === 'busy') return 409;
  if (code === 'source_unreachable') return 502;
  return 422;
}

export function appendActivity(entries: KnowledgeActivity[]) {
  return sql`${schema.knowledge.activity} || ${JSON.stringify(entries)}::jsonb`;
}

/** The record without its `crawling` line: one is kept while a site is read, none once it is stored. */
const withoutCrawling = sql`coalesce((select jsonb_agg(e order by i) from jsonb_array_elements(${schema.knowledge.activity}) with ordinality as a(e, i) where e ->> 'code' <> 'crawling'), '[]'::jsonb)`;

/**
 * A website's crawl, as far as it has got: 「找到 46 个页面」 and 「正在抓取：32 / 46
 * 个页面」. Each replaces the line it wrote before (the run's own `found`, any
 * `crawling`), so the record keeps one of each however big the site. Written
 * only while `runId` is still the source's processing run; a failed write is
 * a missed one.
 */
export async function recordCrawlProgress(knowledgeId: string, runId: string, progress: CrawlProgress, now = new Date()): Promise<void> {
  const lines = [activity('found', { runId, pages: progress.found }, now), activity('crawling', { runId, done: progress.done, found: progress.found }, now)];
  await db()
    .update(schema.knowledge)
    .set({
      activity: sql`coalesce((select jsonb_agg(e order by i) from jsonb_array_elements(${schema.knowledge.activity}) with ordinality as a(e, i) where not (e ->> 'code' = 'crawling' or (e ->> 'code' = 'found' and e -> 'detail' ->> 'runId' = ${runId}))), '[]'::jsonb) || ${JSON.stringify(lines)}::jsonb`,
    })
    .where(
      and(
        eq(schema.knowledge.id, knowledgeId),
        eq(schema.knowledge.status, 'processing'),
        sql`exists (select 1 from ${schema.knowledgeCostRun} c where c.knowledge_id = ${knowledgeId}::uuid and c.run_id = ${runId} and c.status = 'processing')`,
      ),
    );
}

/* ------------------------------------------------------------------ checks */

/**
 * Check that the repository can be read: a public one by anyone, a private
 * one through the owner's GitHub connection (`resolveRepository`); and that
 * the branch, tag or commit a `/tree/` URL names exists. Answers the ref as
 * it is stored, its ref settled when `/tree/a/b` could be read two ways.
 */
export async function checkRepository(ownerId: string, ref: RepositoryRef): Promise<{ fullName: string; private: boolean; ref: RepositoryRef }> {
  try {
    const access = await resolveRepository(ref, await githubTokenFor(ownerId));
    if (!access.ok) throw new KnowledgeInputError(access.reason === 'not_found' ? 'github_repo_not_found' : 'github_not_connected');
    const scoped = await checkRepositoryScope(ref, access.repository, access.token);
    if (!scoped) throw new KnowledgeInputError('github_ref_not_found');
    return { fullName: access.repository.fullName, private: access.repository.private, ref: scoped };
  } catch (error) {
    if (error instanceof KnowledgeInputError) throw error;
    /* Throttled or unanswered: `resolveRepository` already turned a refused owner token into `not_connected`. */
    throw new KnowledgeInputError('source_unreachable');
  }
}

/** An upload's pathname as `/api/upload-token` issues it (`isKnowledgeUploadPath`). */
export function ownUploadPath(ownerId: string, blobPath: string): boolean {
  return isKnowledgeUploadPath(blobPath, ownerId);
}

async function checkUpload(ownerId: string, blobPath: string, fileName: string, valid: (name: string, size: number) => boolean, code: KnowledgeInputCode) {
  if (!ownUploadPath(ownerId, blobPath) || !valid(fileName, 1)) throw new KnowledgeInputError(code);
  const size = await blobSize(blobPath);
  if (size === null) throw new KnowledgeInputError('upload_missing');
  if (!valid(fileName, size)) throw new KnowledgeInputError(code);
  return size;
}

/**
 * Checks a new source -- before any transaction opens, so no database
 * connection waits on Blob, GitHub or DNS.
 */
export async function checkKnowledge(ownerId: string, input: NewKnowledge): Promise<CheckedKnowledge> {
  const folderId = input.folderId ?? null;
  switch (input.kind) {
    case 'document': {
      const size = await checkUpload(ownerId, input.blobPath, input.fileName, validDocument, 'invalid_document');
      return { kind: 'document', blobPath: input.blobPath, fileName: input.fileName, size, folderId };
    }
    case 'audio': {
      if (!input.consent) throw new KnowledgeInputError('consent_required');
      const size = await checkUpload(ownerId, input.blobPath, input.fileName, (name, bytes) => audioProblem(name, bytes) !== 'invalid_audio', 'invalid_audio');
      const problem = audioProblem(input.fileName, size);
      if (problem) throw new KnowledgeInputError(problem);
      return { kind: 'audio', blobPath: input.blobPath, fileName: input.fileName, size, folderId };
    }
    case 'text':
      if (!validText(input.title, input.content)) throw new KnowledgeInputError('invalid_text');
      return { ...input, folderId };
    case 'github': {
      const ref = parseGithubRepo(input.url);
      if (!ref) throw new KnowledgeInputError('invalid_github_url');
      const repository = await checkRepository(ownerId, ref);
      return { kind: 'github', ...repository, folderId };
    }
    case 'page': {
      const url = parseWebUrl(input.url);
      if (!url) throw new KnowledgeInputError('invalid_url');
      return { kind: 'page', url, folderId };
    }
    case 'site': {
      const url = parseWebUrl(input.url);
      if (!url) throw new KnowledgeInputError('invalid_url');
      if (!(await hasVerifiedDomainFor(ownerId, url.hostname))) throw new KnowledgeInputError('domain_unverified');
      return { kind: 'site', url, folderId };
    }
  }
}

/** The title a fetched source starts with (prototype: `host + path`, or `owner/name`). */
function urlTitle(url: URL): string {
  return `${url.hostname}${url.pathname === '/' ? '' : url.pathname}`.slice(0, KNOWLEDGE_TITLE_MAX);
}

async function folderBelongs(tx: Tx, reeId: string, folderId: string | null | undefined): Promise<string | null> {
  if (!folderId) return null;
  if (!/^[0-9a-f-]{36}$/i.test(folderId)) throw new KnowledgeInputError('invalid_folder');
  const [folder] = await tx
    .select({ id: schema.knowledgeFolder.id })
    .from(schema.knowledgeFolder)
    .where(and(eq(schema.knowledgeFolder.id, folderId), eq(schema.knowledgeFolder.reeId, reeId)))
    .limit(1);
  if (!folder) throw new KnowledgeInputError('invalid_folder');
  return folder.id;
}

/**
 * A run stopped before a paid call that would take the source past the most
 * its owner agreed it may cost (`maxCredits`, MCP's `add_knowledge
 * max_cost`). An `InsufficientCredits`, so every provider wrapper lets it
 * through and the run fails and settles as a short balance does: what was
 * spent is charged, the rest of the reservation goes back.
 */
export class CostCapReached extends InsufficientCredits {
  constructor(needed: number, cap: number) {
    super(needed, cap);
    this.name = 'CostCapReached';
  }
}

/**
 * The cap a source was added with and the supplier charges since then, all
 * runs (resumed ones included); none once it is refreshed or reprocessed --
 * that is a new decision by its owner (`interruptions` counts the same way).
 */
function costCap(log: readonly KnowledgeActivity[]): { max: number; spent: ProviderCharge[] } | null {
  let start = -1;
  log.forEach((entry, at) => {
    if (entry.code === 'added' || entry.code === 'refresh') start = at;
  });
  const opened = log[start];
  const max = opened?.code === 'added' ? Number(opened.detail?.maxCredits) : NaN;
  if (!Number.isSafeInteger(max) || max < 0) return null;
  const spent = log.slice(start + 1).filter((entry) => entry.code === 'provider_usage').map((entry) => JSON.parse(String(entry.detail!.charge)) as ProviderCharge);
  return { max, spent };
}

/** Writes the row and reserves its cost. Throws `InsufficientCredits` from the ledger. `maxCredits`: the most its processing may cost (`CostCapReached`). */
export async function createKnowledgeInTx(tx: Tx, ownerId: string, ree: { id: string }, input: CheckedKnowledge, now = new Date(), options: { maxCredits?: number; viaKeyId?: string } = {}): Promise<string> {
  const folderId = await folderBelongs(tx, ree.id, input.folderId);
  let values: Omit<typeof schema.knowledge.$inferInsert, 'reeId'>;
  let hold: number;
  switch (input.kind) {
    case 'document':
    case 'audio': {
      const title = input.fileName.slice(0, KNOWLEDGE_TITLE_MAX);
      hold = input.kind === 'audio' ? holdFor('audio', input.size) : holdFor('document');
      values = {
        kind: input.kind,
        title,
        originalTitle: title,
        source: input.blobPath,
        fileName: input.fileName,
        fileSize: input.size,
        consentAt: input.kind === 'audio' ? now : null,
      };
      break;
    }
    case 'text': {
      const title = input.title.trim();
      hold = holdFor('text', input.content);
      values = { kind: 'text', title, originalTitle: title, content: input.content.trim() };
      break;
    }
    case 'github': {
      hold = holdFor('github');
      const title = repositoryTitle(input.fullName, input.ref).slice(0, KNOWLEDGE_TITLE_MAX);
      values = { kind: 'github', title, originalTitle: title, source: repositoryUrl(input.ref) };
      break;
    }
    case 'page':
    case 'site':
      hold = holdFor(input.kind);
      values = { kind: input.kind, title: urlTitle(input.url), originalTitle: urlTitle(input.url), source: input.url.href };
      break;
  }
  const [row] = await tx
    .insert(schema.knowledge)
    .values({ ...values, reeId: ree.id, folderId, addedViaKey: options.viaKeyId ?? null, status: 'pending', activity: [activity('added', { credits: hold, ...(options.maxCredits === undefined ? {} : { maxCredits: options.maxCredits }) }, now)], createdAt: now, updatedAt: now })
    .returning({ id: schema.knowledge.id });
  const holdId = await placeHold(tx, { userId: ownerId, kind: 'knowledge', amount: hold, refId: row!.id, reeId: ree.id, note: values.title }, now);
  await snapshotCostRun(tx, holdId, row!.id, now);
  return row!.id;
}

/** `viaKeyId`: the API key an MCP client added it with (docs/design/self-test.md D13). */
export async function addKnowledge(ownerId: string, ree: { id: string }, input: NewKnowledge, options: { maxCredits?: number; viaKeyId?: string } = {}): Promise<string> {
  const checked = await checkKnowledge(ownerId, input);
  return db().transaction((tx) => createKnowledgeInTx(tx, ownerId, ree, checked, new Date(), options));
}

/* ---------------------------------------------------------- reprocessing */

type KnowledgeRow = typeof schema.knowledge.$inferSelect;

async function snapshotCostRun(tx: Tx, holdId: string, knowledgeId: string, now: Date) {
  const [source] = await tx.select({ title: schema.knowledge.title, kind: schema.knowledge.kind, reeId: schema.ree.id, reeName: schema.ree.name, userId: schema.ree.ownerId })
    .from(schema.knowledge).innerJoin(schema.ree, eq(schema.knowledge.reeId, schema.ree.id)).where(eq(schema.knowledge.id, knowledgeId));
  if (!source) throw new Error('knowledge cost source missing');
  await tx.insert(schema.knowledgeCostRun).values({ ...source, id: holdId, knowledgeId, status: 'pending', createdAt: now }).onConflictDoNothing();
}

function processingRun(row: Pick<KnowledgeRow, 'activity'>): string | undefined {
  const entry = row.activity.filter((item) => item.code === 'processing').at(-1);
  return String(entry?.detail?.runId ?? entry?.at ?? '');
}
function ownsProcessingRun(row: Pick<KnowledgeRow, 'status' | 'activity'> | undefined, runId: string): boolean {
  return row?.status === 'processing' && processingRun(row) === runId;
}
function runCharges(log: KnowledgeActivity[], runId: string): ProviderCharge[] {
  return log.filter((entry) => entry.code === 'provider_usage' && entry.detail?.runId === runId)
    .map((entry) => JSON.parse(String(entry.detail!.charge)) as ProviderCharge);
}

/** Persist each successful supplier response, including its price snapshot, before proceeding. */
async function recordProviderCharge(knowledgeId: string, charge: ProviderCharge): Promise<void> {
  const outcome = await db().transaction(async (tx) => {
    const [row] = await tx.select().from(schema.knowledge).where(eq(schema.knowledge.id, knowledgeId)).for('update');
    // Receipts outlive source content, including late replies after a stale run was refunded.
    await tx.update(schema.knowledgeCostRun).set({ charges: sql`${schema.knowledgeCostRun.charges} || ${JSON.stringify([charge])}::jsonb` })
      .where(and(eq(schema.knowledgeCostRun.runId, charge.runId), sql`not exists (select 1 from jsonb_array_elements(${schema.knowledgeCostRun.charges}) c where c->>'id' = ${charge.id})`));
    // A run already closed (refunded as dead, or purged) is billed for what arrived late.
    if (!row) {
      if (charge.costUsd !== null) await chargeLateReceipt(tx, charge.runId);
      return 'stale';
    }
    const previous = runCharges(row!.activity, charge.runId);
    if (previous.some((entry) => entry.id === charge.id)) return null;
    const current = ownsProcessingRun(row, charge.runId);
    await tx.update(schema.knowledge).set({ activity: appendActivity([activity('provider_usage', { runId: charge.runId, charge: JSON.stringify(charge), ...(current ? {} : { late: 1 }) })]) }).where(eq(schema.knowledge.id, knowledgeId));
    // A late supplier cost is billed to the run it belongs to, without touching a newer run's credits.
    if (!current) {
      if (charge.costUsd !== null) await chargeLateReceipt(tx, charge.runId);
      return 'stale';
    }
    // An unresolved receipt reserves nothing; the known costs around it still do.
    if (charge.costUsd === null) return null;
    const holdId = await heldFor(tx, knowledgeId, 'knowledge');
    if (!holdId) throw new Error('knowledge reservation missing');
    try {
      const known = [...previous, charge].filter((entry) => entry.costUsd !== null);
      const extra = await reserveKnowledgeUsage(tx, holdId, providerTotal(known).credits, { reeId: row!.reeId, note: row!.title });
      if (extra > 0) await tx.update(schema.knowledge).set({ activity: appendActivity([activity('reserved', { credits: extra })]) }).where(eq(schema.knowledge.id, knowledgeId));
    } catch (error) {
      // Allocation checks the full balance before mutating; retain the usage record even on refusal.
      if (error instanceof InsufficientCredits) return error;
      throw error;
    }
    return null;
  });
  if (outcome === 'stale') throw new Error('stale processing run');
  if (outcome) throw outcome;
}

/**
 * Before a paid call: the run's known costs plus the estimated cost of every
 * call in flight (this one included) are reserved, or `InsufficientCredits`
 * stops the call before it is made (the supplier is never paid for work the
 * balance cannot cover). The bill is still the measured usage; whatever the
 * estimates reserved beyond it is returned at settlement.
 */
async function reserveEstimate(knowledgeId: string, runId: string, inflight: readonly string[]): Promise<void> {
  await db().transaction(async (tx) => {
    const [row] = await tx.select().from(schema.knowledge).where(eq(schema.knowledge.id, knowledgeId)).for('update');
    if (!row || !ownsProcessingRun(row, runId)) throw new Error('stale processing run');
    const holdId = await heldFor(tx, knowledgeId, 'knowledge');
    if (!holdId) throw new Error('knowledge reservation missing');
    const known = runCharges(row.activity, runId).filter((entry) => entry.costUsd !== null);
    const cap = costCap(row.activity);
    if (cap) {
      /* Everything spent since it was added, every run, plus the calls about to be made. */
      const total = providerTotal([...cap.spent.filter((entry) => entry.costUsd !== null), ...inflight.map((costUsd) => ({ costUsd }))]).credits;
      if (total > cap.max) throw new CostCapReached(total, cap.max);
    }
    const extra = await reserveKnowledgeUsage(tx, holdId, providerTotal([...known, ...inflight.map((costUsd) => ({ costUsd }))]).credits, { reeId: row.reeId, note: row.title });
    if (extra > 0) await tx.update(schema.knowledge).set({ activity: appendActivity([activity('reserved', { credits: extra, estimate: 1 })]) }).where(eq(schema.knowledge.id, knowledgeId));
  });
}

/** Initial reservation only; supplier responses determine the final price. */
export function reprocessHold(row: Pick<KnowledgeRow, 'kind' | 'content' | 'fileSize'>): number {
  if (row.kind === 'text') return holdFor('text', row.content ?? '');
  if (row.kind === 'audio') return holdFor('audio', row.fileSize ?? 0);
  return holdFor(row.kind);
}

/**
 * The network half of the reprocess check: a repository must still be
 * public or readable through the GitHub connection, a website still needs its domain. Run before the transaction.
 */
export async function checkReprocess(ownerId: string, rows: readonly Pick<KnowledgeRow, 'kind' | 'source'>[]): Promise<void> {
  for (const row of rows) {
    if (row.kind === 'github') {
      const ref = parseGithubRepo(row.source);
      if (!ref) throw new KnowledgeInputError('invalid_github_url');
      await checkRepository(ownerId, ref);
    }
    if (row.kind === 'site') {
      const url = parseWebUrl(row.source);
      if (!url) throw new KnowledgeInputError('invalid_url');
      if (!(await hasVerifiedDomainFor(ownerId, url.hostname))) throw new KnowledgeInputError('domain_unverified');
    }
  }
}

/**
 * Reprocess ready or failed sources: each a fresh usage reservation, charged again
 * (8.2, "重新处理"), its old passages replaced when it succeeds. All or none:
 * a busy row or a short balance refuses the whole batch.
 */
export async function reprocessInTx(tx: Tx, ownerId: string, reeId: string, ids: readonly string[], now = new Date()): Promise<void> {
  const rows = await tx
    .select()
    .from(schema.knowledge)
    .where(and(inArray(schema.knowledge.id, [...ids]), eq(schema.knowledge.reeId, reeId), isNull(schema.knowledge.deletedAt)))
    /* In id order, as a publish locks a Ree's knowledge (no deadlock between the two). */
    .orderBy(schema.knowledge.id)
    .for('update');
  if (rows.length !== new Set(ids).size) throw new KnowledgeInputError('not_found');
  if (rows.some((row) => row.status === 'pending' || row.status === 'processing')) throw new KnowledgeInputError('busy');
  for (const row of rows) {
    const hold = reprocessHold(row);
    await tx
      .update(schema.knowledge)
      .set({ status: 'pending', error: null, updatedAt: now, activity: appendActivity([activity('refresh', { credits: hold }, now)]) })
      .where(eq(schema.knowledge.id, row.id));
    const holdId = await placeHold(tx, { userId: ownerId, kind: 'knowledge', amount: hold, refId: row.id, reeId, note: row.title }, now);
    await snapshotCostRun(tx, holdId, row.id, now);
  }
}

export async function refreshKnowledge(ownerId: string, reeId: string, knowledgeId: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(knowledgeId)) throw new KnowledgeInputError('not_found');
  const [row] = await db()
    .select({ kind: schema.knowledge.kind, source: schema.knowledge.source })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.id, knowledgeId), eq(schema.knowledge.reeId, reeId), isNull(schema.knowledge.deletedAt)))
    .limit(1);
  if (!row) throw new KnowledgeInputError('not_found');
  await checkReprocess(ownerId, [row]);
  await db().transaction((tx) => reprocessInTx(tx, ownerId, reeId, [knowledgeId]));
}

/* -------------------------------------------------------------- processing */

interface Extracted {
  sections: Section[];
  /** Passages built by the kind itself (audio windows); otherwise the sections are chunked. */
  chunks?: DraftChunk[];
  audioSeconds?: number;
  log: KnowledgeActivity[];
  /** A fetched page's own title, used when the owner has not renamed the source. */
  title?: string;
  /** A repository's commit and scope, so a resumed run reads the same revision. */
  pin?: RepositoryPin;
}

/** The commit a repository source was read at, and the ref and folder it was read from. */
export interface RepositoryPin {
  revision: string;
  scope: RepositoryRef;
}

/** A passage spans at most this much audio, so the second it cites is near what it says. */
const AUDIO_PASSAGE_SECONDS = 120;

/** Transcript segments grouped into passages of about the chunker's target size, each citing its first second. */
function audioChunks(segments: readonly { start: number; text: string }[]): DraftChunk[] {
  const chunks: DraftChunk[] = [];
  let buffer: string[] = [];
  let start = 0;
  let tokens = 0;
  const flush = (): void => {
    if (buffer.length > 0) chunks.push({ ordinal: chunks.length, content: buffer.join(' '), locator: { time: Math.floor(start) } });
    buffer = [];
    tokens = 0;
  };
  for (const segment of segments) {
    const size = estimateTokens(segment.text);
    if (tokens > 0 && (tokens + size > CHUNK_TARGET_TOKENS || segment.start - start >= AUDIO_PASSAGE_SECONDS)) flush();
    if (buffer.length === 0) start = segment.start;
    buffer.push(segment.text);
    tokens += size;
  }
  flush();
  return chunks;
}

async function ownerOf(reeId: string): Promise<string> {
  const [ree] = await db().select({ ownerId: schema.ree.ownerId }).from(schema.ree).where(eq(schema.ree.id, reeId)).limit(1);
  return ree!.ownerId;
}

/** Reads the source. `pin`: a resumed repository is read at the commit and scope its first attempt read. */
async function extract(row: KnowledgeRow, pin?: RepositoryPin, onCrawl?: (progress: CrawlProgress) => Promise<void>): Promise<Extracted> {
  if (simulatedFailureFor(row.fileName, row.title, row.originalTitle)) {
    throw new ProcessingFailure('simulated', 'the name asks for the failure path (test environments only)');
  }
  switch (row.kind) {
    case 'text':
      return { sections: [{ text: row.content ?? '', locator: {} }], log: [] };
    case 'document': {
      if (!row.source || !row.fileName) throw new ProcessingFailure('source_missing', 'no stored file');
      const bytes = await readBlob(row.source);
      if (!bytes) throw new ProcessingFailure('source_missing', 'the file is not in storage');
      meterTransfer('blob_read', bytes.length);
      if (bytes.length > DOCUMENT_MAX_BYTES) throw new ProcessingFailure('unsupported_format', 'file too large');
      return { sections: await documentSections(bytes, row.fileName), log: [] };
    }
    case 'audio': {
      const format = row.fileName ? audioFormat(row.fileName) : null;
      if (!row.source || !format) throw new ProcessingFailure('source_missing', 'no stored audio');
      const bytes = await readBlob(row.source);
      if (!bytes) throw new ProcessingFailure('source_missing', 'the file is not in storage');
      meterTransfer('blob_read', bytes.length);
      if (bytes.length > AUDIO_MAX_BYTES) throw new ProcessingFailure('unsupported_format', 'file too large');
      const transcript = await transcribeAudio(bytes, format);
      if (transcript.segments.length === 0) throw new ProcessingFailure('empty_text', 'nothing was transcribed');
      const seconds = Math.max(transcript.durationSeconds, transcript.segments.at(-1)?.end ?? 0);
      return {
        sections: transcript.segments.map((segment) => ({
          text: segment.text,
          locator: { time: Math.floor(segment.start) },
          child: { label: '', time: Math.round(segment.start * 10) / 10, end: Math.round(segment.end * 10) / 10 },
        })),
        chunks: audioChunks(transcript.segments),
        audioSeconds: seconds,
        log: [activity('transcribed', { seconds })],
      };
    }
    case 'github': {
      const ref = parseGithubRepo(row.source);
      if (!ref) throw new ProcessingFailure('github_repo_not_found', 'not a repository URL');
      /* A public repository is read without a connection; a private one fails `github_not_connected` without it. */
      const snapshot = await fetchRepositoryFiles(ref, await githubTokenFor(await ownerOf(row.reeId)), pin ? { pin } : {});
      return {
        sections: snapshot.files.map((file) => ({ text: file.content, locator: { path: file.path }, byLines: true, child: { label: file.path, path: file.path } })),
        log: [
          activity('fetched', {
            files: snapshot.files.length,
            revision: snapshot.revision.slice(0, 7),
            ...(snapshot.unread ? { unread: snapshot.unread } : {}),
            ...(snapshot.olderVersions ? { olderVersions: snapshot.olderVersions } : {}),
          }),
        ],
        pin: { revision: snapshot.revision, scope: snapshot.scope },
      };
    }
    case 'page': {
      const page = await fetchPage(row.source ?? '');
      return { sections: [{ text: page.markdown, locator: { url: page.url } }], log: [activity('fetched', { pages: 1 })], title: page.title };
    }
    case 'site': {
      const entry = parseWebUrl(row.source);
      if (!entry) throw new ProcessingFailure('source_missing', 'not a URL');
      const { pages, truncated } = await crawlSite(entry, onCrawl ? { onProgress: onCrawl } : {});
      return {
        sections: pages.map((page) => ({ text: page.markdown, locator: { url: page.url }, child: { label: page.title.slice(0, 300), url: page.url } })),
        log: [activity('fetched', truncated ? { pages: pages.length, truncated: 1 } : { pages: pages.length })],
      };
    }
  }
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * A failure in one short line. A failed query is named by the opening words
 * of its statement and by the database's own error (SQLSTATE, message,
 * detail) -- never the whole statement and its parameters: a staging
 * insert's are thousands of vectors, and the log line is cut long before
 * the cause it ends with.
 */
export function failureDetail(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const parts = [clip(error.message.split('\n', 1)[0]!, 200)];
  const seen = new Set<unknown>([error]);
  for (let cause = error.cause; cause instanceof Error && !seen.has(cause) && seen.size < 5; cause = cause.cause) {
    seen.add(cause);
    const { code, detail } = cause as Error & { code?: unknown; detail?: unknown };
    const said = clip(cause.message.split('\n', 1)[0]!, 300);
    parts.push(`cause=${typeof code === 'string' ? `${code} ` : ''}${said}${typeof detail === 'string' && detail ? ` (${clip(detail, 300)})` : ''}`);
  }
  return parts.join(' ');
}

/** One `embedTexts` call with the run's model entry: it splits into provider-sized batches and runs a few at a time. */
async function embedAll(texts: string[], endpoint: ModelEndpoint): Promise<number[][]> {
  try {
    return (await embedTexts(texts, endpoint)).vectors;
  } catch (error) {
    if (error instanceof ProviderCostUnavailable || error instanceof InsufficientCredits) throw error;
    throw new ProcessingFailure('embedding_unavailable', error instanceof Error ? failureDetail(error) : 'embedding failed');
  }
}

/* ---------------------------------------------------- slots and liveness */

export type SlotPool = keyof typeof KNOWLEDGE_SLOT_POOLS;

/** The pool whose slot a kind takes (`KNOWLEDGE_SLOT_POOLS`), or null for the quick kinds that never wait. */
export function slotPool(kind: string): SlotPool | null {
  for (const [pool, { kinds }] of Object.entries(KNOWLEDGE_SLOT_POOLS) as [SlotPool, (typeof KNOWLEDGE_SLOT_POOLS)[SlotPool]][]) {
    if ((kinds as readonly string[]).includes(kind)) return pool;
  }
  return null;
}

/**
 * A processing row's run's last heartbeat (null: started before heartbeats).
 * The outer row is named in full: Drizzle leaves a column unqualified in a
 * one-table query, and a bare `id` here would be the cost run's own.
 */
const lastBeat = sql<Date | string | null>`(select max(c.heartbeat_at) from ${schema.knowledgeCostRun} c where c.knowledge_id = "knowledge"."id" and c.status = 'processing')`;

/**
 * A `processing` row whose run is dead: silent for `KNOWLEDGE_HEARTBEAT_STALE_MS`,
 * or claimed longer ago than any function may live. A run from before
 * heartbeats is judged by its age alone, as it always was.
 */
function deadRun(now: Date): SQL {
  const silent = new Date(now.getTime() - KNOWLEDGE_HEARTBEAT_STALE_MS);
  const outlived = new Date(now.getTime() - KNOWLEDGE_RUN_MAX_MS - 60_000);
  const legacy = new Date(now.getTime() - STALE_PROCESSING_MS);
  return sql`(case when ${lastBeat} is null then ${schema.knowledge.updatedAt} < ${legacy}
    else (${lastBeat} < ${silent} or ${schema.knowledge.updatedAt} < ${outlived}) end)`;
}

/**
 * Whether a source of this owner may start now in its pool: fewer live runs
 * of the pool's kinds than the owner's and the platform's limits. Taken
 * under one advisory lock, so two claims cannot both see the last slot.
 */
async function slotFree(tx: Tx, reeId: string, pool: SlotPool, now: Date): Promise<boolean> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('re0:knowledge-slots'))`);
  const [owner] = await tx.select({ id: schema.ree.ownerId }).from(schema.ree).where(eq(schema.ree.id, reeId));
  const [busy] = await tx
    .select({
      mine: sql<number>`count(*) filter (where ${schema.ree.ownerId} = ${owner?.id ?? null})::int`,
      all: sql<number>`count(*)::int`,
    })
    .from(schema.knowledge)
    .innerJoin(schema.ree, eq(schema.ree.id, schema.knowledge.reeId))
    .where(and(eq(schema.knowledge.status, 'processing'), inArray(schema.knowledge.kind, [...KNOWLEDGE_SLOT_POOLS[pool].kinds]), not(deadRun(now))));
  return slotsAllow(busy?.mine ?? 0, busy?.all ?? 0, KNOWLEDGE_SLOT_POOLS[pool]);
}

/** The slot rule on its own: under both the owner's and the platform's limit. */
export function slotsAllow(mine: number, all: number, limits: { owner: number; global: number }): boolean {
  return mine < limits.owner && all < limits.global;
}

/**
 * Claims a pending row for this run (pending → processing), or answers null:
 * nothing to claim (another run has it), or no slot free in its pool -- it
 * stays `pending` and is started later.
 */
async function claimRun(knowledgeId: string, runId: string, now: Date): Promise<KnowledgeRow | null> {
  return db().transaction(async (tx) => {
    const [waiting] = await tx
      .select({ kind: schema.knowledge.kind, reeId: schema.knowledge.reeId })
      .from(schema.knowledge)
      .where(and(eq(schema.knowledge.id, knowledgeId), eq(schema.knowledge.status, 'pending')));
    if (!waiting) return null;
    const pool = slotPool(waiting.kind);
    if (pool && !(await slotFree(tx, waiting.reeId, pool, now))) return null;
    const [claimed] = await tx
      .update(schema.knowledge)
      .set({ status: 'processing', updatedAt: now, activity: appendActivity([activity('processing', { runId }, now)]) })
      .where(and(eq(schema.knowledge.id, knowledgeId), eq(schema.knowledge.status, 'pending')))
      .returning();
    if (!claimed) return null;
    const holdId = await heldFor(tx, knowledgeId, 'knowledge');
    if (!holdId) throw new Error('knowledge reservation missing');
    await snapshotCostRun(tx, holdId, knowledgeId, now);
    await tx.update(schema.knowledgeCostRun).set({ runId, status: 'processing', metered: true, heartbeatAt: now }).where(eq(schema.knowledgeCostRun.id, holdId));
    return claimed;
  });
}

/** Beats the run's heartbeat until stopped; a beat never overlaps the last one, and a failed beat is only a missed one. */
function startHeartbeat(runId: string): () => void {
  let beating = false;
  const timer = setInterval(() => {
    if (beating) return;
    beating = true;
    db()
      .update(schema.knowledgeCostRun)
      .set({ heartbeatAt: new Date() })
      .where(and(eq(schema.knowledgeCostRun.runId, runId), eq(schema.knowledgeCostRun.status, 'processing')))
      .then(() => undefined, () => undefined)
      .finally(() => { beating = false; });
  }, KNOWLEDGE_HEARTBEAT_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

/* ------------------------------------------------------------- staging */

/** What makes a staged passage reusable: its text and where it points. */
export function passageDigest(chunk: Pick<DraftChunk, 'content' | 'locator'>): string {
  return createHash('sha256').update(chunk.content).update('\u0000').update(JSON.stringify(chunk.locator)).digest('base64url');
}

/**
 * Which passages still need embedding, given what an earlier attempt staged:
 * a staged row is kept when its ordinal, digest and model entry match;
 * everything else staged is dropped.
 */
export function stagePlan(
  digests: readonly string[],
  staged: readonly { ordinal: number; digest: string; configId: string }[],
  config: string,
): { kept: Set<number>; dropped: number[] } {
  const kept = new Set<number>();
  const dropped: number[] = [];
  for (const row of staged) {
    if (row.ordinal < digests.length && row.configId === config && row.digest === digests[row.ordinal]) kept.add(row.ordinal);
    else dropped.push(row.ordinal);
  }
  return { kept, dropped };
}

/** A run that is no longer the source's current one: a newer attempt took over after it was presumed dead. */
class SupersededRun extends Error {
  constructor(runId: string) {
    super(`processing run ${runId} was superseded`);
    this.name = 'SupersededRun';
  }
}

/**
 * Lock order. A transaction that locks both a source's `knowledge` row and
 * its `knowledge_cost_run` row takes the `knowledge` row first, then the
 * cost run: `recordProviderCharge`, `reserveEstimate`, the store in
 * `processKnowledgeRun`, `failAndRefund`, `resumeLater` and `abandonPending`
 * select the source `FOR UPDATE` (`claimRun` updates it) before they touch
 * the cost run, and `asCurrentRun` takes the source `FOR KEY SHARE` before
 * its cost run `FOR SHARE`. The staging writes need that source lock
 * anyway: the `knowledge_stage` and `knowledge_extract` foreign keys take it
 * on insert.
 * The other way round, a slice's write held the cost run and waited for the
 * source while the next slice's supplier receipt held the source and waited
 * for the cost run, and Postgres killed one of them as a deadlock. The
 * heartbeat updates the cost run alone, in a statement of its own: it may
 * wait, but holds nothing another transaction waits for.
 */

/**
 * Writes on behalf of `runId` only while it is still the source's current
 * run: its cost run is `processing`, held with a share lock, so a resume
 * (which marks it failed) waits for the write, and every write after that
 * finds the run superseded. A run wrongly presumed dead therefore stops
 * touching what the newer attempt stages. The source row is locked first
 * (see the lock order above).
 */
async function asCurrentRun<T>(knowledgeId: string, runId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
  return db().transaction(async (tx) => {
    const [source] = await tx.select({ id: schema.knowledge.id }).from(schema.knowledge).where(eq(schema.knowledge.id, knowledgeId)).for('key share');
    if (!source) throw new SupersededRun(runId);
    const [run] = await tx
      .select({ id: schema.knowledgeCostRun.id })
      .from(schema.knowledgeCostRun)
      .where(and(eq(schema.knowledgeCostRun.runId, runId), eq(schema.knowledgeCostRun.knowledgeId, knowledgeId), eq(schema.knowledgeCostRun.status, 'processing')))
      .for('share');
    if (!run) throw new SupersededRun(runId);
    return work(tx);
  });
}

/**
 * Embeds every passage not already staged and stages it, a slice at a time:
 * the next slice is embedded while the last one is written. Every delete and
 * write goes through `asCurrentRun`. Answers how many staged passages an
 * earlier attempt left that were reused.
 */
async function stagePassages(knowledgeId: string, runId: string, chunks: readonly DraftChunk[], endpoint: ModelEndpoint): Promise<number> {
  const config = endpoint.configId ?? '';
  const digests = chunks.map(passageDigest);
  const staged = await db()
    .select({ ordinal: schema.knowledgeStage.ordinal, digest: schema.knowledgeStage.digest, configId: schema.knowledgeStage.configId })
    .from(schema.knowledgeStage)
    .where(eq(schema.knowledgeStage.knowledgeId, knowledgeId));
  const { kept, dropped } = stagePlan(digests, staged, config);
  for (let at = 0; at < dropped.length; at += 5_000) {
    await asCurrentRun(knowledgeId, runId, (tx) => tx
      .delete(schema.knowledgeStage)
      .where(and(eq(schema.knowledgeStage.knowledgeId, knowledgeId), inArray(schema.knowledgeStage.ordinal, dropped.slice(at, at + 5_000)))));
  }
  const missing = chunks.filter((chunk) => !kept.has(chunk.ordinal));
  const write = async (slice: readonly DraftChunk[], vectors: readonly number[][]): Promise<void> => {
    for (let at = 0; at < slice.length; at += 200) {
      await asCurrentRun(knowledgeId, runId, (tx) => tx
        .insert(schema.knowledgeStage)
        .values(
          slice.slice(at, at + 200).map((chunk, offset) => ({
            knowledgeId,
            ordinal: chunk.ordinal,
            digest: digests[chunk.ordinal]!,
            configId: config,
            content: chunk.content,
            locator: chunk.locator,
            embedding: vectors[at + offset]!,
          })),
        )
        .onConflictDoUpdate({
          target: [schema.knowledgeStage.knowledgeId, schema.knowledgeStage.ordinal],
          set: {
            digest: sql`excluded.digest`,
            configId: sql`excluded.config_id`,
            content: sql`excluded.content`,
            locator: sql`excluded.locator`,
            embedding: sql`excluded.embedding`,
          },
        }));
    }
  };
  let writing: Promise<void> = Promise.resolve();
  try {
    for (let at = 0; at < missing.length; at += KNOWLEDGE_STAGE_SLICE) {
      const slice = missing.slice(at, at + KNOWLEDGE_STAGE_SLICE);
      const vectors = await embedAll(slice.map((chunk) => chunk.content), endpoint);
      await writing;
      writing = write(slice, vectors);
      /*
       * Handled from the moment it exists: the write may fail while the next
       * slice is still embedding, and an unhandled rejection would end the
       * whole process. The failure itself is thrown by the next `await writing`.
       */
      writing.catch(() => undefined);
    }
    await writing;
  } catch (error) {
    await writing.catch(() => undefined);
    throw error;
  }
  return kept.size;
}

/* ------------------------------------------------------- extract snapshot */

/** What `knowledge_extract` keeps: the whole extraction, or (too large for that) only the repository commit to read again. */
export type StoredExtract = { full: Extracted } | { pin: RepositoryPin };

/** What a stored extraction keeps for a resumed run: all of it when it fits, else only a repository's commit and scope. */
export function extractToStore(extracted: Extracted, maxBytes = KNOWLEDGE_EXTRACT_MAX_BYTES): StoredExtract | null {
  if (Buffer.byteLength(JSON.stringify(extracted)) <= maxBytes) return { full: extracted };
  return extracted.pin ? { pin: extracted.pin } : null;
}

/** The current run keeps what it read, so a resumed run works from the same text without reading the source again. */
async function saveExtract(knowledgeId: string, runId: string, extracted: Extracted): Promise<void> {
  const stored = extractToStore(extracted);
  if (!stored) return;
  await asCurrentRun(knowledgeId, runId, (tx) => tx
    .insert(schema.knowledgeExtract)
    .values({ knowledgeId, extracted: stored })
    .onConflictDoUpdate({ target: schema.knowledgeExtract.knowledgeId, set: { extracted: stored, createdAt: new Date() } }));
}

async function loadExtract(knowledgeId: string): Promise<StoredExtract | null> {
  const [row] = await db().select({ extracted: schema.knowledgeExtract.extracted }).from(schema.knowledgeExtract).where(eq(schema.knowledgeExtract.knowledgeId, knowledgeId));
  return (row?.extracted as StoredExtract | undefined) ?? null;
}

/** Drops what an attempt kept for the next one: the staged passages and the stored extraction. */
async function clearStaging(tx: Tx, knowledgeId: string): Promise<void> {
  await tx.delete(schema.knowledgeStage).where(eq(schema.knowledgeStage.knowledgeId, knowledgeId));
  await tx.delete(schema.knowledgeExtract).where(eq(schema.knowledgeExtract.knowledgeId, knowledgeId));
}

/* ---------------------------------------------------------------- runs */

/**
 * Runs one pending source to ready or failed. Safe to call twice: the first
 * call claims the row (pending → processing) and the second finds nothing to
 * claim. A repository or website with no slot free is left pending.
 */
export async function processKnowledge(knowledgeId: string, options: { profile?: boolean } = {}): Promise<string | null> {
  const runId = crypto.randomUUID();
  const prices = await providerPrices();
  /* Estimates of the calls not yet answered: parallel calls reserve for each other too. */
  const inflight = new Map<symbol, string>();
  const reeId = await withProviderMeter({
    runId, prices,
    record: (charge) => recordProviderCharge(knowledgeId, charge),
    reserve: async (costUsd) => {
      const key = Symbol('estimate');
      inflight.set(key, costUsd);
      try {
        await reserveEstimate(knowledgeId, runId, [...inflight.values()]);
      } catch (error) {
        inflight.delete(key);
        throw error;
      }
      return () => { inflight.delete(key); };
    },
  }, () => processKnowledgeRun(knowledgeId, runId));
  // Profile maintenance is billed on its own run (`meteredWork`, P2), outside this source's cost scope.
  if (reeId && options.profile !== false) await afterKnowledgeReady(reeId);
  return reeId;
}

async function processKnowledgeRun(knowledgeId: string, runId: string): Promise<string | null> {
  const database = db();
  const row = await claimRun(knowledgeId, runId, new Date());
  if (!row) return null;
  const stopHeartbeat = startHeartbeat(runId);

  try {
    /* A resumed run works from what its first attempt read: the same text, the same commit, nothing fetched or transcribed twice. */
    const stored = await loadExtract(row.id);
    let extracted: Extracted;
    if (stored && 'full' in stored) {
      extracted = stored.full;
    } else {
      const onCrawl = progressThrottle((progress) => recordCrawlProgress(row.id, runId, progress).catch(() => undefined), CRAWL_PROGRESS_MS);
      extracted = stripNul(await extract(row, stored?.pin, onCrawl));
      await saveExtract(row.id, runId, extracted);
    }
    // What reading the source moved (pages fetched, the upload read back and sent on) is a receipt like any supplier's.
    await flushTransfer();
    const { content, children } = assemble(extracted.sections);
    if (!content.trim()) throw new ProcessingFailure('empty_text', 'no text extracted');
    const pages = extracted.sections.filter((section) => section.locator.page !== undefined).length;
    const chunks = extracted.chunks ?? chunkSections(extracted.sections);
    if (chunks.length === 0) throw new ProcessingFailure('empty_text', 'nothing to chunk');
    let endpoint = await endpointFor('embedding');
    const reused = await stagePassages(row.id, runId, chunks, endpoint);

    /*
     * A re-embed job may switch the embedding model between embedding and
     * storing: vectors from the model that is no longer in use are made
     * again rather than stored (step 5, `lib/services/reembed.ts`).
     */
    for (let attempt = 0; ; attempt += 1) {
      const config = endpoint.configId ?? '';
      const outcome = await database.transaction(async (tx) => {
        /* A run presumed dead was settled by `recoverStale`; its late result is dropped, not given away. */
        const [current] = await tx.select({ status: schema.knowledge.status, activity: schema.knowledge.activity, title: schema.knowledge.title, originalTitle: schema.knowledge.originalTitle }).from(schema.knowledge).where(eq(schema.knowledge.id, row.id)).for('update');
        if (!ownsProcessingRun(current, runId)) return 'dropped';
        const space = await storingSpace(tx, endpoint.configId);
        if (space === null) return 'stale_model';
        const stagedHere = and(eq(schema.knowledgeStage.knowledgeId, row.id), lt(schema.knowledgeStage.ordinal, chunks.length), eq(schema.knowledgeStage.configId, config));
        const [staged] = await tx.select({ n: count() }).from(schema.knowledgeStage).where(stagedHere);
        if ((staged?.n ?? 0) !== chunks.length) return 'incomplete';
        /* The vectors move inside the database: nothing crosses the wire twice. */
        await tx.delete(schema.chunk).where(eq(schema.chunk.knowledgeId, row.id));
        await tx.execute(sql`
          insert into ${schema.chunk} (knowledge_id, ree_id, ordinal, content, embedding, embedding_space, locator)
          select s.knowledge_id, ${row.reeId}::uuid, s.ordinal, s.content, s.embedding, ${space}::uuid, s.locator
          from ${schema.knowledgeStage} s
          where s.knowledge_id = ${row.id}::uuid and s.ordinal < ${chunks.length} and s.config_id = ${config}`);
        await clearStaging(tx, row.id);
        const holdId = await heldFor(tx, row.id, 'knowledge');
        if (!holdId) throw new Error('knowledge reservation missing');
        // A source never becomes ready with a cost nobody can price: it would be billed as zero.
        const charges = runCharges(current!.activity, runId);
        const resolved = charges.filter((charge) => charge.costUsd !== null);
        if (resolved.length !== charges.length) throw new ProviderCostUnavailable('usage_unavailable');
        const total = providerTotal(resolved);
        const settled = await settleHold(tx, holdId, total.credits, { reeId: row.reeId, note: row.title });
        if (!settled || settled.charged !== total.credits) throw new Error('knowledge settlement mismatch');
        const done = new Date();
        await tx.update(schema.knowledgeCostRun).set({ status: 'ready', chargedCredits: settled.charged }).where(eq(schema.knowledgeCostRun.id, holdId));
        const log: KnowledgeActivity[] = extracted.log.map((entry) => ({ ...entry, at: done.toISOString() }));
        log.push(activity('parsed', pages > 0 ? { chars: content.length, pages } : { chars: content.length }, done));
        log.push(activity('chunked', reused > 0 ? { chunks: chunks.length, reused } : { chunks: chunks.length }, done));
        log.push(activity('settled', { charged: settled.charged, released: settled.released, costUsd: total.costUsd, tariff: 'provider-cost-v1' }, done));
        log.push(activity('ready', undefined, done));
        const renamed = current!.title !== current!.originalTitle;
        const fetchedTitle = extracted.title?.trim().slice(0, KNOWLEDGE_TITLE_MAX);
        await tx
          .update(schema.knowledge)
          .set({
            status: 'ready',
            error: null,
            content: row.kind === 'text' ? row.content : content,
            children: children as KnowledgeChild[],
            ...(fetchedTitle && !renamed ? { title: fetchedTitle, originalTitle: fetchedTitle } : {}),
            updatedAt: done,
            activity: sql`${withoutCrawling} || ${JSON.stringify(log)}::jsonb`,
          })
          .where(eq(schema.knowledge.id, row.id));
        return 'stored';
      });
      if (outcome === 'dropped') return null;
      if (outcome === 'stored') break;
      if (attempt >= 1) {
        throw new ProcessingFailure('embedding_unavailable', outcome === 'stale_model' ? 'the embedding model switched twice while storing' : 'staged passages went missing while storing');
      }
      if (outcome === 'stale_model') {
        forgetModelCache();
        endpoint = await endpointFor('embedding');
      }
      await stagePassages(row.id, runId, chunks, endpoint);
    }
    /* The last step (2.4): suggested example questions and the knowledge profile, free of charge (a batch does it once at its end). */
    return row.reeId;
  } catch (error) {
    await drainProviderCalls();
    // Transfer before the failure was incurred all the same; a refusal to reserve it still leaves its receipt.
    await flushTransfer().catch(() => undefined);
    const code = error instanceof CostCapReached ? 'max_cost' : error instanceof InsufficientCredits ? 'insufficient_credits' : error instanceof ProviderCostUnavailable ? error.code : error instanceof ProcessingFailure ? error.code : 'unknown';
    console.warn(`knowledge ${row.id} failed code=${code} detail=${failureDetail(error)}`);
    await failAndRefund(row.id, row.reeId, row.title, code, new Date(), runId);
    return null;
  } finally {
    stopHeartbeat();
  }
}

/** The settlement lines a closed run leaves in the record: what was charged, or that all of it came back. */
function settlementLog(settled: Awaited<ReturnType<typeof settleRun>>, when: Date): KnowledgeActivity[] {
  if (!settled) return [];
  if (settled.refunded) return [activity('refunded', { credits: settled.released }, when)];
  return [activity('settled', { charged: settled.charged, released: settled.released, ...(settled.owed > 0 ? { owed: settled.owed } : {}) }, when)];
}

async function failAndRefund(id: string, reeId: string, title: string | null, code: string, when = new Date(), runId?: string): Promise<void> {
  await db().transaction(async (tx) => {
    const [current] = await tx.select().from(schema.knowledge).where(eq(schema.knowledge.id, id)).for('update');
    if (current?.status !== 'processing' || (runId && !ownsProcessingRun(current, runId))) return;
    const holdId = await heldFor(tx, id, 'knowledge');
    /*
     * A failure keeps every cost the run incurred (docs/audit/credit-import-audit.md,
     * P1): its resolved receipts are charged, the call that overran the
     * balance included, and only what was reserved and never used goes back.
     * What the balance cannot cover is owed. A run with nothing spent is
     * refunded in full.
     */
    const failedRun = runId ?? processingRun(current);
    const charges = failedRun ? runCharges(current.activity, failedRun) : [];
    const settled = holdId ? await settleRun(tx, holdId, charges, { reeId, note: title }) : null;
    if (holdId || failedRun) await tx.update(schema.knowledgeCostRun).set({ status: 'failed', error: code, chargedCredits: settled?.charged ?? 0 })
      .where(holdId ? eq(schema.knowledgeCostRun.id, holdId) : eq(schema.knowledgeCostRun.runId, failedRun!));
    const log: KnowledgeActivity[] = [activity('failed', { reason: code }, when), ...settlementLog(settled, when)];
    await tx
      .update(schema.knowledge)
      .set({ status: 'failed', error: code, updatedAt: when, activity: appendActivity(log) })
      .where(and(eq(schema.knowledge.id, id), eq(schema.knowledge.status, 'processing')));
    /* What a failed source staged is not kept for a retry nobody may make. */
    await clearStaging(tx, id);
  });
}

/** How often this reservation's runs were killed and resumed: `interrupted` lines since the source was added or last reprocessed. */
export function interruptions(log: readonly Pick<KnowledgeActivity, 'code'>[]): number {
  let since = 0;
  log.forEach((entry, at) => {
    if (entry.code === 'added' || entry.code === 'refresh') since = at + 1;
  });
  return log.slice(since).filter((entry) => entry.code === 'interrupted').length;
}

/**
 * A killed run, resumed: what it spent is settled as a failure would be
 * (its staged passages stay, already paid for), and the source waits in
 * `pending` again on a fresh reservation. When the balance cannot fund
 * that reservation the source fails as `insufficient_credits` instead.
 */
async function resumeLater(id: string, reeId: string, runId: string, now: Date): Promise<'resumed' | 'failed' | 'skipped'> {
  return db().transaction(async (tx) => {
    const [current] = await tx.select().from(schema.knowledge).where(eq(schema.knowledge.id, id)).for('update');
    if (!current || !ownsProcessingRun(current, runId)) return 'skipped';
    const [ree] = await tx.select({ ownerId: schema.ree.ownerId }).from(schema.ree).where(eq(schema.ree.id, reeId));
    const holdId = await heldFor(tx, id, 'knowledge');
    const settled = holdId ? await settleRun(tx, holdId, runCharges(current.activity, runId), { reeId, note: current.title }) : null;
    await tx.update(schema.knowledgeCostRun).set({ status: 'failed', error: 'interrupted', chargedCredits: settled?.charged ?? 0 })
      .where(holdId ? eq(schema.knowledgeCostRun.id, holdId) : eq(schema.knowledgeCostRun.runId, runId));
    const log = settlementLog(settled, now);
    const hold = reprocessHold(current);
    let next: string;
    try {
      next = await placeHold(tx, { userId: ree!.ownerId, kind: 'knowledge', amount: hold, refId: id, reeId, note: current.title }, now);
    } catch (error) {
      if (!(error instanceof InsufficientCredits)) throw error;
      await tx.update(schema.knowledge)
        .set({ status: 'failed', error: 'insufficient_credits', updatedAt: now, activity: appendActivity([activity('failed', { reason: 'insufficient_credits' }, now), ...log]) })
        .where(eq(schema.knowledge.id, id));
      await clearStaging(tx, id);
      return 'failed';
    }
    await snapshotCostRun(tx, next, id, now);
    log.push(activity('interrupted', { attempt: interruptions(current.activity) + 1, credits: hold }, now));
    await tx.update(schema.knowledge).set({ status: 'pending', error: null, updatedAt: now, activity: appendActivity(log) }).where(eq(schema.knowledge.id, id));
    return 'resumed';
  });
}

/**
 * Several sources, two at a time (a batch reprocess), inside one function
 * run; each Ree's profile is rebuilt once at the end. Like the queue, it
 * claims nothing once the claim window has passed (`claimOpen`): what is
 * left stays `pending` for the queue cron.
 */
export async function processMany(ids: readonly string[], startedAt = Date.now()): Promise<void> {
  const queue = [...ids];
  const ready = new Set<string>();
  const worker = async (): Promise<void> => {
    for (let id = queue.shift(); id && claimOpen(startedAt); id = queue.shift()) {
      const reeId = await processKnowledge(id, { profile: false });
      if (reeId) ready.add(reeId);
    }
  };
  await Promise.all([worker(), worker()]);
  for (const reeId of ready) await afterKnowledgeReady(reeId);
}

/* -------------------------------------------------------------------- read */

export const KNOWLEDGE_STATUSES = ['all', 'ready', 'processing', 'failed', 'paused'] as const;
export const KNOWLEDGE_KINDS = ['all', 'document', 'audio', 'github', 'page', 'site', 'text'] as const;
/** The prototype's `sort` values first; step 1's names stay readable. */
export const KNOWLEDGE_SORTS = ['new', 'old', 'title'] as const;
export const KNOWLEDGE_SORT_ALIASES: Record<string, (typeof KNOWLEDGE_SORTS)[number]> = { recent: 'new', oldest: 'old', name: 'title' };
export type KnowledgeTab = (typeof KNOWLEDGE_STATUSES)[number];
export type KnowledgeSort = (typeof KNOWLEDGE_SORTS)[number];

export interface KnowledgeQuery {
  q: string;
  status: KnowledgeTab;
  kind: string;
  sort: string;
  size: number;
  page: number;
  /** `all`, `unfiled`, or a folder id. */
  folder?: string;
  /** The trash instead of the library. */
  trash?: boolean;
}

export interface KnowledgeListItem {
  id: string;
  title: string;
  kind: KnowledgeKind;
  status: string;
  error: string | null;
  enabled: boolean;
  folderId: string | null;
  source: string | null;
  fileName: string | null;
  fileSize: number | null;
  chars: number;
  chunks: number;
  children: number;
  /** Seconds, for audio. */
  duration: number | null;
  /** A document's page count, as its last parse logged it (`parsed` in `activity`); null when it has none. */
  pages: number | null;
  /** A website being read: pages fetched of those found, from its `crawling` line; null otherwise. */
  progress: CrawlProgress | null;
  deletedAt: Date | null;
  updatedAt: Date;
}

function scopeConditions(reeId: string, query: Pick<KnowledgeQuery, 'q' | 'kind' | 'folder' | 'trash'>): SQL[] {
  const conditions: SQL[] = [eq(schema.knowledge.reeId, reeId)];
  conditions.push(query.trash ? isNotNull(schema.knowledge.deletedAt) : isNull(schema.knowledge.deletedAt));
  if (query.kind && query.kind !== 'all') conditions.push(eq(schema.knowledge.kind, query.kind as KnowledgeKind));
  if (query.folder === 'unfiled') conditions.push(isNull(schema.knowledge.folderId));
  else if (query.folder && query.folder !== 'all') conditions.push(eq(schema.knowledge.folderId, query.folder));
  if (query.q) {
    const pattern = likePattern(query.q);
    conditions.push(
      or(
        ilike(schema.knowledge.title, pattern),
        ilike(schema.knowledge.source, pattern),
        ilike(schema.knowledge.fileName, pattern),
        ilike(schema.knowledge.content, pattern),
        sql`${schema.knowledge.children}::text ilike ${pattern}`,
      )!,
    );
  }
  return conditions;
}

function statusCondition(status: KnowledgeTab): SQL | null {
  if (status === 'ready') return eq(schema.knowledge.status, 'ready');
  if (status === 'processing') return inArray(schema.knowledge.status, ['pending', 'processing']);
  if (status === 'failed') return eq(schema.knowledge.status, 'failed');
  if (status === 'paused') return eq(schema.knowledge.enabled, false);
  return null;
}

function orderFor(sort: string): SQL[] {
  if (sort === 'old') return [asc(schema.knowledge.createdAt), asc(schema.knowledge.id)];
  if (sort === 'title') return [asc(sql`lower(${schema.knowledge.title})`), desc(schema.knowledge.updatedAt), asc(schema.knowledge.id)];
  return [desc(schema.knowledge.updatedAt), asc(schema.knowledge.id)];
}

/** A folder filter that names no folder of this Ree falls back to all (prototype `view`). */
async function validFolder(reeId: string, folder: string | undefined): Promise<string> {
  if (!folder || folder === 'all' || folder === 'unfiled') return folder ?? 'all';
  if (!/^[0-9a-f-]{36}$/i.test(folder)) return 'all';
  const [row] = await db()
    .select({ id: schema.knowledgeFolder.id })
    .from(schema.knowledgeFolder)
    .where(and(eq(schema.knowledgeFolder.id, folder), eq(schema.knowledgeFolder.reeId, reeId)))
    .limit(1);
  return row ? folder : 'all';
}

export interface KnowledgeListResult extends ListResult<KnowledgeListItem> {
  counts: Record<KnowledgeTab | 'trash', number>;
  folder: string;
  folders: { id: string; name: string; count: number }[];
  folderCounts: { all: number; unfiled: number };
}

/** The folders with their counts: everything in the library (or the trash), no other filter. */
export async function knowledgeFolders(reeId: string, trash = false): Promise<Pick<KnowledgeListResult, 'folders' | 'folderCounts'>> {
  const database = db();
  const view = trash ? isNotNull(schema.knowledge.deletedAt) : isNull(schema.knowledge.deletedAt);
  const perFolder = await database
    .select({ folderId: schema.knowledge.folderId, n: sql<number>`count(*)::int` })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.reeId, reeId), view))
    .groupBy(schema.knowledge.folderId);
  const folderRows = await database
    .select({ id: schema.knowledgeFolder.id, name: schema.knowledgeFolder.name })
    .from(schema.knowledgeFolder)
    .where(eq(schema.knowledgeFolder.reeId, reeId))
    .orderBy(asc(schema.knowledgeFolder.createdAt));
  const countOf = new Map(perFolder.map((row) => [row.folderId, row.n]));
  return {
    folders: folderRows.map((row) => ({ ...row, count: countOf.get(row.id) ?? 0 })),
    folderCounts: { all: perFolder.reduce((sum, row) => sum + row.n, 0), unfiled: countOf.get(null) ?? 0 },
  };
}

/**
 * The library page: one page of rows plus the tab counts (in the current
 * folder; a search or a type filter leaves them as they are, so the tabs keep
 * their totals) and the folder counts (of the library or the trash, whichever
 * is shown).
 */
export async function listKnowledge(reeId: string, query: KnowledgeQuery): Promise<KnowledgeListResult> {
  const database = db();
  const folder = await validFolder(reeId, query.folder);
  const base = scopeConditions(reeId, { folder, q: '', kind: 'all', trash: false });
  const [counts] = await database
    .select({
      all: sql<number>`count(*)::int`,
      ready: sql<number>`count(*) filter (where ${schema.knowledge.status} = 'ready')::int`,
      processing: sql<number>`count(*) filter (where ${schema.knowledge.status} in ('pending', 'processing'))::int`,
      failed: sql<number>`count(*) filter (where ${schema.knowledge.status} = 'failed')::int`,
      paused: sql<number>`count(*) filter (where not ${schema.knowledge.enabled})::int`,
    })
    .from(schema.knowledge)
    .where(and(...base));
  const [trashCount] = await database
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.knowledge)
    .where(and(...scopeConditions(reeId, { folder, q: '', kind: 'all', trash: true })));
  const tabCounts = { ...(counts ?? { all: 0, ready: 0, processing: 0, failed: 0, paused: 0 }), trash: trashCount?.n ?? 0 };

  const conditions = scopeConditions(reeId, { ...query, folder });
  const status = query.trash ? null : statusCondition(query.status);
  if (status) conditions.push(status);
  const narrowed = Boolean(query.q) || Boolean(query.kind && query.kind !== 'all');
  const [matching] = narrowed ? await database.select({ n: sql<number>`count(*)::int` }).from(schema.knowledge).where(and(...conditions)) : [];
  const total = matching ? matching.n : query.trash ? tabCounts.trash : tabCounts[query.status];
  const size = (LIST_PAGE_SIZES as readonly number[]).includes(query.size) ? query.size : LIST_PAGE_SIZES[0];
  const page = clampPage(query.page, total, size);
  const items = await database
    .select({
      id: schema.knowledge.id,
      title: schema.knowledge.title,
      kind: schema.knowledge.kind,
      status: schema.knowledge.status,
      error: schema.knowledge.error,
      enabled: schema.knowledge.enabled,
      folderId: schema.knowledge.folderId,
      source: sql<string | null>`case when ${schema.knowledge.kind} in ('github', 'page', 'site') then ${schema.knowledge.source} end`,
      fileName: schema.knowledge.fileName,
      fileSize: schema.knowledge.fileSize,
      chars: sql<number>`coalesce(length(${schema.knowledge.content}), 0)::int`,
      chunks: sql<number>`(select count(*)::int from ${schema.chunk} c where c.knowledge_id = "knowledge"."id")`,
      children: sql<number>`jsonb_array_length(${schema.knowledge.children})::int`,
      duration: sql<number | null>`case when ${schema.knowledge.kind} = 'audio' then (${schema.knowledge.children} -> -1 ->> 'end')::float end`,
      pages: sql<number | null>`case when ${schema.knowledge.kind} = 'document' then (select (e -> 'detail' ->> 'pages')::int from jsonb_array_elements(${schema.knowledge.activity}) with ordinality as a(e, i) where e ->> 'code' = 'parsed' and e -> 'detail' ? 'pages' order by i desc limit 1) end`,
      progress: sql<CrawlProgress | null>`case when ${schema.knowledge.kind} = 'site' and ${schema.knowledge.status} = 'processing' then (select jsonb_build_object('done', least((e -> 'detail' ->> 'done')::int, (e -> 'detail' ->> 'found')::int), 'found', (e -> 'detail' ->> 'found')::int) from jsonb_array_elements(${schema.knowledge.activity}) with ordinality as a(e, i) where e ->> 'code' = 'crawling' order by i desc limit 1) end`,
      deletedAt: schema.knowledge.deletedAt,
      updatedAt: schema.knowledge.updatedAt,
    })
    .from(schema.knowledge)
    .where(and(...conditions))
    .orderBy(...orderFor(query.sort))
    .limit(size)
    .offset((page - 1) * size);

  return { items, total, page, size, counts: tabCounts, folder, ...(await knowledgeFolders(reeId, query.trash)) };
}

async function matchingConditions(reeId: string, query: Omit<KnowledgeQuery, 'size' | 'page'>): Promise<SQL[]> {
  const folder = await validFolder(reeId, query.folder);
  const conditions = scopeConditions(reeId, { ...query, folder });
  const status = query.trash ? null : statusCondition(query.status);
  if (status) conditions.push(status);
  return conditions;
}

/** Every id the filters match, in list order, for the preview's previous / next (at most one batch's worth). */
export async function matchingIds(reeId: string, query: Omit<KnowledgeQuery, 'size' | 'page'>): Promise<string[]> {
  const rows = await db()
    .select({ id: schema.knowledge.id })
    .from(schema.knowledge)
    .where(and(...(await matchingConditions(reeId, query))))
    .orderBy(...orderFor(query.sort))
    .limit(KNOWLEDGE_BATCH_MAX);
  return rows.map((row) => row.id);
}

/** What a batch dialog needs to list and price a source. */
export type KnowledgeActionItem = Pick<KnowledgeListItem, 'id' | 'title' | 'kind' | 'status' | 'enabled' | 'folderId' | 'fileSize' | 'chars' | 'deletedAt'>;

/**
 * "选择全部 N 个筛选结果": the first batch's worth of matching sources, in
 * list order, with what the dialogs show -- one query, so the selection is
 * ready to act on without paging through the list.
 */
export async function matchingItems(reeId: string, query: Omit<KnowledgeQuery, 'size' | 'page'>): Promise<KnowledgeActionItem[]> {
  return db()
    .select({
      id: schema.knowledge.id,
      title: schema.knowledge.title,
      kind: schema.knowledge.kind,
      status: schema.knowledge.status,
      enabled: schema.knowledge.enabled,
      folderId: schema.knowledge.folderId,
      fileSize: schema.knowledge.fileSize,
      chars: sql<number>`coalesce(length(${schema.knowledge.content}), 0)::int`,
      deletedAt: schema.knowledge.deletedAt,
    })
    .from(schema.knowledge)
    .where(and(...(await matchingConditions(reeId, query))))
    .orderBy(...orderFor(query.sort))
    .limit(KNOWLEDGE_BATCH_MAX);
}

export interface KnowledgeDetail {
  id: string;
  title: string;
  originalTitle: string;
  kind: KnowledgeKind;
  status: string;
  error: string | null;
  enabled: boolean;
  folderId: string | null;
  folderName: string | null;
  source: string | null;
  fileName: string | null;
  fileSize: number | null;
  chars: number;
  /** The extracted text; for websites and repositories it comes per page / file instead. */
  content: string | null;
  children: KnowledgeChild[];
  activity: KnowledgeActivity[];
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  chunks: { id: string; ordinal: number; content: string; locator: Locator }[];
  chunkTotal: number;
}

/** One source for the preview (trash included, so a trashed source can still be read). */
export async function knowledgeDetail(reeId: string, knowledgeId: string): Promise<KnowledgeDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(knowledgeId)) return null;
  const database = db();
  const [row] = await database
    .select({ knowledge: schema.knowledge, folderName: schema.knowledgeFolder.name })
    .from(schema.knowledge)
    .leftJoin(schema.knowledgeFolder, eq(schema.knowledgeFolder.id, schema.knowledge.folderId))
    .where(and(eq(schema.knowledge.id, knowledgeId), eq(schema.knowledge.reeId, reeId)))
    .limit(1);
  if (!row) return null;
  const k = row.knowledge;
  const chunks = await database
    .select({ id: schema.chunk.id, ordinal: schema.chunk.ordinal, content: schema.chunk.content, locator: schema.chunk.locator })
    .from(schema.chunk)
    .where(eq(schema.chunk.knowledgeId, knowledgeId))
    .orderBy(asc(schema.chunk.ordinal))
    .limit(PREVIEW_CHUNKS_MAX);
  const [count] = await database.select({ n: sql<number>`count(*)::int` }).from(schema.chunk).where(eq(schema.chunk.knowledgeId, knowledgeId));
  const perChild = k.kind === 'site' || k.kind === 'github';
  return {
    id: k.id,
    title: k.title,
    originalTitle: k.originalTitle,
    kind: k.kind,
    status: k.status,
    error: k.error,
    enabled: k.enabled,
    folderId: k.folderId,
    folderName: row.folderName,
    /* Blob paths are ours, not the owner's; only URLs are shown. */
    source: k.kind === 'github' || k.kind === 'page' || k.kind === 'site' ? k.source : null,
    fileName: k.fileName,
    fileSize: k.fileSize,
    chars: k.content?.length ?? 0,
    content: perChild ? null : k.content,
    children: k.children,
    activity: k.activity,
    deletedAt: k.deletedAt,
    createdAt: k.createdAt,
    updatedAt: k.updatedAt,
    chunks,
    chunkTotal: count?.n ?? 0,
  };
}

/**
 * One page of a website or one file of a repository: its slice of the stored
 * text. Sliced here, not in SQL: offsets are JavaScript string offsets, and
 * Postgres counts characters differently once a page has an emoji in it.
 */
export async function knowledgeChild(reeId: string, knowledgeId: string, index: number): Promise<{ child: KnowledgeChild; content: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(knowledgeId) || !Number.isInteger(index) || index < 0) return null;
  const [row] = await db()
    .select({ child: sql<KnowledgeChild | null>`${schema.knowledge.children} -> ${index}::int`, content: schema.knowledge.content })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.id, knowledgeId), eq(schema.knowledge.reeId, reeId)))
    .limit(1);
  const child = row?.child;
  if (!child) return null;
  return { child, content: (row.content ?? '').slice(child.offset, child.offset + child.length) };
}

/** Just enough for a page title: the name and kind, trash included. */
export async function knowledgeHeader(reeId: string, knowledgeId: string): Promise<{ title: string; kind: KnowledgeKind } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(knowledgeId)) return null;
  const [row] = await db()
    .select({ title: schema.knowledge.title, kind: schema.knowledge.kind })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.id, knowledgeId), eq(schema.knowledge.reeId, reeId)))
    .limit(1);
  return row ?? null;
}

/** The whole extracted text and a file name for it ("下载解析文本"). */
export async function knowledgeText(reeId: string, knowledgeId: string): Promise<{ title: string; content: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(knowledgeId)) return null;
  const [row] = await db()
    .select({ title: schema.knowledge.title, content: schema.knowledge.content })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.id, knowledgeId), eq(schema.knowledge.reeId, reeId)))
    .limit(1);
  return row ? { title: row.title, content: row.content ?? '' } : null;
}

/** The stored upload of a document or audio source, for playback and download. */
export async function knowledgeFile(reeId: string, knowledgeId: string): Promise<{ pathname: string; fileName: string; kind: KnowledgeKind } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(knowledgeId)) return null;
  const [row] = await db()
    .select({ kind: schema.knowledge.kind, source: schema.knowledge.source, fileName: schema.knowledge.fileName })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.id, knowledgeId), eq(schema.knowledge.reeId, reeId)))
    .limit(1);
  if (!row || (row.kind !== 'document' && row.kind !== 'audio') || !row.source || !row.fileName) return null;
  return { pathname: row.source, fileName: row.fileName, kind: row.kind };
}

/**
 * How long a run from before heartbeats (0045) may stay in `processing`
 * before it is presumed dead; newer runs are judged by their heartbeat (`deadRun`).
 */
const STALE_PROCESSING_MS = 15 * 60 * 1000;
/** A `pending` row older than this missed its after-response run (or is waiting for a slot). */
const STALE_PENDING_MS = 60 * 1000;

/**
 * Housekeeping on read: a run that died mid-way is resumed -- what it spent
 * settled, the source queued again on a fresh reservation -- or, past
 * `KNOWLEDGE_MAX_RESUMES` (or with `resume: false`, or for a run from before
 * heartbeats), failed and refunded. Answers the rows the caller should
 * start: the resumed ones and those whose run never started.
 */
export async function recoverStale(reeId: string, now = new Date(), options: { resume?: boolean } = {}): Promise<string[]> {
  const database = db();
  const dead = await database
    .select({ id: schema.knowledge.id, title: schema.knowledge.title, activity: schema.knowledge.activity, beat: lastBeat })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.reeId, reeId), eq(schema.knowledge.status, 'processing'), deadRun(now)));
  /* A deleted Ree's sources are never resumed: nobody can reach them, and the purge removes them. */
  const [ree] = dead.length > 0 ? await database.select({ deletedAt: schema.ree.deletedAt }).from(schema.ree).where(eq(schema.ree.id, reeId)) : [];
  const resume = options.resume !== false && !ree?.deletedAt;
  const resumed: string[] = [];
  for (const { id, title, activity: log, beat } of dead) {
    const runId = processingRun({ activity: log });
    const beating = beat !== null;
    if (beating && resume && runId && interruptions(log) < KNOWLEDGE_MAX_RESUMES) {
      if ((await resumeLater(id, reeId, runId, now)) === 'resumed') resumed.push(id);
      continue;
    }
    await failAndRefund(id, reeId, title, beating ? 'interrupted' : 'unknown', now, runId);
  }
  const waiting = await database
    .select({ id: schema.knowledge.id })
    .from(schema.knowledge)
    .where(
      and(
        eq(schema.knowledge.reeId, reeId),
        eq(schema.knowledge.status, 'pending'),
        sql`${schema.knowledge.updatedAt} < ${new Date(now.getTime() - STALE_PENDING_MS)}`,
      ),
    )
    .orderBy(asc(schema.knowledge.createdAt))
    .limit(5);
  return [...resumed, ...waiting.map((row) => row.id).filter((id) => !resumed.includes(id))];
}

/**
 * A deleted Ree's sources that are waiting to be processed will never be
 * (nobody can reach the Ree to start them): each is failed as `ree_deleted`
 * and its reservation goes back in full -- nothing was spent before a run
 * starts. A run that claims the row meanwhile wins (the row is no longer
 * `pending`). Called by the trash purge before it removes the Ree's knowledge.
 */
export async function abandonPending(reeId: string, now = new Date()): Promise<number> {
  const waiting = await db()
    .select({ id: schema.knowledge.id, title: schema.knowledge.title })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.reeId, reeId), eq(schema.knowledge.status, 'pending'), sql`${schema.knowledge.updatedAt} < ${new Date(now.getTime() - STALE_PENDING_MS)}`));
  let abandoned = 0;
  for (const { id, title } of waiting) {
    await db().transaction(async (tx) => {
      const [current] = await tx.select({ status: schema.knowledge.status }).from(schema.knowledge).where(eq(schema.knowledge.id, id)).for('update');
      if (current?.status !== 'pending') return;
      const holdId = await heldFor(tx, id, 'knowledge');
      const settled = holdId ? await settleRun(tx, holdId, [], { reeId, note: title }) : null;
      if (holdId) await tx.update(schema.knowledgeCostRun).set({ status: 'failed', error: 'ree_deleted', chargedCredits: 0 }).where(eq(schema.knowledgeCostRun.id, holdId));
      const log: KnowledgeActivity[] = [activity('failed', { reason: 'ree_deleted' }, now)];
      if (settled?.refunded) log.push(activity('refunded', { credits: settled.released }, now));
      await tx.update(schema.knowledge).set({ status: 'failed', error: 'ree_deleted', updatedAt: now, activity: appendActivity(log) }).where(eq(schema.knowledge.id, id));
      abandoned += 1;
    });
  }
  return abandoned;
}

/**
 * The cron's share of `recoverStale`: dead runs in every Ree, not only the
 * ones whose owner opens the list, so a reservation never stays frozen
 * because nobody looked. Answers how many Rees it swept (at most `limit`).
 */
export async function recoverStaleEverywhere(now = new Date(), limit = 50): Promise<number> {
  const rees = await db()
    .selectDistinct({ reeId: schema.knowledge.reeId })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.status, 'processing'), deadRun(now)))
    .limit(limit);
  for (const { reeId } of rees) await recoverStale(reeId, now);
  return rees.length;
}

export interface WaitingSource {
  id: string;
  kind: string;
  ownerId: string;
  createdAt: Date;
  updatedAt: Date;
  /** 1 for the owner's oldest waiting source in its pool, 2 for the next... */
  place: number;
}

/**
 * Which waiting sources to offer a run, fairly: in each pool an owner is
 * offered only as many as they have free slots, owners take turns (every
 * owner's first before anyone's second), and no pool is offered more than
 * the platform has free. A quick kind is offered once its own
 * after-response run has had a minute to take it.
 */
export function fairQueue(
  waiting: readonly WaitingSource[],
  live: { ownerId: string; kind: string; n: number }[],
  limit: number,
  now: Date,
): string[] {
  const mine = new Map<string, number>();
  const all = new Map<SlotPool, number>();
  for (const run of live) {
    const pool = slotPool(run.kind);
    if (!pool) continue;
    mine.set(`${run.ownerId}|${pool}`, (mine.get(`${run.ownerId}|${pool}`) ?? 0) + run.n);
    all.set(pool, (all.get(pool) ?? 0) + run.n);
  }
  const stale = now.getTime() - STALE_PENDING_MS;
  const offered: string[] = [];
  const ordered = [...waiting].sort((a, b) => a.place - b.place || a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1));
  for (const source of ordered) {
    if (offered.length >= limit) break;
    const pool = slotPool(source.kind);
    if (!pool) {
      if (source.updatedAt.getTime() < stale) offered.push(source.id);
      continue;
    }
    const limits = KNOWLEDGE_SLOT_POOLS[pool];
    if (source.place > limits.owner - (mine.get(`${source.ownerId}|${pool}`) ?? 0)) continue;
    const used = all.get(pool) ?? 0;
    if (used >= limits.global) continue;
    all.set(pool, used + 1);
    offered.push(source.id);
  }
  return offered;
}

/**
 * The queue: sources waiting to be processed, in Rees that still exist,
 * chosen by `fairQueue`. Starting one is only an offer: `claimRun` decides
 * whether a slot is free.
 */
export async function queuedKnowledge(limit = KNOWLEDGE_QUEUE_BATCH, now = new Date()): Promise<string[]> {
  const database = db();
  const slotted = Object.values(KNOWLEDGE_SLOT_POOLS).flatMap((pool) => [...pool.kinds]);
  const live = await database
    .select({ ownerId: schema.ree.ownerId, kind: schema.knowledge.kind, n: sql<number>`count(*)::int` })
    .from(schema.knowledge)
    .innerJoin(schema.ree, eq(schema.ree.id, schema.knowledge.reeId))
    .where(and(eq(schema.knowledge.status, 'processing'), inArray(schema.knowledge.kind, slotted), not(deadRun(now))))
    .groupBy(schema.ree.ownerId, schema.knowledge.kind);
  /* Each owner's first few per pool are enough: an owner is never offered more than the pool's per-owner limit. */
  const pool = sql`case ${sql.join(
    Object.values(KNOWLEDGE_SLOT_POOLS).map((entry, at) => sql`when k.kind in (${sql.join(entry.kinds.map((kind) => sql`${kind}`), sql`, `)}) then ${at}`),
    sql` `,
  )} else -1 end`;
  const result = await database.execute(sql`
    select id, kind, owner_id, created_at, updated_at, place from (
      select k.id, k.kind, r.owner_id, k.created_at, k.updated_at,
        row_number() over (partition by r.owner_id, ${pool} order by k.created_at, k.id) as place
      from ${schema.knowledge} k join ${schema.ree} r on r.id = k.ree_id
      where k.status = 'pending' and k.deleted_at is null and r.deleted_at is null
    ) w
    where place <= ${limit}
    order by place, created_at, id
    limit ${limit * 50}`);
  const waiting = (result.rows as { id: string; kind: string; owner_id: string; created_at: string | Date; updated_at: string | Date; place: string | number }[])
    .map((row) => ({ id: row.id, kind: row.kind, ownerId: row.owner_id, createdAt: new Date(row.created_at), updatedAt: new Date(row.updated_at), place: Number(row.place) }));
  return fairQueue(waiting, live, limit, now);
}

/**
 * Offers each queued source a run, `KNOWLEDGE_QUEUE_PARALLEL` at a time in
 * this function (an audio file is read whole into memory); one without a
 * slot answers at once and is left for the next round. No run is claimed
 * once `KNOWLEDGE_CLAIM_WINDOW_MS` has passed since the function started
 * (`startedAt`): it could be killed before it finishes. The rest waits for
 * the next minute's cron.
 */
export async function processQueued(ids: readonly string[], options: { startedAt?: number; parallel?: number } = {}): Promise<void> {
  const startedAt = options.startedAt ?? Date.now();
  const queue = [...ids];
  const worker = async (): Promise<void> => {
    for (let id = queue.shift(); id && claimOpen(startedAt); id = queue.shift()) {
      await processKnowledge(id).catch((error: unknown) => { console.warn(`knowledge ${id} run ended: ${failureDetail(error)}`); });
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.parallel ?? KNOWLEDGE_QUEUE_PARALLEL, queue.length) }, worker));
}

/** Whether a function that started at `startedAt` may still claim a new run. */
export function claimOpen(startedAt: number, now = Date.now()): boolean {
  return now - startedAt < KNOWLEDGE_CLAIM_WINDOW_MS;
}

/** What answers can draw on: ready, enabled and not in the trash; and what is still being prepared. */
export async function readiness(reeId: string): Promise<{ ready: number; processing: number }> {
  const [row] = await db()
    .select({
      ready: sql<number>`count(*) filter (where ${schema.knowledge.status} = 'ready' and ${schema.knowledge.enabled})::int`,
      processing: sql<number>`count(*) filter (where ${schema.knowledge.status} in ('pending', 'processing'))::int`,
    })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.reeId, reeId), isNull(schema.knowledge.deletedAt)));
  return row ?? { ready: 0, processing: 0 };
}
