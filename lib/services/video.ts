/**
 * Videos are retired: nothing here starts one, and no code places a `video`
 * hold. What this release settles of the work the release before accepted
 * (docs/design/agent-first.md 1.2), until none is open:
 *
 * - an unfinished export: its owner cancels it (`cancelExport`), or the cron
 *   gives its hold back (`abandonExports`);
 * - a script whose request was cut off: the cron gives its hold back.
 *
 * A script still being written finishes in the old deployment, in its own
 * `generateScript`. Nothing in this release calls `finishScript`; it is kept
 * until the second step, as 1.2 says.
 *
 * Saved videos and narrations are not served. Cancelling and the cron remove
 * an abandoned export's upload, as before, and never a finished export; the
 * old deployment can still delete a narration it replaces until it stops
 * taking requests.
 */
import { and, asc, eq, isNull, lt, sql } from 'drizzle-orm';
import { VIDEO_EXPORT_ABANDON_MINUTES } from '@/lib/constants';
import type { VideoTemplate } from '@/lib/domain/legacy-video';
import { narrationPath } from '@/lib/domain/product-demo';
import { isUuid } from '@/lib/domain/list';
import type { VoiceEndpoint } from '@/lib/infra/ai/speech';
import { DemoScriptError, writeNarratedVideo } from '@/lib/services/product-demo';
import { blobSize, deleteBlob } from '@/lib/infra/blob';
import { db, schema, type Executor, type Tx } from '@/lib/infra/db';
import { answerable } from '@/lib/services/retrieval';
import { releaseHold, settleHold } from '@/lib/services/credits';

type VideoRow = typeof schema.reeVideo.$inferSelect;
type ExportRow = typeof schema.videoExport.$inferSelect;

export class VideoError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = 'VideoError';
  }
}

/** The home page still asks for its cards' videos; there are none to show. Goes when it stops asking. */
export async function introsFor(_reeIds: readonly string[]): Promise<Map<string, null>> {
  return new Map();
}

async function videoOf(executor: Executor, reeId: string, lock = false): Promise<VideoRow | null> {
  const query = executor.select().from(schema.reeVideo).where(eq(schema.reeVideo.reeId, reeId));
  const [row] = await (lock ? query.for('update') : query);
  return row ?? null;
}

/** The owner's live Ree, locked when asked; deleted Rees and ids that are not uuids are gone. */
async function ownerRee(executor: Executor, ownerId: string, reeId: string, lock = false) {
  if (!isUuid(reeId)) throw new VideoError('not_found', 404);
  const query = executor
    .select()
    .from(schema.ree)
    .where(and(eq(schema.ree.id, reeId), eq(schema.ree.ownerId, ownerId), isNull(schema.ree.deletedAt)));
  const [row] = await (lock ? query.for('update') : query);
  if (!row) throw new VideoError('not_found', 404);
  return row;
}

/* -------------------------------------------------------------- script */

interface Material {
  name: string;
  description: string;
  category: string;
  tags: string[];
  titles: string[];
  passages: string[];
}

/** What the script is written from: the Ree's own words, its knowledge titles and the opening passages of its sources. */
async function material(ree: typeof schema.ree.$inferSelect): Promise<Material> {
  const database = db();
  const [sources, passages] = await Promise.all([
    database
      .select({ title: schema.knowledge.title })
      .from(schema.knowledge)
      .where(and(eq(schema.knowledge.reeId, ree.id), ...answerable()))
      .orderBy(asc(schema.knowledge.createdAt))
      .limit(8),
    database
      .select({ content: schema.chunk.content })
      .from(schema.chunk)
      .innerJoin(schema.knowledge, eq(schema.knowledge.id, schema.chunk.knowledgeId))
      .where(and(eq(schema.chunk.reeId, ree.id), ...answerable()))
      .orderBy(asc(schema.chunk.ordinal), asc(schema.chunk.knowledgeId))
      .limit(8),
  ]);
  return {
    name: ree.name,
    description: ree.description,
    category: ree.category,
    tags: ree.tags,
    titles: sources.map((source) => source.title),
    passages: passages.map((passage) => passage.content.slice(0, 600)),
  };
}

/** What `finishScript` takes: what a script's request had read, and the hold it placed. */
export interface StartedScript {
  ree: typeof schema.ree.$inferSelect;
  holdId: string;
  /** The video as it was when the script started. */
  current: Pick<VideoRow, 'revision' | 'music' | 'scenes'>;
  template: VideoTemplate;
  voice: VoiceEndpoint;
  speechRate: number;
  scriptCredits: number;
}

/**
 * Nothing in this release calls this: it is kept until the second step, and
 * a script already running finishes in the old deployment's own
 * `generateScript` instead. From a placed hold, it writes and voices the
 * script, stores it as a new revision (accent and music are kept) and settles
 * the actual cost; any failure releases the hold. Unlike `generateScript`, it
 * leaves the narration it replaces.
 */
