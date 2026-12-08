/**
 * "有答案时通知我" (v48, Explore's unanswered cards): a signed-in reader
 * follows a public post no Ree has answered yet, and is told once, by a
 * notice in 帖子, when its first Ree answer arrives. The row goes then, so
 * nobody is told twice about one post. Moving the post to the trash drops
 * its rows; deleting it or the account deletes them with it.
 *
 * Its own module, apart from posts.ts, which calls in here when an answer is
 * written and when a post goes to the trash.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { isUuid } from '@/lib/domain/list';
import { db, schema, type Executor } from '@/lib/infra/db';
import { notify } from '@/lib/services/notices';

const { post, postFollow: follow } = schema;

/** Public, published, out of the trash (posts.ts `visiblePost`, repeated here so this module needs nothing of posts.ts). */
const visible = () => and(eq(post.visibility, 'public'), eq(post.status, 'published'), sql`${post.deletedAt} is null`)!;

/**
 * Whether a Ree has answered it where anyone can read it: an answer of the
 * first round, given, not hidden, its Ree public (posts.ts `hasShownAnswer`).
 */
const answered = () => sql`exists (select 1 from ${schema.postAnswer} sa join ${schema.ree} r on r.id = sa.ree_id
  where sa.post_id = ${post.id} and sa.followup_id is null and sa.state = 'answered' and sa.hidden_by is null
    and r.is_public and r.is_published and r.moderated_at is null and r.deleted_at is null
    and (sa.legacy_qa_id is null or r.public_qa_enabled))`;

export type FollowOutcome =
  | { ok: true; following: boolean }
  | { ok: false; error: 'not_found' | 'own' | 'answered' };

/**
 * Follows (`on`) or unfollows a post. Following needs a visible public post
 * by someone else -- its author is told of answers already -- settled
 * (`answer_state` done) and with no Ree answer yet (`answered` otherwise:
 * there is nothing left to wait for). Unfollowing always works, even once
 * the post is gone. Following twice is following once.
 */
export async function setPostFollowed(userId: string, postId: string, on: boolean, now = new Date()): Promise<FollowOutcome> {
  if (!isUuid(postId)) return { ok: false, error: 'not_found' };
  if (!on) {
    await db().delete(follow).where(and(eq(follow.userId, userId), eq(follow.postId, postId)));
    return { ok: true, following: false };
  }
  const [target] = await db()
    .select({ userId: post.userId, answerState: post.answerState, answered: sql<boolean>`${answered()}` })
    .from(post)
    .where(and(eq(post.id, postId), visible()))
    .limit(1);
  if (!target || target.answerState !== 'done') return { ok: false, error: 'not_found' };
  if (target.userId === userId) return { ok: false, error: 'own' };
  if (target.answered) return { ok: false, error: 'answered' };
  await db().insert(follow).values({ userId, postId, createdAt: now }).onConflictDoNothing();
  return { ok: true, following: true };
}

/** The posts of `ids` this viewer follows. */
export async function followedBy(viewerId: string | undefined, ids: readonly string[]): Promise<Set<string>> {
  if (!viewerId || ids.length === 0) return new Set();
  const rows = await db().select({ id: follow.postId }).from(follow).where(and(eq(follow.userId, viewerId), inArray(follow.postId, [...ids])));
  return new Set(rows.map((row) => row.id));
}

/**
 * Called in the transaction that wrote an answer of the post's first round:
 * once the post is visible and a Ree's answer can be read, each follower is
 * told (`post_follow_answered`) and their row taken, in one statement, so
 * two answers written at once tell nobody twice. While the post is taken
 * down, or the answer is not readable (its Ree gone private), the rows stay
 * for a later answer. Answers how many were told.
 */
export async function tellFollowers(tx: Executor, postId: string, reeName: string): Promise<number> {
  const [target] = await tx
    .select({ question: post.question })
    .from(post)
    .where(and(eq(post.id, postId), visible(), answered()))
    .limit(1);
  if (!target) return 0;
  const told = await tx.delete(follow).where(eq(follow.postId, postId)).returning({ userId: follow.userId });
  for (const row of told) {
    await notify(tx, { userId: row.userId, kind: 'post_follow_answered', params: { question: target.question.slice(0, 80), ree: reeName.slice(0, 80) }, refId: postId });
  }
  return told.length;
}

/** Drops every follow of a post: it went to the trash, or is no longer public. */
export async function dropFollows(executor: Executor, postId: string): Promise<number> {
  const dropped = await executor.delete(follow).where(eq(follow.postId, postId)).returning({ userId: follow.userId });
  return dropped.length;
}
