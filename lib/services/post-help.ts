/**
 * Ways to an answer for a public post no Ree has answered yet (v48):
 *
 *   - "这些 Ree 可能知道": for its author, up to `POST_SUGGESTED_REES` public
 *     Rees that may know, from Explore's own search (`searchRees`); asking
 *     one goes through "请 Ree 回答" (posts.ts `requestReeAnswer`), at its
 *     price and on its rules.
 *   - "我的 Ree 能答": for a reader with public Rees of their own, which of
 *     them may offer to answer it (posts.ts `offerReeAnswer`: the offer
 *     waits for the post's author to agree).
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { isUuid } from '@/lib/domain/list';
import { POST_CANDIDATES, POST_SUGGESTED_REES, type OfferRee, type SuggestedRee } from '@/lib/domain/post';
import { postSubject } from '@/lib/domain/post-images';
import { db, schema } from '@/lib/infra/db';
import { publicRee, searchRees } from '@/lib/services/explore';
import { maxCostFor, readyRees } from '@/lib/services/grounded-answer';
import { firstRound, hasShownAnswer, takesPosts, visiblePost } from '@/lib/services/posts';
import { embedQuestion } from '@/lib/services/retrieval';

const { post, postAnswer: answer, ree, user } = schema;

/** The public Rees a question may be about, best first, leaving out `exclude`. */
export type Suggest = (question: string, exclude: readonly string[]) => Promise<string[]>;

/** Explore's search, as the post matching uses it: one embedding of the question, then the Rees nearest to it. */
export const searchSuggest: Suggest = async (question, exclude) => {
  const vector = await embedQuestion(question);
  return (await searchRees({ question, vector, exclude, limit: POST_CANDIDATES })).map((hit) => hit.reeId);
};

/** A public, visible, settled post of an author's own (`source = 'post'`), with whether a Ree's answer can be read on it. */
async function settledPost(postId: string) {
  if (!isUuid(postId)) return null;
  const [row] = await db()
    .select({ id: post.id, userId: post.userId, question: post.question, detail: post.detail, imageText: post.imageText, answerState: post.answerState, source: post.source, shown: sql<boolean>`${hasShownAnswer()}` })
    .from(post)
    .where(and(eq(post.id, postId), visiblePost()))
    .limit(1);
  if (!row || row.answerState !== 'done' || row.source !== 'post' || !row.userId) return null;
  return { ...row, userId: row.userId };
}

/** A post that still waits for a Ree: `settledPost` with no Ree's answer readable. */
async function waitingPost(postId: string) {
  const row = await settledPost(postId);
  return row && !row.shown ? row : null;
}

/** The Rees asked on the post's first round already, in any state: matched, @-ed, requested or offered. */
async function askedHere(postId: string): Promise<Set<string>> {
  const rows = await db().select({ reeId: answer.reeId }).from(answer).where(and(eq(answer.postId, postId), firstRound()));
  return new Set(rows.map((row) => row.reeId));
}

/**
 * "这些 Ree 可能知道" under the author's own unanswered public post: up to
 * `POST_SUGGESTED_REES` Rees the search finds for its question that may be
 * asked on it (public, taking posts, with ready knowledge), best first.
 * Rees asked here already and the author's own are left out. Null when it
 * is not such a post of theirs. Throws when the search does (no model).
 */
export async function suggestedRees(userId: string, postId: string, deps: { suggest?: Suggest } = {}): Promise<SuggestedRee[] | null> {
  const target = await waitingPost(postId);
  if (!target || target.userId !== userId) return null;
  const own = await db().select({ id: ree.id }).from(ree).where(eq(ree.ownerId, userId));
  const exclude = new Set([...(await askedHere(postId)), ...own.map((row) => row.id)]);
  const found = (await (deps.suggest ?? searchSuggest)(postSubject(target), [...exclude])).filter((id) => isUuid(id) && !exclude.has(id));
  if (found.length === 0) return [];
  const owner = sql<string>`coalesce(${user.name}, '')`;
  const rows = await db()
    .select({ id: ree.id, slug: ree.slug, name: ree.name, avatar: ree.avatarBlob, color: ree.color, ownerId: ree.ownerId, queryFee: ree.queryFee, ownerName: owner })
    .from(ree)
    .innerJoin(user, eq(user.id, ree.ownerId))
    .where(and(inArray(ree.id, found), publicRee(), takesPosts()));
  const ready = await readyRees(rows.map((row) => row.id));
  return found
    .map((id) => rows.find((row) => row.id === id))
    .filter((row): row is (typeof rows)[number] => row !== undefined && ready.has(row.id))
    .slice(0, POST_SUGGESTED_REES)
    .map((row) => ({
      reeId: row.id,
      reeSlug: row.slug,
      reeName: row.name,
      reeAvatar: row.avatar,
      reeColor: row.color,
      ownerName: row.ownerName,
      price: maxCostFor(row, userId),
      paid: row.queryFee > 0,
    }));
}

export type OfferOptions = { ok: true; rees: OfferRee[] } | { ok: false; error: 'not_found' | 'own' | 'answered' };

/**
 * "我的 Ree 能答": the reader's public Rees, by name, each with whether it
 * may answer this post now. `own`: the reader asked it (they ask a Ree with
 * 请 Ree 回答); `answered`: a Ree's answer can be read; `not_found`: no
 * such post waits for a Ree.
 */
export async function offerOptions(userId: string, postId: string): Promise<OfferOptions> {
  const target = await settledPost(postId);
  if (!target) return { ok: false, error: 'not_found' };
  if (target.userId === userId) return { ok: false, error: 'own' };
  if (target.shown) return { ok: false, error: 'answered' };
  const rows = await db()
    .select({ id: ree.id, slug: ree.slug, name: ree.name, avatar: ree.avatarBlob, color: ree.color, queryFee: ree.queryFee, takes: sql<boolean>`${takesPosts()}` })
    .from(ree)
    .where(and(eq(ree.ownerId, userId), publicRee()))
    .orderBy(asc(ree.name), asc(ree.id));
  const [asked, ready] = await Promise.all([askedHere(postId), readyRees(rows.map((row) => row.id))]);
  return {
    ok: true,
    rees: rows.map((row) => ({
      reeId: row.id,
      reeSlug: row.slug,
      reeName: row.name,
      reeAvatar: row.avatar,
      reeColor: row.color,
      paid: row.queryFee > 0,
      state: asked.has(row.id) ? 'asked' : !row.takes ? 'off_posts' : !ready.has(row.id) ? 'no_knowledge' : 'ok',
    })),
  };
}

/** Whether the reader has a public Ree of their own: Explore shows "我的 Ree 能答" only then. */
export async function hasPublicRees(userId: string): Promise<boolean> {
  const [row] = await db().select({ id: ree.id }).from(ree).where(and(eq(ree.ownerId, userId), publicRee())).limit(1);
  return Boolean(row);
}
