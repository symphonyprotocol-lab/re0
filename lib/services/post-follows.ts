/**
 * "有答案时通知我" (v48, Explore's unanswered cards): a signed-in reader
 * follows a public post no Ree has answered yet, and is told once, by a
 * notice in 帖子, when a Ree's answer to it can first be read. The row goes
 * then, so nobody is told twice about one post. Moving the post to the
 * trash drops its rows; deleting it or the account deletes them with it;
 * the hourly sweep drops those of posts no longer shown.
 *
 * Its own module, apart from posts.ts, which calls in here when an answer is
 * written and when a post goes to the trash; the paths that make an answer
 * readable later (an answer or post restored, a Ree going public) call in
 * here too.
 */
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { isUuid } from '@/lib/domain/list';
import { db, schema, type Executor } from '@/lib/infra/db';
import { notify } from '@/lib/services/notices';

const { post, postAnswer: answer, ree, postFollow: follow } = schema;

/** Public, published, out of the trash (posts.ts `visiblePost`, repeated here so this module needs nothing of posts.ts). */
const visible = (): SQL => and(eq(post.visibility, 'public'), eq(post.status, 'published'), isNull(post.deletedAt))!;

/**
 * An answer of the post's first round anyone may read: given, not hidden,
 * its Ree public (posts.ts `shownAnswer`). Needs `post_answer` and `ree`.
 */
const readable = (): SQL =>
  and(
    isNull(answer.followupId),
    eq(answer.state, 'answered'),
    isNull(answer.hiddenBy),
    eq(ree.isPublic, true),
    eq(ree.isPublished, true),
    isNull(ree.moderatedAt),
    isNull(ree.deletedAt),
    sql`(${answer.legacyQaId} is null or ${ree.publicQaEnabled})`,
  )!;

/** Whether a Ree has answered the post where anyone can read it (posts.ts `hasShownAnswer`). */
const answered = (): SQL => sql`exists (select 1 from ${answer} join ${ree} on ${ree.id} = ${answer.reeId} where ${answer.postId} = ${post.id} and ${readable()})`;

/**
 * Following and telling take turns per post: a follow that read "no answer
 * yet" is in before the answer's followers are taken, or it reads the answer.
 * An advisory lock, not the post row's: following takes no row lock at all.
 * Lock order: a transaction that locks the post row (an answer closing,
 * through posts.ts `recount`; an administrator restoring the post or an
 * answer) does so before this lock, and takes no row lock after it; one that
 * tells several posts takes their locks in id order (`tellFollowersOfRee`).
 */
async function lockFollows(tx: Executor, postId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`re0:post-follow:${postId}`}))`);
}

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
  return db().transaction(async (tx) => {
    await lockFollows(tx, postId);
    const [target] = await tx
      .select({ userId: post.userId, answerState: post.answerState, answered: sql<boolean>`${answered()}` })
      .from(post)
      .where(and(eq(post.id, postId), visible()))
      .limit(1);
    if (!target || target.answerState !== 'done') return { ok: false, error: 'not_found' } as const;
    if (target.userId === userId) return { ok: false, error: 'own' } as const;
    if (target.answered) return { ok: false, error: 'answered' } as const;
    await tx.insert(follow).values({ userId, postId, createdAt: now }).onConflictDoNothing();
    return { ok: true, following: true } as const;
  });
}

/** The posts of `ids` this viewer follows. */
export async function followedBy(viewerId: string | undefined, ids: readonly string[]): Promise<Set<string>> {
  if (!viewerId || ids.length === 0) return new Set();
  const rows = await db().select({ id: follow.postId }).from(follow).where(and(eq(follow.userId, viewerId), inArray(follow.postId, [...ids])));
  return new Set(rows.map((row) => row.id));
}

/**
 * Tells the post's followers that a Ree answered it (`post_follow_answered`)
 * and takes their rows, in one statement, so nobody is told twice. Only
 * while the post is shown and the answer can be read: `answerId`, the
 * answer just written, which must itself be readable (a private Ree's is
 * never named); without it, the first readable answer (one restored, or a
 * Ree gone public). Otherwise the rows stay for a later answer. Answers how
 * many were told.
 */
export async function tellFollowers(tx: Executor, postId: string, answerId?: string): Promise<number> {
  await lockFollows(tx, postId);
  const [target] = await tx
    .select({ question: post.question, reeName: ree.name })
    .from(post)
    .innerJoin(answer, eq(answer.postId, post.id))
    .innerJoin(ree, eq(ree.id, answer.reeId))
    .where(and(eq(post.id, postId), visible(), readable(), answerId ? eq(answer.id, answerId) : undefined))
    .orderBy(asc(answer.answeredAt), asc(answer.createdAt))
    .limit(1);
  if (!target) return 0;
  const told = await tx.delete(follow).where(eq(follow.postId, postId)).returning({ userId: follow.userId });
  for (const row of told) {
    await notify(tx, { userId: row.userId, kind: 'post_follow_answered', params: { question: target.question.slice(0, 80), ree: target.reeName.slice(0, 80) }, refId: postId });
  }
  return told.length;
}

/** Rees' answers may have become readable (they went public, or were restored): the followers of the posts they answered are told. */
export async function tellFollowersOfRee(tx: Executor, reeIds: string | readonly string[]): Promise<number> {
  const ids = typeof reeIds === 'string' ? [reeIds] : [...reeIds];
  if (ids.length === 0) return 0;
  const posts = await tx
    .selectDistinct({ id: follow.postId })
    .from(follow)
    .innerJoin(answer, and(eq(answer.postId, follow.postId), inArray(answer.reeId, ids), isNull(answer.followupId), eq(answer.state, 'answered')))
    /* In id order, all of the Rees' posts at once: two of these at once take the posts' locks in the same order. */
    .orderBy(asc(follow.postId));
  let told = 0;
  for (const row of posts) told += await tellFollowers(tx, row.id);
  return told;
}

/** Drops every follow of a post: it went to the trash, or is no longer public. */
export async function dropFollows(executor: Executor, postId: string): Promise<number> {
  const dropped = await executor.delete(follow).where(eq(follow.postId, postId)).returning({ userId: follow.userId });
  return dropped.length;
}

/**
 * Hourly: follows of posts no longer shown (in the trash, taken down,
 * hidden) go; those of posts whose answer can be read without anyone having
 * been told (a path that missed it) are told now and go. At most `limit`
 * posts a run. Answers how many follows went.
 */
export async function sweepFollows(limit = 500): Promise<number> {
  const gone = await db()
    .selectDistinct({ id: follow.postId })
    .from(follow)
    .innerJoin(post, eq(post.id, follow.postId))
    .where(sql`not (${visible()})`)
    .limit(limit);
  let swept = 0;
  for (const row of gone) swept += await dropFollows(db(), row.id);
  const late = await db()
    .selectDistinct({ id: follow.postId })
    .from(follow)
    .innerJoin(post, eq(post.id, follow.postId))
    .where(and(visible(), answered()))
    .limit(limit);
  for (const row of late) swept += await db().transaction((tx) => tellFollowers(tx, row.id));
  return swept;
}
