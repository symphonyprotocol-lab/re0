/**
 * A blind test's knowledge snapshot (docs/design/bounties.md §3.2): which
 * sources the Ree could answer from when the run started, each with a
 * digest of its text, and, while the run answers, which of them are still
 * as they were. Membership and the text decide, not `updated_at`: renaming
 * a source, moving it to a folder or switching the embedding model leaves
 * it in the run; a source refreshed, disabled or moved to the trash since
 * leaves it out, and one added since was never in.
 */
import { createHash } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { RunSnapshot } from '@/lib/domain/bounty';
import { schema, type Executor } from '@/lib/infra/db';
import { answerable } from '@/lib/services/retrieval';

const k = schema.knowledge;
/** sha256 of the source's text, hex (empty text for a source with none). */
const digest = sql<string>`encode(sha256(convert_to(coalesce(${k.content}, ''), 'UTF8')), 'hex')`;

/** The Ree's answerable sources now, with the persona's digest: stored on the run when it starts. */
export async function takeSnapshot(executor: Executor, reeId: string, systemPrompt: string, now = new Date()): Promise<RunSnapshot> {
  const rows = await executor
    .select({ id: k.id, title: k.title, kind: k.kind, updatedAt: k.updatedAt, chars: sql<number>`char_length(coalesce(${k.content}, ''))`, digest })
    .from(k)
    .where(and(eq(k.reeId, reeId), ...answerable()))
    .orderBy(k.createdAt, k.id);
  return {
    asOf: now.toISOString(),
    systemPromptDigest: createHash('sha256').update(systemPrompt, 'utf8').digest('hex'),
    knowledge: rows.map((row) => ({ id: row.id, title: row.title, kind: row.kind, updatedAt: row.updatedAt.toISOString(), chars: Number(row.chars), digest: row.digest })),
  };
}

/** The snapshot's sources that are still answerable with the same text: what `retrieve(…, { sources })` may read for this run. */
export async function unchangedSources(executor: Executor, reeId: string, snapshot: Pick<RunSnapshot, 'knowledge'>): Promise<string[]> {
  if (snapshot.knowledge.length === 0) return [];
  const taken = new Map(snapshot.knowledge.map((source) => [source.id, source.digest]));
  const rows = await executor
    .select({ id: k.id, digest })
    .from(k)
    .where(and(eq(k.reeId, reeId), inArray(k.id, [...taken.keys()]), ...answerable()));
  return rows.filter((row) => taken.get(row.id) === row.digest).map((row) => row.id);
}