export async function finishScript({ ree, holdId, current, template, voice, speechRate, scriptCredits }: StartedScript) {
  const database = db();
  const { id: reeId, ownerId } = ree;
  let audioId: string | undefined;
  try {
    const written = await writeNarratedVideo(template, await material(ree), reeId, ownerId, voice, speechRate, current.scenes);
    audioId = written.scenes.demo?.audioId;
    return await database.transaction(async (tx) => {
      await ownerRee(tx, ownerId, reeId, true);
      if (((await videoOf(tx, reeId, true))?.revision ?? 0) !== current.revision) throw new VideoError('stale', 409);
      const now = new Date();
      const music = current.scenes?.demo ? current.music : true;
      const values = { template, aspect: '16:9' as const, music, generated: true, scenes: written.scenes, generatedAt: now, updatedAt: now };
      const [row] = await tx
        .insert(schema.reeVideo)
        .values({ ...values, reeId, revision: 1 })
        .onConflictDoUpdate({ target: schema.reeVideo.reeId, set: { ...values, revision: sql`${schema.reeVideo.revision} + 1` } })
        .returning();
      const settlement = await settleHold(tx, holdId, scriptCredits + written.voiceCredits, { reeId, note: ree.name, ledger: 'video_script' });
      if (!settlement) throw new VideoError('script_failed', 409);
      return { ...row!, generationCost: settlement.charged };
    });
  } catch (error) {
    console.warn(`video script ree=${reeId} failed: ${error instanceof Error ? error.message : 'unknown'}`);
    if (audioId && error instanceof VideoError) await deleteBlob(narrationPath(reeId, audioId)).catch(() => undefined);
    await database.transaction((tx) => releaseHold(tx, holdId, { reeId, note: ree.name, ledger: 'video_script' }));
    if (error instanceof VideoError) throw error;
    throw new VideoError(error instanceof DemoScriptError ? 'demo_script_unfit' : 'script_failed', 502);
  }
}

/* -------------------------------------------------------------- exports */

/** Gives back a started export's hold and marks it abandoned; its upload, if any arrived, is deleted. */
async function abandon(tx: Tx, row: ExportRow, now: Date): Promise<void> {
  await tx.update(schema.videoExport).set({ status: 'abandoned', finishedAt: now }).where(eq(schema.videoExport.id, row.id));
  const [hold] = await tx
    .select({ id: schema.creditHold.id })
    .from(schema.creditHold)
    .where(and(eq(schema.creditHold.refId, row.id), eq(schema.creditHold.kind, 'video'), eq(schema.creditHold.status, 'held')))
    .limit(1);
  if (hold) await releaseHold(tx, hold.id, { reeId: row.reeId, note: 'export abandoned', ledger: 'video_export' }, now);
}

export function exportPathname(reeId: string, exportId: string): string {
  return `videos/${reeId}/${exportId}.mp4`;
}

async function removeUploads(pathnames: readonly string[]): Promise<void> {
  for (const pathname of pathnames) {
    try {
      if ((await blobSize(pathname)) !== null) await deleteBlob(pathname);
    } catch (error) {
      console.warn(`video upload cleanup ${pathname} failed: ${error instanceof Error ? error.message : 'unknown'}`);
    }
  }
}

/** "取消" while rendering or uploading: the export is abandoned and its hold released at once. */
export async function cancelExport(ownerId: string, reeId: string, exportId: string, now = new Date()): Promise<boolean> {
  if (!isUuid(exportId)) throw new VideoError('not_found', 404);
  const cancelled = await db().transaction(async (tx) => {
    await ownerRee(tx, ownerId, reeId);
    const [row] = await tx
      .select()
      .from(schema.videoExport)
      .where(and(eq(schema.videoExport.id, exportId), eq(schema.videoExport.reeId, reeId), eq(schema.videoExport.status, 'started')))
      .for('update');
    if (!row) return false;
    await abandon(tx, row, now);
    return true;
  });
  if (cancelled) await removeUploads([exportPathname(reeId, exportId)]);
  return cancelled;
}

/**
 * `/api/cron/abandon-exports`: exports started more than 30 minutes ago and
 * never completed (the tab was closed) are abandoned and their holds
 * released; so is a script hold left by a request that died mid-generation.
 * Locked rows are skipped for the next run. Idempotent.
 */
export async function abandonExports(now = new Date()): Promise<{ exports: number; scripts: number }> {
  const cutoff = new Date(now.getTime() - VIDEO_EXPORT_ABANDON_MINUTES * 60_000);
  const database = db();
  const { rows, scripts } = await database.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.videoExport)
      .where(and(eq(schema.videoExport.status, 'started'), lt(schema.videoExport.createdAt, cutoff)))
      .limit(200)
      .for('update', { skipLocked: true });
    for (const row of rows) await abandon(tx, row, now);
    const stale = await tx
      .select({ id: schema.creditHold.id, refId: schema.creditHold.refId })
      .from(schema.creditHold)
      .where(
        and(
          eq(schema.creditHold.kind, 'video'),
          eq(schema.creditHold.status, 'held'),
          lt(schema.creditHold.createdAt, cutoff),
          sql`not exists (select 1 from ${schema.videoExport} e where e.id = ${schema.creditHold.refId})`,
        ),
      )
      .limit(200)
      .for('update', { skipLocked: true });
    for (const hold of stale) await releaseHold(tx, hold.id, { reeId: hold.refId, note: 'script interrupted', ledger: 'video_script' }, now);
    return { rows, scripts: stale.length };
  });
  await removeUploads(rows.map((row) => exportPathname(row.reeId, row.id)));
  return { exports: rows.length, scripts };
}
