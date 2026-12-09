/**
 * The feed and a Ree's answers are read in their indexes' order. post_feed_idx
 * and post_answer_ree_idx keep their times DESC NULLS LAST; drizzle's `desc()`
 * is DESC NULLS FIRST, which no index can give, so every page sorted all the
 * matching rows (a first feed page over 300k posts: a 944 ms sort, against a
 * 0.19 ms index scan).
 *
 * The queries are the ones the real functions send: every query goes through
 * the driver's pool, so it is caught there and explained as sent, with its
 * parameters, sorts and sequential scans priced out. A sort is still chosen
 * when nothing else can give the order: none on the time means an index gives
 * it, whatever order a call site writes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import pg from 'pg';
import { Pool as NeonPool } from '@neondatabase/serverless';
import { TEST_DATABASE_URL, uniqueName, uniqueWord } from './setup';
import { publishForTest } from '../fixtures/publish';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const rees = await import('@/lib/services/rees');
const { listFeed, reeAnsweredPosts } = await import('@/lib/services/posts');
const { listPublicQa } = await import('@/lib/services/public-qa');
const { db, schema } = await import('@/lib/infra/db');
const { newReeDraft } = await import('@/lib/domain/ree');

type PlanNode = { 'Node Type': string; 'Index Name'?: string; 'Sort Key'?: string[]; Plans?: PlanNode[] };
type Sent = { pool: pg.Pool; text: string; values: unknown[] };
type QueryConfig = string | { text: string; values?: unknown[] };

function nodes(node: PlanNode): PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(nodes)];
}

afterEach(() => {
  vi.restoreAllMocks();
});

/** The queries `run` sends, as sent: caught on either driver's pool. */
async function sentBy(run: () => Promise<unknown>): Promise<Sent[]> {
  const sent: Sent[] = [];
  for (const Pool of [pg.Pool, NeonPool] as unknown as { prototype: { query: (...args: unknown[]) => unknown } }[]) {
    const original = Pool.prototype.query;
    vi.spyOn(Pool.prototype, 'query').mockImplementation(function (this: pg.Pool, ...args: unknown[]) {
      const [config, values] = args as [QueryConfig, unknown[] | undefined];
      const text = typeof config === 'string' ? config : config.text;
      sent.push({ pool: this, text, values: values ?? (typeof config === 'string' ? [] : (config.values ?? [])) });
      return original.apply(this, args);
    });
  }
  await run();
  vi.restoreAllMocks();
  return sent;
}

/** The plan's nodes for one sent query, with sorts and sequential scans priced out. */
async function plan({ pool, text, values }: Sent): Promise<PlanNode[]> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('set local enable_sort = off');
    await client.query('set local enable_seqscan = off');
    const result = await client.query(`explain (format json) ${text}`, values);
    const explained = result.rows[0]['QUERY PLAN'];
    return nodes((typeof explained === 'string' ? JSON.parse(explained) : explained)[0].Plan);
  } finally {
    await client.query('rollback');
    client.release();
  }
}

/** The sent queries ordered by `column`, each with what sorts on it and the indexes it reads. */
async function ordered(sent: Sent[], column: RegExp) {
  const picked = sent.filter((query) => column.test(query.text));
  return Promise.all(picked.map(async (query) => {
    const steps = await plan(query);
    return {
      sorts: steps.filter((step) => /Sort/.test(step['Node Type']) && (step['Sort Key'] ?? []).some((key) => /published_at|answered_at/.test(key))).map((step) => step['Sort Key']),
      indexes: steps.map((step) => step['Index Name']).filter(Boolean),
    };
  }));
}

async function person() {
  const subject = uniqueName('p');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: subject, avatarUrl: null }, 'en', '/');
  return userId;
}

async function publicRee(ownerId: string) {
  await rees.saveDraft(ownerId, { ...newReeDraft(), name: uniqueName('Order').slice(0, 40), description: 'A Ree with answered posts.', category: 'business', isPublic: true, step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(ownerId);
  await publishForTest(ownerId, ree.id);
  return ree.id;
}

async function answered(reeId: string, userId: string) {
  const [post] = await db().insert(schema.post).values({
    userId, source: 'post', question: `When are refunds issued? ${uniqueWord('order')}`, lang: 'en', visibility: 'public', status: 'published', publishedAt: new Date(), answerState: 'done',
  }).returning({ id: schema.post.id });
  const [row] = await db().insert(schema.postAnswer).values({ postId: post!.id, reeId, state: 'answered', text: 'Refunds go back to the card that paid.', answeredAt: new Date() }).returning({ id: schema.postAnswer.id });
  return { postId: post!.id, answerId: row!.id };
}

const ORDER_BY_PUBLISHED = /order by "post"\."published_at"/i;
const ORDER_BY_ANSWERED = /order by "post_answer"\."answered_at"/i;

describeWithDb('pages read in index order', () => {
  it('the feed, first page and next: post_feed_idx gives newest first, no sort', async () => {
    const owner = await person();
    const { postId } = await answered(await publicRee(owner), owner);
    for (const tab of ['latest', 'unanswered'] as const) {
      const sent = await sentBy(async () => {
        await listFeed(tab, { size: 20 });
        await listFeed(tab, { size: 20, cursor: postId });
      });
      const queries = await ordered(sent, ORDER_BY_PUBLISHED);
      expect(queries, tab).toHaveLength(2);
      for (const query of queries) {
        expect(query.sorts, tab).toEqual([]);
        expect(query.indexes, tab).toContain('post_feed_idx');
      }
    }
  });

  it('a Ree page\'s answered posts: post_answer_ree_idx gives newest first, no sort', async () => {
    const owner = await person();
    const reeId = await publicRee(owner);
    const { answerId } = await answered(reeId, owner);
    const sent = await sentBy(async () => {
      await reeAnsweredPosts(reeId, { size: 10 });
      await reeAnsweredPosts(reeId, { size: 10, before: answerId });
    });
    const queries = await ordered(sent, ORDER_BY_ANSWERED);
    /* The first page's pinned pick, its page, and the next page. */
    expect(queries).toHaveLength(3);
    for (const query of queries) {
      expect(query.sorts).toEqual([]);
      expect(query.indexes).toContain('post_answer_ree_idx');
    }
  });

  it('a Ree page\'s public Q&A: post_answer_ree_idx gives newest first, no sort', async () => {
    const owner = await person();
    const reeId = await publicRee(owner);
    const { answerId } = await answered(reeId, owner);
    const sent = await sentBy(async () => {
      await listPublicQa(reeId, { size: 10 });
      await listPublicQa(reeId, { size: 10, before: answerId });
    });
    const queries = await ordered(sent, ORDER_BY_ANSWERED);
    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query.sorts).toEqual([]);
      expect(query.indexes).toContain('post_answer_ree_idx');
    }
  });
});
