/**
 * The console's overview (2.5 "概览"), on live figures: users, Rees,
 * sources, questions, answers and earned credits over the last 30 days,
 * what waits for an administrator, and this month's model calls with an
 * estimated cost from the call log (`model_call`).
 *
 * Questions and answers are read from the posts (lib/services/posts.ts),
 * which replaced the conversations: a real question is a post someone sent
 * (`post` or `api`, public or private, not a 转为公开 copy) or a follow-up
 * under any post but a 试问; an answer is a Ree's `post_answer` to one of
 * them. A Ree owner's 试问 (`test`, the official Rees' QA traffic before it
 * moved to public posts) is counted apart and never as a question or an
 * answer, as everywhere else (ree-try.ts). The ledger's `query_base` is not
 * read for answers: it also settles every 试问, and copies, examples and the
 * conversations' entries cannot be told apart in it.
 */
import { and, count, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import { MODEL_KINDS, MODEL_PRICES, type ModelKind } from '@/lib/constants';
import { periodRange, reportingDate } from '@/lib/domain/statistics';
import { endpointFor } from '@/lib/infra/ai/models';
import { db, schema } from '@/lib/infra/db';
import { listAudit } from '@/lib/services/admin-audit';
import { pendingVerifications } from '@/lib/services/roles';
import { pendingKyc } from '@/lib/services/kyc';
import { openPayoutCount } from '@/lib/services/payouts';
import { runningReembedJob } from '@/lib/services/reembed';
import { assertConsole, type Administrator } from '@/lib/services/admin';
import { aiAnswerStats } from '@/lib/services/ai-answers';
import { realAnswer, realPost } from '@/lib/services/ree-counts';

const DAY = 24 * 60 * 60 * 1000;

/** USD for a model's usage, or null when its price is not on file. */
export function estimateCost(model: string, usage: { inputTokens: number; outputTokens: number; seconds: number }): number | null {
  const price = MODEL_PRICES[model] ?? MODEL_PRICES[model.split('/').pop() ?? ''];
  if (!price) return null;
  return (
    (usage.inputTokens / 1_000_000) * (price.input ?? 0) +
    (usage.outputTokens / 1_000_000) * (price.output ?? 0) +
    (usage.seconds / 60) * (price.perMinute ?? 0)
  );
}

export async function adminOverview(administrator: Administrator, now = new Date()) {
  assertConsole(administrator);
  const database = db();
  const since = new Date(now.getTime() - 30 * DAY);
  const month = periodRange({ period: 'month', date: reportingDate(now) })!;
  const [users, rees, sources, questions, earned, revenue, verifications, job, calls, trend, anonymousTrend, recent, kyc, payouts, aiAnswers, forced] = await Promise.all([
    database.select({ total: count(), disabled: sql<number>`count(*) filter (where ${schema.user.disabledAt} is not null)::int` }).from(schema.user),
    database
      .select({
        total: count(),
        /* What discovery lists (`publicRee`); public but not yet published is counted apart. */
        public: sql<number>`count(*) filter (where ${schema.ree.isPublic} and ${schema.ree.isPublished} and ${schema.ree.moderatedAt} is null)::int`,
        unpublished: sql<number>`count(*) filter (where ${schema.ree.isPublic} and not ${schema.ree.isPublished} and ${schema.ree.moderatedAt} is null)::int`,
        moderated: sql<number>`count(*) filter (where ${schema.ree.moderatedAt} is not null)::int`,
        /* Its owner's alone: with the three above, every Ree in the total. */
        private: sql<number>`count(*) filter (where not ${schema.ree.isPublic} and ${schema.ree.moderatedAt} is null)::int`,
      })
      .from(schema.ree)
      .where(isNull(schema.ree.deletedAt)),
    /* A deleted Ree's sources stay on file until purged; only live Rees' count. */
    database
      .select({ total: count(), ready: sql<number>`count(*) filter (where ${schema.knowledge.status} = 'ready')::int` })
      .from(schema.knowledge)
      .innerJoin(schema.ree, eq(schema.ree.id, schema.knowledge.reeId))
      .where(and(isNull(schema.knowledge.deletedAt), isNull(schema.ree.deletedAt))),
    /*
     * Questions asked in 30 days (see the head): posts sent and follow-ups,
     * and the 试问 left out, shown apart. A follow-up under a copied Q&A or
     * an example post is still a question someone asked.
     */
    database
      .execute<{ posts: number; followups: number; tests: number }>(
        sql`select
          (select count(*) from ${schema.post} p where ${realPost(sql`p`)} and p.created_at >= ${since.toISOString()}::timestamptz)::int as posts,
          (select count(*) from ${schema.postFollowup} f join ${schema.post} p on p.id = f.post_id where p.source <> 'test' and f.created_at >= ${since.toISOString()}::timestamptz)::int as followups,
          (select count(*) from ${schema.post} p where p.source = 'test' and p.created_at >= ${since.toISOString()}::timestamptz)::int as tests`,
      )
      .then((result) => result.rows.map((row) => ({ posts: Number(row.posts), followups: Number(row.followups), tests: Number(row.tests) }))),
    database
      .select({ sum: sql<number>`coalesce(sum(${schema.creditEntry.delta}), 0)::bigint` })
      .from(schema.creditEntry)
      .where(and(eq(schema.creditEntry.reason, 'query_fee_earned'), gte(schema.creditEntry.createdAt, since))),
    database
      .select({ minor: sql<number>`coalesce(sum(${schema.purchase.amountMinor}), 0)::bigint`, n: count() })
      .from(schema.purchase)
      .where(and(eq(schema.purchase.status, 'paid'), gte(schema.purchase.createdAt, since))),
    pendingVerifications(database),
    runningReembedJob(database),
    database
      .select({
        kind: schema.modelCall.kind,
        model: schema.modelCall.model,
        calls: count(),
        inputTokens: sql<number>`coalesce(sum(${schema.modelCall.inputTokens}), 0)::bigint`,
        outputTokens: sql<number>`coalesce(sum(${schema.modelCall.outputTokens}), 0)::bigint`,
        seconds: sql<number>`coalesce(sum(${schema.modelCall.seconds}), 0)::bigint`,
        savedCost: sql<string>`coalesce(sum(${schema.modelCall.costUsd}::numeric), 0)::text`,
        pricedCalls: sql<number>`count(*) filter(where ${schema.modelCall.costUsd} is not null)::int`,
      })
      .from(schema.modelCall)
      .where(and(gte(schema.modelCall.createdAt, new Date(month.start)), sql`${schema.modelCall.createdAt} < ${new Date(month.end)}`))
      .groupBy(schema.modelCall.kind, schema.modelCall.model)
      .orderBy(desc(count())),
    /*
     * Successful answers per reporting day, the last 30 days: Rees' answers
     * to real questions (see the head), hidden since or not, by when written.
     */
    database
      .execute<{ day: string; n: number }>(
        sql`select to_char(a.answered_at at time zone 'Asia/Shanghai', 'YYYY-MM-DD') as day, count(*)::int as n
          from ${schema.postAnswer} a join ${schema.post} p on p.id = a.post_id
          where ${realAnswer(sql`a`, sql`p`)} and a.answered_at >= ${since.toISOString()}::timestamptz
          group by 1`,
      )
      .then((result) => result.rows.map((row) => ({ day: String(row.day), n: Number(row.n) }))),
    /*
     * Answers to signed-out visitors per reporting day, the same window. They
     * leave an `anonymous_answer` row and never a ledger entry, so no answer
     * is in both; one row is one answer.
     */
    database
      .select({
        day: sql<string>`to_char(${schema.anonymousAnswer.createdAt} at time zone 'Asia/Shanghai', 'YYYY-MM-DD')`,
        n: sql<number>`count(*)::int`,
      })
      .from(schema.anonymousAnswer)
      .where(gte(schema.anonymousAnswer.createdAt, new Date(now.getTime() - 30 * DAY)))
      .groupBy(sql`1`),
    listAudit(administrator, { q: '', action: 'all', period: 'all', sort: 'newest', size: 5, page: 1 }),
    pendingKyc(),
    openPayoutCount(),
    /* AI 通用回答 in 30 days: never a Ree's answer above, counted apart. */
    aiAnswerStats(since),
    /* Publishes made although the self-test failed, in 30 days (docs/design/self-test.md D11; a partial index holds them). */
    database
      .select({ n: count() })
      .from(schema.reePublishCheck)
      .where(and(eq(schema.reePublishCheck.forced, true), gte(schema.reePublishCheck.createdAt, since))),
  ]);
  const byDay = new Map(trend.map((row) => [row.day, row.n]));
  const anonymousByDay = new Map(anonymousTrend.map((row) => [row.day, row.n]));
  /* `answers` is every successful answer of the day; `anonymous` the part of it given to signed-out visitors. */
  const days = Array.from({ length: 30 }, (_, index) => reportingDate(now.getTime() - (29 - index) * DAY)).map((day) => {
    const anonymous = anonymousByDay.get(day) ?? 0;
    return { day, answers: (byDay.get(day) ?? 0) + anonymous, anonymous };
  });
  const models = await Promise.all(
    MODEL_KINDS.map(async (kind: ModelKind) => {
      const endpoint = await endpointFor(kind);
      const planEndpoint = kind === 'generation' ? await endpointFor('generation', Date.now(), 'plan') : null;
      const rows = calls.filter((row) => row.kind === kind).map((row) => {
        const usage = { inputTokens: Number(row.inputTokens), outputTokens: Number(row.outputTokens), seconds: Number(row.seconds) };
        const cost = kind === 'generation' ? row.pricedCalls > 0 ? Number(row.savedCost) : null : estimateCost(row.model, usage);
        return { model: row.model, calls: row.calls, ...usage, cost, unpriced: kind === 'generation' ? row.pricedCalls < row.calls : cost === null };
      });
      const known = rows.filter((row) => row.cost !== null);
      return {
        kind,
        active: endpoint.model,
        activePlan: planEndpoint?.model ?? null,
        source: endpoint.source,
        calls: rows.reduce((sum, row) => sum + row.calls, 0),
        cost: known.length ? known.reduce((sum, row) => sum + row.cost!, 0) : null,
        unpriced: rows.some((row) => row.unpriced),
        rows,
      };
    }),
  );
  return {
    users: users[0]!,
    rees: rees[0]!,
    /* D11: published although the self-test failed, in 30 days. */
    forcedPublishes30: forced[0]?.n ?? 0,
    sources: sources[0]!,
    questions30: (questions[0]?.posts ?? 0) + (questions[0]?.followups ?? 0),
    questions: questions[0] ?? { posts: 0, followups: 0, tests: 0 },
    earned30: Number(earned[0]?.sum ?? 0),
    revenue30: { usd: Number(revenue[0]?.minor ?? 0) / 100, payments: revenue[0]?.n ?? 0 },
    pending: { verifications, reembed: job ? 1 : 0, kyc, payouts },
    trend: days,
    month: { start: reportingDate(month.start), end: reportingDate(month.end - 1) },
    models,
    aiAnswers,
    recent: recent.items,
  };
}
