import { and, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { EXPLORE_RATE_LIMIT } from '@/lib/constants';
import { pickWall, previewLimit, HOME_COUNTS_TTL_MS, WALL_ITEMS, type HomeCounts, type WallItem, type WallRow } from '@/lib/domain/home';
import { REE_EXAMPLE_READ_CHARS } from '@/lib/domain/ree-examples';
import type { PostSource } from '@/lib/domain/post';
import { db, schema } from '@/lib/infra/db';
import { allowSearch, publicRee } from '@/lib/services/explore';
import { firstRound, shownAnswer, visiblePost } from '@/lib/services/posts';
import { takeRateSlots } from '@/lib/services/rate-limit';
import { effectiveCeiling } from '@/lib/services/rate-limit-settings';

/** What 首页 reads (docs/design/agent-first.md §1.1): the counts above the box and the wall behind it. */

const { post, postAnswer: answer, ree, user } = schema;

/* ----------------------------------------------------------------- counts */

let countsMemo: { at: number; counts: Promise<HomeCounts> } | null = null;

/** Public Rees, official accounts' and everyone else's: shown, published, not taken down, not deleted (`publicRee`). */
export async function countPublicRees(): Promise<HomeCounts> {
  const [row] = await db()
    .select({
      official: sql<number>`(count(*) filter (where ${user.role} = 'official'))::int`,
      total: sql<number>`count(*)::int`,
    })
    .from(ree)
    .innerJoin(user, eq(user.id, ree.ownerId))
    .where(publicRee());
  const { official, total } = row ?? { official: 0, total: 0 };
  return { official, shared: total - official, total };
}

/**
 * `countPublicRees`, counted at most once an hour per server instance, with
 * concurrent renders sharing one count. A failed count is not kept, and
 * null: the page leaves the figures out rather than fail.
 */
export async function homeCounts(now = Date.now()): Promise<HomeCounts | null> {
  if (!countsMemo || now - countsMemo.at >= HOME_COUNTS_TTL_MS) {
    const memo = { at: now, counts: countPublicRees() };
    countsMemo = memo;
    memo.counts.catch(() => {
      if (countsMemo === memo) countsMemo = null;
    });
  }
  return countsMemo.counts.catch(() => null);
}

/* --------------------------------------------------------------- previews */

/**
 * One preview under 首页's box. It is a search like any other, so it counts
 * against the shared limit (`allowSearch`) -- but first against its own,
 * smaller one (`previewLimit`), per address and per account. Past that one
 * it is refused (`preview_limited`) before it touches the shared limit, so
 * there is always room left to search.
 */
export async function allowPreview(keys: { ip: string | null; userId: string | null }, now = new Date()): Promise<'ok' | 'preview_limited' | 'rate_limited'> {
  /* The same two figures `allowSearch` uses: the console's for both once it sets one. */
  const set = await effectiveCeiling('exploreQuestions');
  const perIp = previewLimit(set === EXPLORE_RATE_LIMIT.perUser ? EXPLORE_RATE_LIMIT.perIp : set);
  const perUser = previewLimit(set);
  const { windowSeconds } = EXPLORE_RATE_LIMIT;
  const rules = [
    ...(keys.ip ? [{ key: `preview:ip:${keys.ip}`, limit: perIp, windowSeconds }] : []),
    ...(keys.userId ? [{ key: `preview:user:${keys.userId}`, limit: perUser, windowSeconds }] : []),
  ];
  if (Math.min(perIp, perUser) === 0) return 'preview_limited';
  /* Both or neither: one that is full does not use up the other. */
  if (!(await takeRateSlots(rules, now)).ok) return 'preview_limited';
  return (await allowSearch(keys, now)) ? 'ok' : 'rate_limited';
}

/* ------------------------------------------------------------------- wall */

/**
 * The public posts the wall may use: the ones people wrote here. Not RE0's
 * own example questions (`seed`), so the wall only shows what someone
 * asked; not a share page visitor's or a copied conversation's, whose askers
 * agreed to them being on that Ree's pages, not on the front page.
 */
const WALL_SOURCES: readonly PostSource[] = ['post'];

/**
 * An answer anyone may read, to a question anyone may read, that may be on
 * the front page. The same conditions the feed uses, and tighter:
 *
 * - the post is public, published and not in the trash (`visiblePost`:
 *   never a private, pending, rejected, taken-down or deleted one), written
 *   on the site -- not through an API key -- and not waiting for review
 *   because what it quotes was taken down;
 * - the answer is the first round's, given, not hidden, from a Ree that is
 *   public now (`shownAnswer`), and it answered (not "my sources do not
 *   cover this");
 * - it cites something.
 */
function onWall(): SQL {
  return and(
    visiblePost(),
    inArray(post.source, [...WALL_SOURCES]),
    isNull(post.apiKeyId),
    isNull(post.quoteReviewAt),
    firstRound(),
    shownAnswer(),
    eq(answer.uncovered, false),
    sql`jsonb_array_length(${answer.citations}) > 0`,
  )!;
}

/** How many recent candidates are read: more than are shown, as many are too long or in the other language. */
const WALL_CANDIDATES = 400;
/** Which answers are on the wall is decided this often; whether each may still be shown, every time. */
export const WALL_TTL_MS = 10 * 60_000;

const wallMemo = new Map<'zh' | 'en', { at: number; ids: Promise<string[]> }>();

export function forgetHomeMemos(): void {
  countsMemo = null;
  wallMemo.clear();
}

/** A first look at the question's language, so one language's posts do not crowd out the other's; `writtenIn` decides. */
const hasHan = (locale: 'zh' | 'en') => (locale === 'zh' ? sql`${post.question} ~ '[一-鿿]'` : sql`${post.question} !~ '[一-鿿]'`);

type WallCandidate = WallRow & { answerId: string };

function selectWall(where: SQL) {
  return db()
    .select({
      answerId: answer.id,
      postId: post.id,
      question: post.question,
      reeId: ree.id,
      reeSlug: ree.slug,
      reeName: ree.name,
      reeAvatar: ree.avatarBlob,
      reeColor: ree.color,
      text: sql<string>`left(${answer.text}, ${REE_EXAMPLE_READ_CHARS})`,
      long: sql<boolean>`char_length(${answer.text}) > ${REE_EXAMPLE_READ_CHARS}`,
      sources: sql<{ index: number; title: string }[]>`(select coalesce(jsonb_agg(jsonb_build_object('index', c->'index', 'title', c->'title')), '[]'::jsonb) from jsonb_array_elements(${answer.citations}) c)`,
    })
    .from(answer)
    .innerJoin(post, eq(post.id, answer.postId))
    .innerJoin(ree, eq(ree.id, answer.reeId))
    .where(where)
    .$dynamic();
}

async function chooseWall(locale: 'zh' | 'en'): Promise<string[]> {
  const rows: WallCandidate[] = await selectWall(and(onWall(), hasHan(locale))!)
    .orderBy(desc(post.publishedAt), desc(answer.helpfulCount), desc(answer.id))
    .limit(WALL_CANDIDATES);
  const picked = pickWall(rows, locale);
  return picked.map((item) => rows.find((row) => row.postId === item.postId && row.reeId === item.ree.id)!.answerId);
}

/**
 * The wall's questions and answers in a page's language, the newest first;
 * as few as there are, or none. Which ones is kept for ten minutes, but only
 * as ids: every request reads them again under `onWall`, so a post that is
 * trashed, made private, rejected or taken down, an answer that is hidden
 * and a Ree that is no longer public are off the front page at once. A
 * failure is an empty wall, not a failed page.
 */
export async function homeWall(locale: 'zh' | 'en', now = Date.now()): Promise<WallItem[]> {
  try {
    let memo = wallMemo.get(locale);
    if (!memo || now - memo.at >= WALL_TTL_MS) {
      const next = { at: now, ids: chooseWall(locale) };
      wallMemo.set(locale, next);
      next.ids.catch(() => {
        if (wallMemo.get(locale) === next) wallMemo.delete(locale);
      });
      memo = next;
    }
    const ids = await memo.ids;
    if (ids.length === 0) return [];
    const rows = await selectWall(and(inArray(answer.id, ids), onWall())!).limit(WALL_ITEMS);
    const order = new Map(ids.map((id, index) => [id, index]));
    return pickWall(rows.sort((a, b) => order.get(a.answerId)! - order.get(b.answerId)!), locale);
  } catch (error) {
    console.error('home wall failed', error);
    return [];
  }
}
