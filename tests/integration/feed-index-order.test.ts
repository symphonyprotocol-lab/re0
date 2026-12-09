/**
 * The feed and a Ree's answers are read in their indexes' order. post_feed_idx
 * and post_answer_ree_idx keep their times DESC NULLS LAST; drizzle's `desc()`
 * is DESC NULLS FIRST, which no index can give, so every page sorted all the
 * matching rows (27.7 ms against 0.06 ms for a first page of 300k posts).
 * With sorting switched off for the plan, a sort is still chosen when nothing
 * else can give the order: none here means the index gives it.
 */
import { describe, expect, it } from 'vitest';
import { sql, type SQL } from 'drizzle-orm';
import { TEST_DATABASE_URL } from './setup';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { FEED_ORDER, REE_ANSWER_ORDER } = await import('@/lib/services/posts');
const { db, schema } = await import('@/lib/infra/db');

type PlanNode = { 'Node Type': string; 'Index Name'?: string; Plans?: PlanNode[] };

function nodes(node: PlanNode): PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(nodes)];
}

/** The plan's nodes for `query`, with sorts and sequential scans priced out. */
async function plan(query: SQL): Promise<PlanNode[]> {
  return db().transaction(async (tx) => {
    await tx.execute(sql`set local enable_sort = off`);
    await tx.execute(sql`set local enable_seqscan = off`);
    const result = await tx.execute(sql`explain (format json) ${query}`);
    const [row] = result.rows as { 'QUERY PLAN': string | { Plan: PlanNode }[] }[];
    const explained = typeof row!['QUERY PLAN'] === 'string' ? JSON.parse(row!['QUERY PLAN']) : row!['QUERY PLAN'];
    return nodes(explained[0].Plan);
  });
}

describeWithDb('pages read in index order', () => {
  it('the feed: post_feed_idx gives newest first, no sort', async () => {
    const steps = await plan(sql`select ${schema.post.id} from ${schema.post}
      where ${schema.post.status} = 'published' and ${schema.post.deletedAt} is null and ${schema.post.visibility} = 'public'
      order by ${sql.join(FEED_ORDER, sql`, `)} limit 21`);
    expect(steps.map((step) => step['Node Type'])).not.toContain('Sort');
    expect(steps.map((step) => step['Index Name'])).toContain('post_feed_idx');
  });

  it('a Ree\'s answers: post_answer_ree_idx gives newest first, no sort', async () => {
    const steps = await plan(sql`select ${schema.postAnswer.id} from ${schema.postAnswer}
      where ${schema.postAnswer.reeId} = ${crypto.randomUUID()} and ${schema.postAnswer.state} = 'answered' and ${schema.postAnswer.hiddenBy} is null
      order by ${sql.join(REE_ANSWER_ORDER, sql`, `)} limit 11`);
    expect(steps.map((step) => step['Node Type'])).not.toContain('Sort');
    expect(steps.map((step) => step['Index Name'])).toContain('post_answer_ree_idx');
  });
});
