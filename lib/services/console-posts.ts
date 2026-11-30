/**
 * Which posts the console works on: the ones its list can show
 * (`adminPosts`, whatever its view, search and page). Every moderation
 * action on a post, on its answers or on its AI answers, and an
 * administrator's access to its images, uses this one rule.
 */
import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { schema, type Executor } from '@/lib/infra/db';

const { post } = schema;

/**
 * Public, past review (published or taken down) and out of its author's
 * trash. Private posts are their authors' alone, administrators included; a
 * trashed one is shown to no one else. Needs `post`.
 */
export function consolePost(): SQL {
  return and(eq(post.visibility, 'public'), inArray(post.status, ['published', 'hidden']), isNull(post.deletedAt))!;
}

/**
 * The post, locked for the rest of the transaction, while the console may
 * act on it; null otherwise, as for no such post. A change that got the row
 * first (trashed, purged, taken down) is waited for and the rule checked
 * again on what it left; one that comes later waits for this transaction.
 *
 * Lock order: the post, then its AI answer or its quoting posts. A Ree's
 * answer comes before its post (`closeAnswer`, `reportAnswer`), and a
 * follow-up before both.
 */
export async function lockConsolePost(tx: Executor, id: string) {
  const [row] = await tx
    .select({ status: post.status, hiddenBy: post.hiddenBy, question: post.question, quoteReviewAt: post.quoteReviewAt })
    .from(post)
    .where(and(eq(post.id, id), consolePost()))
    .for('update');
  return row ?? null;
}
