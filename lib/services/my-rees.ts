/**
 * The figures `/rees` shows beside each Ree and above the list. They are
 * read the same way as the statistics pages (statistics.ts): an answer is a
 * `query_base` settlement or a signed-out visitor's answer, income is what
 * the ledger says the Ree earned, weeks and months are the reporting
 * calendar's, and a paused source counts as paused whatever its status.
 */
import { and, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { periodRange, reportingDate } from '@/lib/domain/statistics';
import { db, schema } from '@/lib/infra/db';
import { answerCounts, ownedReeRows, sourceState } from '@/lib/services/statistics';

export interface ReeFigures {
  processing: number;
  failed: number;
  weekAnswers: number;
  /** Null when income is not shown (an official owner's is only in the console, 2.7). */
  monthIncome: number | null;
}

export interface MyReeFigures {
  weekAnswers: number;
  monthIncome: number | null;
  /** One entry for each of the owner's live Rees. */
  rees: Record<string, ReeFigures>;
}

export async function myReeFigures(ownerId: string, options: { withIncome: boolean }, now = new Date()): Promise<MyReeFigures> {
  const ids = (await ownedReeRows(ownerId)).map((ree) => ree.id);
  if (!ids.length) return { weekAnswers: 0, monthIncome: options.withIncome ? 0 : null, rees: {} };
  const date = reportingDate(now);
  const week = periodRange({ period: 'week', date })!;
  const month = periodRange({ period: 'month', date })!;
  const database = db();
  const [states, answers, income] = await Promise.all([
    database
      .select({ reeId: schema.knowledge.reeId, state: sourceState, n: sql<number>`count(*)::int` })
      .from(schema.knowledge)
      .where(and(inArray(schema.knowledge.reeId, ids), isNull(schema.knowledge.deletedAt)))
      .groupBy(schema.knowledge.reeId, sourceState),
    answerCounts(ids, week),
    options.withIncome
      ? database
          .select({ reeId: schema.creditEntry.reeId, sum: sql<number>`coalesce(sum(${schema.creditEntry.delta}), 0)::bigint` })
          .from(schema.creditEntry)
          .where(
            and(
              eq(schema.creditEntry.reason, 'query_fee_earned'),
              inArray(schema.creditEntry.reeId, ids),
              gte(schema.creditEntry.createdAt, new Date(month.start)),
              lt(schema.creditEntry.createdAt, new Date(month.end)),
            ),
          )
          .groupBy(schema.creditEntry.reeId)
      : Promise.resolve([]),
  ]);
  const earned = new Map(income.map((row) => [row.reeId, Number(row.sum)]));
  const rees: Record<string, ReeFigures> = Object.fromEntries(
    ids.map((id) => [id, { processing: 0, failed: 0, weekAnswers: answers.get(id) ?? 0, monthIncome: options.withIncome ? (earned.get(id) ?? 0) : null }]),
  );
  for (const row of states) if (row.state === 'processing' || row.state === 'failed') rees[row.reeId]![row.state] = row.n;
  const all = Object.values(rees);
  return {
    weekAnswers: all.reduce((sum, ree) => sum + ree.weekAnswers, 0),
    monthIncome: options.withIncome ? all.reduce((sum, ree) => sum + (ree.monthIncome ?? 0), 0) : null,
    rees,
  };
}
