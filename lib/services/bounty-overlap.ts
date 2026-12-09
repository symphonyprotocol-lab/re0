/**
 * 查重 (docs/design/bounties.md §11.2): flags on one run's knowledge
 * snapshot for the review and appeal pages. Administrators only; the
 * threshold is set in the console. Nothing here is logged or audited.
 */
import { and, eq, inArray, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';
import { referenceCoverage } from '@/lib/domain/bounty-overlap';
import type { RunSnapshot } from '@/lib/domain/bounty';
import { db, schema } from '@/lib/infra/db';
import { runCreatedAt } from '@/lib/services/bounty-places';

const { bountyQuestion, bountyRun, bountySettings, knowledge, ree } = schema;

const digest = sql<string>`encode(sha256(convert_to(coalesce(${knowledge.content}, ''), 'UTF8')), 'hex')`;

export interface OverlapFlag {
  sourceId: string;
  title: string;
  /** Other entrants of this bounty whose run snapshots had the same text. */
  entrants: number;
  /** Other users' Rees that hold the same text now. */
  rees: number;
  /** The reference answer it is most similar to, when that reaches the threshold: the question's number and the share (0–1). */
  reference: { ordinal: number; share: number } | null;
}

export interface OverlapReport {
  /** Only the flagged sources, most worrying first. */
  flags: OverlapFlag[];
  /** Sources new since the previous failed run (added or rewritten), and that run's result; null when there was none. */
  sinceFailure: { added: number; passedCount: number | null; totalCount: number } | null;
  /** Whether the bounty settings have a reference-answer threshold; without one nothing is compared with the reference answers. */
  thresholdSet: boolean;
}

/** The snapshot's sources whose text was not in `before`'s. */
export function newSince(before: Pick<RunSnapshot, 'knowledge'>, after: Pick<RunSnapshot, 'knowledge'>): RunSnapshot['knowledge'] {
  const had = new Set(before.knowledge.map((source) => source.digest));
  return after.knowledge.filter((source) => !had.has(source.digest));
}

/** The 查重 flags of one person's run; an empty report for a trial run or an unknown one. */
export async function overlapReport(runId: string): Promise<OverlapReport> {
  const [run] = await db().select().from(bountyRun).where(eq(bountyRun.id, runId));
  const [settings] = await db().select({ pct: bountySettings.overlapThresholdPct }).from(bountySettings).where(eq(bountySettings.id, 1));
  const threshold = settings?.pct ?? null;
  if (!run || !run.userId) return { flags: [], sinceFailure: null, thresholdSet: threshold !== null };
  const sources = run.snapshot.knowledge.filter((source) => source.chars > 0 && source.digest);
  const flags = new Map<string, OverlapFlag>(sources.map((source) => [source.id, { sourceId: source.id, title: source.title, entrants: 0, rees: 0, reference: null }]));
  const byDigest = new Map<string, string[]>();
  for (const source of sources) byDigest.set(source.digest, [...(byDigest.get(source.digest) ?? []), source.id]);
  const digests = [...byDigest.keys()];

  /* The same text in another entrant's run in this bounty. */
  if (digests.length > 0) {
    const shared = await db().execute(sql`
      select e ->> 'digest' as digest, count(distinct r.user_id)::int as n
      from ${bountyRun} r, jsonb_array_elements(r.snapshot -> 'knowledge') e
      where r.bounty_id = ${run.bountyId} and r.user_id is not null and r.user_id <> ${run.userId}
        and e ->> 'digest' in (${sql.join(digests.map((value) => sql`${value}`), sql`, `)})
      group by 1`);
    for (const row of shared.rows as { digest: string; n: number }[]) {
      for (const id of byDigest.get(row.digest) ?? []) flags.get(id)!.entrants = Number(row.n);
    }
  }

  /* The sources as they are now: the text the run had, still there. */
  const current = sources.length
    ? await db()
        .select({ id: knowledge.id, bytes: sql<number>`octet_length(coalesce(${knowledge.content}, ''))`, digest })
        .from(knowledge)
        .where(inArray(knowledge.id, sources.map((source) => source.id)))
    : [];
  const taken = new Map(sources.map((source) => [source.id, source.digest]));
  const same = current.filter((row) => taken.get(row.id) === row.digest);

  /* The same text in another user's Ree now (same byte length first, so only those are hashed). */
  if (same.length > 0) {
    const bytes = [...new Set(same.map((row) => Number(row.bytes)))];
    const wanted = [...new Set(same.map((row) => row.digest))];
    const sizeFits = inArray(sql`octet_length(${knowledge.content})`, bytes);
    const elsewhere = await db()
      .select({ digest, n: sql<number>`count(distinct ${knowledge.reeId})::int` })
      .from(knowledge)
      .innerJoin(ree, eq(ree.id, knowledge.reeId))
      .where(and(ne(ree.ownerId, run.userId), isNull(knowledge.deletedAt), isNotNull(knowledge.content), sql`case when ${sizeFits} then ${inArray(digest, wanted)} else false end`))
      .groupBy(digest);
    for (const row of elsewhere) {
      for (const id of byDigest.get(row.digest) ?? []) flags.get(id)!.rees = Number(row.n);
    }
  }

  /* New since the previous failed run, measured against the reference answers. */
  const [previous] = await db()
    .select({ snapshot: bountyRun.snapshot, passedCount: bountyRun.passedCount, totalCount: bountyRun.totalCount })
    .from(bountyRun)
    .where(and(eq(bountyRun.bountyId, run.bountyId), eq(bountyRun.userId, run.userId), eq(bountyRun.status, 'failed'), isNull(bountyRun.trialBy), ne(bountyRun.id, run.id), lte(bountyRun.createdAt, runCreatedAt(run.id))))
    .orderBy(sql`${bountyRun.createdAt} desc`)
    .limit(1);
  let sinceFailure: OverlapReport['sinceFailure'] = null;
  if (previous) {
    const fresh = newSince(previous.snapshot, run.snapshot);
    sinceFailure = { added: fresh.length, passedCount: previous.passedCount, totalCount: previous.totalCount };
    const measured = new Set(same.map((row) => row.id));
    const ids = fresh.map((source) => source.id).filter((id) => measured.has(id));
    if (ids.length > 0 && threshold !== null) {
      const questions = await db().select({ ordinal: bountyQuestion.ordinal, reference: bountyQuestion.referenceAnswer }).from(bountyQuestion).where(eq(bountyQuestion.bountyId, run.bountyId));
      const references = questions.map((question) => question.reference);
      for (const id of ids) {
        const [row] = await db().select({ content: knowledge.content }).from(knowledge).where(eq(knowledge.id, id));
        const shares = referenceCoverage(row?.content ?? '', references);
        let best: OverlapFlag['reference'] = null;
        shares.forEach((share, at) => {
          if (share !== null && share * 100 >= threshold && (!best || share > best.share)) best = { ordinal: questions[at]!.ordinal, share };
        });
        flags.get(id)!.reference = best;
      }
    }
  }

  const flagged = [...flags.values()].filter((flag) => flag.reference || flag.entrants > 0 || flag.rees > 0);
  flagged.sort((a, b) => (b.reference?.share ?? 0) - (a.reference?.share ?? 0) || b.entrants - a.entrants || b.rees - a.rees);
  return { flags: flagged, sinceFailure, thresholdSet: threshold !== null };
}
