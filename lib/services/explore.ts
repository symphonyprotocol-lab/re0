/**
 * Finding a Ree with a question (rebuild-proposal.md 2.4):
 *
 *   1. the profile table, one HNSW search, gives the 20 Rees whose profile
 *      is nearest the question;
 *   2. passages are searched only inside those 20 Rees -- the same
 *      "answerable" passages a Ree answers from -- 50 of them;
 *   3. per Ree, the best passage's similarity times the Ree's quality, ties
 *      to the owner's role; the top 10, each with that passage as its excerpt.
 *
 * Without a question, the public Rees most active in the last 30 days. Only
 * retrieval, no generation: nothing is charged, but searches are counted
 * per IP and per account. The cards' figures are other people's questions
 * only, so an owner testing their own Ree does not move them.
 */
import { and, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import {
  EMBEDDING_DIMENSIONS,
  EXPLORE_EF_SEARCH,
  EXPLORE_PROFILE_BATCH,
  EXPLORE_EXACT_PASSAGES,
  EXPLORE_INDEX_CHECK_MS,
  EXPLORE_NAME_REES,
  EXPLORE_OWN_BIT_CANDIDATES,
  EXPLORE_PASSAGE_CANDIDATES,
  EXPLORE_PASSAGE_EF_SEARCH,
  EXPLORE_PASSAGE_SCAN_MAX,
  EXPLORE_PASSAGES,
  EXPLORE_PROFILE_REES,
  EXPLORE_RATE_LIMIT,
  EXPLORE_RESULTS,
  EXPLORE_VECTOR_CACHE_MS,
  EXPLORE_VECTOR_CACHE_SIZE,
  PROFILE_MAX_VECTORS,
  QUERY_BASE_FEE,
  type ReeCategory,
} from '@/lib/constants';
import {
  decodeExploreCursor,
  encodeExploreCursor,
  excerptOf,
  nameBoost,
  nameMatch,
  NEUTRAL_QUALITY,
  queryNameKeys,
  positiveRate,
  rankHits,
  type ExploreBatch,
  type ExploreKey,
  type ExploreQuery,
  type ExploreSort,
} from '@/lib/domain/explore';
import { isUuid } from '@/lib/domain/list';
import { hasEvidence, keywordCoverage, searchTerms } from '@/lib/domain/retrieval';
import { db, schema } from '@/lib/infra/db';
import { embedQuestion, type QuestionVector } from '@/lib/services/retrieval';
import { BASE_SPACE, chunkVector, profileInSpace, spaceOf } from '@/lib/services/embedding-space';
import { endpointFor } from '@/lib/infra/ai/models';
import { votesByOthers } from '@/lib/services/ree-feedback';
import { answersByOthersOf } from '@/lib/services/ree-counts';
import { hitRateBucket } from '@/lib/services/rate-limit';
import { untimed, type StepTimer, type Timing } from '@/lib/infra/timing';
import { SEARCH_INDEXES, type SearchIndexGroup } from '@/lib/infra/search-indexes';
import { effectiveCeiling } from '@/lib/services/rate-limit-settings';

const reeId = sql.raw('"ree"."id"');
const reeOwner = sql.raw('"ree"."owner_id"');

/** Public: shown, not taken down, not deleted. */
export function publicRee(): SQL {
  return and(eq(schema.ree.isPublic, true), eq(schema.ree.isPublished, true), isNull(schema.ree.moderatedAt), isNull(schema.ree.deletedAt))!;
}

/** Ready, enabled sources (the count a public page and a card show; titles never). */
export const readySources = sql<number>`(select count(*)::int from ${schema.knowledge} k where k.ree_id = ${reeId} and k.status = 'ready' and k.enabled and k.deleted_at is null)`;
/**
 * Successful answers to other people, all time: the public count, the
 * "most answered" order and MCP's figure -- the conversations' frozen count
 * plus the posts' (ree-counts.ts). Answers to signed-out visitors
 * (anonymous-chat.ts) are left out -- anyone, the owner signed out
 * included, could ask for them -- so what is shown and what orders agree;
 * the owner's own statistics count them.
 */
export const answersByOthers = answersByOthersOf(reeId, reeOwner);

export interface ReeCard {
  id: string;
  slug: string;
  name: string;
  description: string;
  avatarBlob: string | null;
  coverBlob: string | null;
  color: string;
  category: string;
  tags: string[];
  ownerId: string;
  ownerName: string;
  role: 'normal' | 'verified' | 'official';
  queryFee: number;
  /** The advertised price of one answer: base fee plus query fee (the same for every viewer). */
  price: number;
  sources: number;
  answers: number;
  positiveRate: number | null;
  /** The matched passage, when the card answers a question. */
  excerpt: string | null;
  createdAt: Date;
  /** Pinned by an administrator; it leads Discover's default order and the home page. */
  pinned: boolean;
  /** Other people's questions in the last 7 days (the hourly `ree.rank`). */
  asked7: number;
  /** The latest answer to someone else within those 7 days, ISO; null for none. */
  lastAnsweredAt: string | null;
  /** Answers shown on the Ree page's public Q&A (public-qa.ts). */
  publicQa: number;
  /** The first example question its owner wrote for its page, if any (Explore's card shows it). */
  question: string | null;
}

const cardColumns = {
  id: schema.ree.id,
  slug: schema.ree.slug,
  name: schema.ree.name,
  description: schema.ree.description,
  avatarBlob: schema.ree.avatarBlob,
  coverBlob: schema.ree.coverBlob,
  color: schema.ree.color,
  category: schema.ree.category,
  tags: schema.ree.tags,
  ownerId: schema.ree.ownerId,
  ownerName: schema.user.name,
  role: schema.user.role,
  queryFee: schema.ree.queryFee,
  sources: readySources,
  answers: answersByOthers,
  up: votesByOthers('up'),
  down: votesByOthers('down'),
  createdAt: schema.ree.createdAt,
  pinned: sql<boolean>`${schema.ree.pinOrder} is not null`,
  rank: schema.ree.rank,
  question: sql<string | null>`nullif(${schema.ree.sampleQuestions} ->> 0, '')`,
  /* The Ree page's public Q&A count, as public-qa.ts `shown()` reads it: answers this Ree gave on visible posts, the copied public Q&A among them while the owner's switch is on (posts.ts `shownAnswer`, `visiblePost`). */
  publicQa: sql<number>`(select count(*)::int from ${schema.postAnswer} a join ${schema.post} p on p.id = a.post_id
    where a.ree_id = ${schema.ree.id} and a.followup_id is null and a.state = 'answered' and a.hidden_by is null and (a.legacy_qa_id is null or ${schema.ree.publicQaEnabled})
      and p.visibility = 'public' and p.status = 'published' and p.deleted_at is null)`,
};

/** Every card query starts here; callers add the filter, order and page. */
function cardQuery() {
  return db().select(cardColumns).from(schema.ree).innerJoin(schema.user, eq(schema.user.id, schema.ree.ownerId));
}

type CardRow = Awaited<ReturnType<typeof cardQuery>>[number];

function toCard(row: CardRow, excerpt: string | null = null): ReeCard {
  const { up, down, rank, ...rest } = row;
  return { ...rest, price: QUERY_BASE_FEE + row.queryFee, positiveRate: positiveRate(up, down), excerpt, asked7: rank.asked7 ?? 0, lastAnsweredAt: rank.lastAnsweredAt ?? null };
}

/** Cards for these public Rees, in the order given. */
export async function reeCards(
  ids: readonly string[],
  excerpts: ReadonlyMap<string, string> = new Map(),
): Promise<ReeCard[]> {
  if (ids.length === 0) return [];
  const rows = await cardQuery().where(and(inArray(schema.ree.id, [...ids]), publicRee()));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter((row): row is CardRow => Boolean(row)).map((row) => toCard(row, excerpts.get(row.id) ?? null));
}

/** explore's "本周问得最多": the public Rees with the most questions from other people this week (the hourly `ree.rank`). */
export async function weeklyMostAsked(limit = 3): Promise<Pick<ReeCard, 'id' | 'slug' | 'name' | 'avatarBlob' | 'color' | 'asked7'>[]> {
  const asked = sql<number>`coalesce((${schema.ree.rank} ->> 'asked7')::int, 0)`;
  return db()
    .select({ id: schema.ree.id, slug: schema.ree.slug, name: schema.ree.name, avatarBlob: schema.ree.avatarBlob, color: schema.ree.color, asked7: asked })
    .from(schema.ree)
    .where(and(publicRee(), sql`${asked} > 0`))
    .orderBy(desc(asked), schema.ree.id)
    .limit(limit);
}

/* ------------------------------------------------------------- the search */

export interface SearchHit {
  reeId: string;
  similarity: number;
  quality: number;
  role: string;
  excerpt: string;
  /** The source the excerpt came from. */
  title: string;
  /** What the query naming this Ree adds to its score (`nameBoost`). */
  boost: number;
}

/* A Ree's public name and tags as one lowered string without spaces, dots, slashes, hyphens or underscores, for a coarse first look. */
const compactNameAndTags = sql`regexp_replace(lower(${schema.ree.name} || ' ' || array_to_string(${schema.ree.tags}, ' ')), '[[:space:]./_-]+', '', 'g')`;

/**
 * The public Rees a query names by their name or a tag ("nextjs" names
 * "Next.js Docs Assistant"), with what that adds to each one's score; the
 * strongest EXPLORE_NAME_REES. Public fields only, never knowledge or the
 * persona prompt.
 */
export async function namedRees(question: string, filter: { category?: ReeCategory | null; exclude: readonly string[] }): Promise<Map<string, number>> {
  const keys = queryNameKeys(question);
  if (!keys.length) return new Map();
  const rows = await db()
    .select({ id: schema.ree.id, name: schema.ree.name, tags: schema.ree.tags })
    .from(schema.ree)
    .where(
      and(
        publicRee(),
        filter.category ? eq(schema.ree.category, filter.category) : undefined,
        filter.exclude.length ? sql`${schema.ree.id} not in (${sql.join(filter.exclude.map((id) => sql`${id}::uuid`), sql`, `)})` : undefined,
        sql`${compactNameAndTags} like any (${sql`array[${sql.join(keys.map((key) => sql`${`%${key}%`}`), sql`, `)}]::text[]`})`,
      ),
    )
    .orderBy(schema.ree.id)
    .limit(200);
  return new Map(
    rows
      .map((row) => ({ id: row.id, boost: nameBoost(nameMatch(question, row)) }))
      .filter((row) => row.boost > 0)
      .sort((a, b) => b.boost - a.boost)
      .slice(0, EXPLORE_NAME_REES)
      .map((row) => [row.id, row.boost]),
  );
}

/** One vector slot of the chunk table: its column, its space tag (the base space when untagged, slot 0 only) and its HNSW index's expression. */
const SLOTS = [
  { vector: sql.raw('c.embedding'), inSpace: (space: string) => sql`coalesce(c.embedding_space, ${BASE_SPACE}::uuid) = ${space}::uuid` },
  { vector: sql.raw('c.embedding_next'), inSpace: (space: string) => sql`c.embedding_next_space = ${space}::uuid` },
] as const;

type Passage = { reeId: string; content: string; title: string; similarity: number };

/** Which of Discover's indexes the search can read (lib/infra/search-indexes.ts): the passages' binary pair, or none; the profiles' binary one, or their own. */
export interface SearchIndexes {
  passages: 'bit' | null;
  profiles: 'bit' | null;
}

/* As of at most EXPLORE_INDEX_CHECK_MS ago (per server instance). */
let indexCheck: { at: number; ready: Promise<SearchIndexes> } | null = null;

/** The search indexes that exist and are valid; none while they are missing, invalid or being built, or when the check fails. */
export async function searchIndexes(now = Date.now()): Promise<SearchIndexes> {
  if (indexCheck && now - indexCheck.at < EXPLORE_INDEX_CHECK_MS) return indexCheck.ready;
  const ready = db()
    .execute<{ name: string }>(
      sql`select c.relname as name from pg_index i join pg_class c on c.oid = i.indexrelid
        where c.relnamespace = 'public'::regnamespace and i.indisvalid and i.indisready
          and c.relname in (${sql.join(SEARCH_INDEXES.map((index) => sql`${index.name}`), sql`, `)})`,
    )
    .then(({ rows }): SearchIndexes => {
      const valid = new Set(rows.map((row) => row.name));
      const all = (group: SearchIndexGroup) => SEARCH_INDEXES.filter((index) => index.group === group).every((index) => valid.has(index.name));
      return { passages: all('passage-bit') ? 'bit' : null, profiles: all('profile-bit') ? 'bit' : null };
    })
    .catch((): SearchIndexes => ({ passages: null, profiles: null }));
  indexCheck = { at: now, ready };
  return ready;
}

/** Whether a pair of passage indexes is valid (`searchIndexes`). */
export async function searchIndexesReady(now = Date.now()): Promise<boolean> {
  return (await searchIndexes(now)).passages !== null;
}

/* The same for the chunk_bit backfill's mark. */
let bitsCheck: { at: number; ready: Promise<boolean> } | null = null;

/**
 * Whether every chunk vector slot has its binary copy in `chunk_bit`: the
 * mark `db:cutover -- chunk-bits` sets once it has filled the rows stored
 * before 0079 (lib/infra/chunk-bits.ts); the trigger keeps every later
 * write's. False while unmarked and when the check fails.
 */
export async function chunkBitsReady(now = Date.now()): Promise<boolean> {
  if (bitsCheck && now - bitsCheck.at < EXPLORE_INDEX_CHECK_MS) return bitsCheck.ready;
  const ready = db()
    .execute<{ done: boolean }>(sql`select completed_at is not null as done from ${schema.chunkBitBackfill}`)
    .then(({ rows }) => rows[0]?.done === true)
    .catch(() => false);
  bitsCheck = { at: now, ready };
  return ready;
}

/** Forgets the last index and chunk_bit checks (tests, and right after building the indexes in-process). */
export function forgetSearchIndexCheck(): void {
  indexCheck = null;
  bitsCheck = null;
}

/**
 * The nearest answerable passages of `rees` to the question, nearest first,
 * at most `limit`.
 *
 * First through each vector slot's HNSW index (lib/infra/search-indexes.ts),
 * on binary-quantized copies, with an iterative scan so the filter still
 * fills the list; the similarity is then computed again on the stored
 * vectors of the rows found, and the nearest `limit` of them kept. Each leg
 * reads more rows than it keeps: a relaxed-order scan's first rows are only
 * roughly its nearest, and a binary copy's distance (bits that differ) only
 * roughly the stored vectors' -- twice `limit` (at least
 * EXPLORE_PASSAGE_CANDIDATES), which on production vectors found the same
 * 50 passages as an exact scan. Only those rows' vectors and texts are
 * read -- not, as an exact scan does, every passage of every candidate
 * (some 50,000 vectors of 6 KB, three times each, per search). The planner cannot tell how many
 * passages the space tag keeps, so it is told to skip the sort-everything
 * plan (`enable_sort`, `jit` off for the statement).
 *
 * Rees with at most EXPLORE_EXACT_PASSAGES passages between them skip the
 * index altogether (`fewPassages`): the index holds every Ree's passages,
 * so for one Ree's (a named Ree, a follow-up's Rees) the iterative scan read
 * its EXPLORE_PASSAGE_SCAN_MAX entries, found none and fell back to the
 * exact scan anyway -- seconds on a cold cache, ten in production. So does
 * the search while either index is missing or invalid (not built yet, or
 * being built): without the index, the "indexed" statement would sort every
 * candidate passage anyway. And an index scan gives up after
 * EXPLORE_PASSAGE_SCAN_MAX entries; when that leaves the list short, `rees`
 * hold few passages near the question, and the search answers as for few
 * passages. Likewise when the index search fails.
 *
 * Without the index, once `chunkBitsReady`, the passages are ranked by their
 * `chunk_bit` rows (`bitPassageSearch`), and only the nearest few have
 * their stored vectors read; the exact scan, which reads every candidate
 * passage's vector, answers only until then, or when that ranking fails.
 * There is no other index to fall back on: the half-precision pair before
 * the binary one is retired (RETIRED_SEARCH_INDEXES), and the `chunk_bit`
 * ranking or the exact scan is what the search did while the binary pair
 * was being built.
 */
export async function nearestPassages(vector: QuestionVector, rees: readonly string[], limit: number): Promise<Passage[]> {
  if (!rees.length || limit < 1) return [];
  const [index, bits] = await Promise.all([searchIndexes().then((indexes) => indexes.passages), chunkBitsReady()]);
  const search = passageSearch(vector, rees, limit);
  const toPassages = (rows: Passage[]) => nearestFirst(rows, limit);
  const indexed = index && !(await fewPassages(rees))
    ? await db()
        .transaction(async (tx) => {
          await tx.execute(search.settings);
          const { rows } = await tx.execute<Passage>(search.indexed);
          return toPassages(rows);
        })
        .catch((error: unknown) => {
          /* Say, but answer: the search below is the one before the indexes. */
          console.error(`explore: index search failed, searching without it (${error instanceof Error ? error.message : String(error)})`);
          return [];
        })
    : [];
  if (indexed.length >= limit) return indexed;
  if (bits) {
    const ranked = await db()
      .execute<Passage>(bitPassageSearch(vector, rees, limit))
      .then(({ rows }) => toPassages(rows))
      .catch((error: unknown) => {
        console.error(`explore: chunk_bit ranking failed, scanning exactly (${error instanceof Error ? error.message : String(error)})`);
        return null;
      });
    if (ranked) return ranked;
  }
  return exactPassages(vector, rees, limit);
}

function nearestFirst(rows: Passage[], limit: number): Passage[] {
  return rows
    .map((row) => ({ ...row, similarity: Number(row.similarity) }))
    .sort((x, y) => y.similarity - x.similarity)
    .slice(0, limit);
}

/** `nearestPassages`' exact scan alone: every candidate passage's stored vector. */
export async function exactPassages(vector: QuestionVector, rees: readonly string[], limit: number): Promise<Passage[]> {
  if (!rees.length || limit < 1) return [];
  const { rows } = await db().execute<Passage>(passageSearch(vector, rees, limit).exact);
  return nearestFirst(rows, limit);
}

/** Whether `rees` hold at most EXPLORE_EXACT_PASSAGES passages in all; counts no further than one past it (`chunk_ree_idx`). */
export async function fewPassages(rees: readonly string[]): Promise<boolean> {
  const { rows } = await db().execute<{ n: number }>(
    sql`select count(*)::int as n from (select 1 from ${schema.chunk} c
      where c.ree_id in (${sql.join(rees.map((id) => sql`${id}::uuid`), sql`, `)}) limit ${EXPLORE_EXACT_PASSAGES + 1}) few`,
  );
  return Number(rows[0]?.n ?? 0) <= EXPLORE_EXACT_PASSAGES;
}

/** `nearestPassages`' statements: the transaction's settings, the search through the binary pair of indexes (one leg per slot), and the exact scan. Exported for the plan test. */
export function passageSearch(vector: QuestionVector, rees: readonly string[], limit: number): { settings: SQL; indexed: SQL; exact: SQL } {
  const literal = `[${vector.vector.join(',')}]`;
  const bits = sql.raw(`bit(${EMBEDDING_DIMENSIONS})`);
  const order = (column: SQL) => sql`binary_quantize(${column})::${bits} <~> binary_quantize(${literal}::vector)::${bits}`;
  const take = Math.max(2 * limit, EXPLORE_PASSAGE_CANDIDATES);
  const inRees = sql`c.ree_id in (${sql.join(rees.map((id) => sql`${id}::uuid`), sql`, `)})`;
  /* `answerable()` (retrieval.ts) under the alias `k`. */
  const ready = sql`k.status = 'ready' and k.enabled and k.deleted_at is null`;
  const stored = chunkVector(vector.space, 'c');
  const columns = sql`c.ree_id as "reeId", c.content, k.title, 1 - (${stored} <=> ${literal}::vector) as similarity`;
  const legs = SLOTS.map(
    (slot) => sql`(select ${columns} from ${schema.chunk} c join ${schema.knowledge} k on k.id = c.knowledge_id
      where ${inRees} and ${ready} and ${slot.vector} is not null and ${slot.inSpace(vector.space)}
      order by ${order(slot.vector)}
      limit ${take})`,
  );
  return {
    settings: sql`select
      set_config('hnsw.ef_search', ${String(EXPLORE_PASSAGE_EF_SEARCH)}, true),
      set_config('hnsw.iterative_scan', 'relaxed_order', true),
      set_config('hnsw.max_scan_tuples', ${String(EXPLORE_PASSAGE_SCAN_MAX)}, true),
      set_config('enable_sort', 'off', true),
      set_config('jit', 'off', true)`,
    indexed: sql.join(legs, sql` union all `),
    exact: sql`
      select ${columns} from ${schema.chunk} c join ${schema.knowledge} k on k.id = c.knowledge_id
      where ${inRees} and ${ready} and ${stored} is not null
      order by (${stored} <=> ${literal}::vector) + 0
      limit ${limit}`,
  };
}

/**
 * One Ree's nearest answerable passage to the question (none when it has
 * none in the question's space), once `chunkBitsReady`: its passages'
 * binary copies are ranked by bits that differ and only the nearest
 * EXPLORE_OWN_BIT_CANDIDATES have their stored vectors read, the nearest of
 * those kept. An exact scan reads every passage's 6 KB vector, out of line,
 * one random read each on a cold cache -- 2 to 4 s in production for a Ree
 * of one to three thousand passages; this reads the Ree's rows of
 * `chunk_bit` (some 30 to a page) and 100 vectors.
 */
export async function nearestOwnPassage(vector: QuestionVector, ree: string): Promise<Passage[]> {
  const { rows } = await db().execute<Passage>(ownPassageSearch(vector, ree));
  return rows.map((row) => ({ ...row, similarity: Number(row.similarity) }));
}

/** `nearestOwnPassage`'s statement (`bitPassageSearch` for one Ree's one passage), exported for the plan test. */
export function ownPassageSearch(vector: QuestionVector, ree: string): SQL {
  return bitPassageSearch(vector, [ree], 1);
}

/**
 * The nearest `limit` answerable passages of `rees` by their `chunk_bit`
 * rows: the rows in the question's space of answerable sources (`k`, as
 * `answerable()` in retrieval.ts) ranked by bits that differ, and the
 * nearest few re-ranked by their stored vectors. The candidates are a
 * materialized CTE, so nothing from `chunk` -- above all its vectors, read
 * out of line, one random read each on a cold cache -- is read before the
 * cut. As many candidates as the index legs read for `limit`
 * (`passageSearch`, twice it), and at least EXPLORE_OWN_BIT_CANDIDATES,
 * which on production kept a named Ree's exact nearest passage for 434
 * questions of 435; these are ranked by every candidate's bits, not by an
 * HNSW graph's relaxed order, so no fewer of the nearest are among them.
 * Exported for the plan test.
 */
export function bitPassageSearch(vector: QuestionVector, rees: readonly string[], limit: number): SQL {
  const literal = `[${vector.vector.join(',')}]`;
  const bits = sql.raw(`bit(${EMBEDDING_DIMENSIONS})`);
  const stored = chunkVector(vector.space, 'c');
  const inRees = rees.length === 1 ? sql`b.ree_id = ${rees[0]}::uuid` : sql`b.ree_id in (${sql.join(rees.map((id) => sql`${id}::uuid`), sql`, `)})`;
  /* A passage with both slots in one space (never written so, but not ruled out) would be a candidate twice: once is enough. */
  return sql`with near as materialized (
      select b.chunk_id from ${schema.chunkBit} b join ${schema.knowledge} k on k.id = b.knowledge_id
      where ${inRees} and b.space = ${vector.space}::uuid and k.status = 'ready' and k.enabled and k.deleted_at is null
      order by b.bits <~> binary_quantize(${literal}::vector)::${bits}
      limit ${Math.max(2 * limit, EXPLORE_OWN_BIT_CANDIDATES)})
    select c.ree_id as "reeId", c.content, k.title, 1 - (${stored} <=> ${literal}::vector) as similarity
    from (select distinct chunk_id from near) n join ${schema.chunk} c on c.id = n.chunk_id join ${schema.knowledge} k on k.id = c.knowledge_id
    where ${stored} is not null
    order by (${stored} <=> ${literal}::vector) + 0
    limit ${limit}`;
}

/**
 * The two levels. With a category, the first level scans that slice of the
 * profile table exactly (`+ 0` keeps the planner off the global index, which
 * filters after it searches); otherwise an HNSW index answers, read a
 * batch at a time until enough Rees have turned up (`nearestProfiles`).
 * Both levels read only vectors in the question's embedding space; right
 * after a model switch, profiles not yet rebuilt in the new space drop out
 * of the first level until `rebuildProfiles` reaches them (reembed.ts).
 *
 * A query that names a Ree (`namedRees`) brings it into the candidates
 * whatever its profile's distance, scores it with its nearest passage even
 * when that passage is not among the 50 (`nearestOwnPassage` once
 * `chunk_bit` is filled, `nearestPassages` before), and adds the name boost: a bare
 * product name puts that product's Ree first, while a question that only
 * mentions one keeps ranking mostly by its passages.
 *
 * The profile search, the name lookup and each named Ree's own nearest
 * passage (`nearestPassages`) run side by side, the last as soon as the
 * names are known; then the 50. `explore` starts the name lookup while the
 * question is still being embedded and hands it in as `named`.
 */
export async function searchRees(input: {
  question: string;
  vector: QuestionVector;
  category?: ReeCategory | null;
  exclude?: readonly string[];
  limit?: number;
  named?: Promise<Map<string, number>>;
  timing?: Pick<Timing, 'measure'>;
}): Promise<SearchHit[]> {
  const database = db();
  const timing = input.timing ?? untimed;
  const exclude = (input.exclude ?? []).filter((id) => isUuid(id));
  const namesLookup = input.named ?? timing.measure('names', () => namedRees(input.question, { category: input.category, exclude }));
  /*
   * Each named Ree's nearest passage needs only the vector and the names, so
   * by its binary copies (or through the indexes) it starts now, beside the
   * profile search, instead of after it. With exact scans only (neither
   * ready yet), it waits for the 50 below and runs only for the named Rees
   * still missing. A failed binary ranking answers the old way.
   */
  const ownNearest1 = (id: string, bits: boolean) =>
    bits
      ? nearestOwnPassage(input.vector, id).catch((error: unknown) => {
          console.error(`explore: chunk_bit ranking failed, scanning exactly (${error instanceof Error ? error.message : String(error)})`);
          return exactPassages(input.vector, [id], 1);
        })
      : nearestPassages(input.vector, [id], 1);
  const ownNearestOf = (ids: string[], bits: boolean) => timing.measure('named-passages', () => Promise.all(ids.map((id) => ownNearest1(id, bits))));
  const early = Promise.all([searchIndexesReady(), chunkBitsReady(), namesLookup]).then(([indexed, bits, named]) =>
    indexed || bits ? ownNearestOf([...named.keys()], bits) : null,
  );
  /* Awaited below unless the profile search fails first; its own failure must not go unhandled then. */
  early.catch(() => {});
  const [firstLevel, named] = await Promise.all([
    timing.measure('profiles', () => nearestProfiles(input.vector, { category: input.category ?? null, exclude })),
    namesLookup,
  ]);
  const candidates = [...new Set([...firstLevel.map((row) => row.reeId), ...named.keys()])];
  if (candidates.length === 0) return [];

  /* The 50, and each named Ree's nearest passage, for a named Ree none of whose passages makes the 50. */
  const [passages, started] = await Promise.all([timing.measure('passages', () => nearestPassages(input.vector, candidates, EXPLORE_PASSAGES)), early]);
  const ownNearest = started ?? (await ownNearestOf([...named.keys()].filter((id) => !passages.some((passage) => passage.reeId === id)), false));

  const terms = searchTerms(input.question);
  const best = new Map<string, { similarity: number; coverage: number; content: string; title: string }>();
  for (const passage of passages) {
    const coverage = keywordCoverage(terms, passage.content);
    const current = best.get(passage.reeId);
    if (!current) best.set(passage.reeId, { similarity: passage.similarity, coverage, content: passage.content, title: passage.title });
    else current.coverage = Math.max(current.coverage, coverage);
  }
  for (const [passage] of ownNearest) {
    if (passage && !best.has(passage.reeId)) {
      best.set(passage.reeId, { similarity: passage.similarity, coverage: keywordCoverage(terms, passage.content), content: passage.content, title: passage.title });
    }
  }
  if (best.size === 0) return [];
  const meta = await timing.measure('quality', () => database
    .select({ id: schema.ree.id, rank: schema.ree.rank, role: schema.user.role })
    .from(schema.ree)
    .innerJoin(schema.user, eq(schema.user.id, schema.ree.ownerId))
    .where(inArray(schema.ree.id, [...best.keys()])));
  const hits: SearchHit[] = [];
  for (const row of meta) {
    const found = best.get(row.id)!;
    const boost = named.get(row.id) ?? 0;
    /* Being named is evidence enough that the Ree is about the query; it still needs a passage to answer from. */
    if (!boost && !hasEvidence({ bestSimilarity: found.similarity, bestCoverage: found.coverage, terms: terms.length })) continue;
    hits.push({ reeId: row.id, similarity: found.similarity, quality: row.rank.quality ?? NEUTRAL_QUALITY, role: row.role, excerpt: excerptOf(found.content, terms), title: found.title, boost });
  }
  return rankHits(hits, input.limit ?? EXPLORE_RESULTS);
}

/**
 * The first level: the EXPLORE_PROFILE_REES public Rees, not excluded,
 * whose profile is nearest, each with its best similarity, best first.
 *
 * Without a category, through an HNSW index, read a batch at a time through
 * a cursor until enough Rees have turned up. The rows come nearest first, so
 * a Ree's first row is its best and the Rees not yet seen are farther: the
 * statement this replaced read 320 rows (20 Rees × 16 vectors) whatever
 * the question, with a candidate list of 400, and on production's 40,000
 * profiles that touched some 3,400 pages of the full-precision index -- 4.4 s
 * when they were not cached. A Ree's vectors are spread over what it knows,
 * so its rows interleave with other Rees' and a few batches find 20.
 *
 * The binary-quantized index (lib/infra/search-indexes.ts) is a fifteenth
 * of that size and stays cached, but orders by bits that differ, a coarse
 * distance: it reads rows until twice the Rees wanted have turned up, scores
 * each Ree by the best stored-vector similarity among its rows read, and
 * keeps the best. (Each row's stored vector is read either way: Postgres
 * computes the ORDER BY expression of every row it returns.) Until it is
 * built, the full-precision index's own order is exact. Either way it stops
 * at the old 320 rows (more with Rees to exclude).
 *
 * With a category, its slice is scanned exactly, as before.
 */
export async function nearestProfiles(vector: QuestionVector, filter: { category: ReeCategory | null; exclude: readonly string[] }): Promise<{ reeId: string; similarity: number }[]> {
  const index = filter.category ? null : (await searchIndexes()).profiles;
  const search = profileSearch(vector, filter, index);
  if ('exact' in search) {
    const { rows } = await db().execute<{ reeId: string; similarity: number }>(search.exact);
    return rows.map((row) => ({ reeId: row.reeId, similarity: Number(row.similarity) }));
  }
  const excluded = new Set(filter.exclude);
  const wanted = index === 'bit' ? 2 * EXPLORE_PROFILE_REES : EXPLORE_PROFILE_REES;
  return db().transaction(async (tx) => {
    await tx.execute(search.settings);
    await tx.execute(sql`declare nearest_profiles no scroll cursor for ${search.stream}`);
    /* Each Ree's best similarity among its rows read. */
    const best = new Map<string, number>();
    let read = 0;
    let shown = new Set<string>();
    for (;;) {
      const { rows } = await tx.execute<{ reeId: string; distance: number }>(sql.raw(`fetch ${EXPLORE_PROFILE_BATCH} from nearest_profiles`));
      read += rows.length;
      for (const row of rows) {
        if (excluded.has(row.reeId)) continue;
        const similarity = 1 - Number(row.distance);
        if (similarity > (best.get(row.reeId) ?? -Infinity)) best.set(row.reeId, similarity);
      }
      const done = rows.length < EXPLORE_PROFILE_BATCH || read >= search.take;
      if (best.size < wanted && !done) continue;
      /* A Ree made private keeps its profile until it is rebuilt. */
      const { rows: visible } = await tx.execute<{ id: string }>(
        sql`select ${schema.ree.id} as id from ${schema.ree} where ${inArray(schema.ree.id, [...best.keys()])} and ${publicRee()}`,
      );
      shown = new Set(visible.map((row) => row.id));
      if (shown.size >= wanted || done) break;
    }
    return [...best]
      .filter(([reeId]) => shown.has(reeId))
      .map(([reeId, similarity]) => ({ reeId, similarity }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, EXPLORE_PROFILE_REES);
  });
}

/**
 * `nearestProfiles`' statements. Exported for the plan test.
 *
 * Without a category: the profile table alone, nearest first, for the
 * cursor; the Rees are looked up apart. With the join inside, the planner
 * never took the index; nor does it on the table alone unless told
 * (`enable_seqscan` off): each vector is stored out of line, so a
 * sequential scan looks like a few hundred pages and reads every profile's.
 * The iterative scan goes on past the first EXPLORE_EF_SEARCH candidates as
 * the cursor asks for more, and fills the batches when profiles of another
 * embedding space (right after a model switch) are filtered out.
 *
 * With a category, which can leave too few rows behind an index search: an
 * exact scan of that slice (`+ 0` keeps the planner off the index).
 */
export function profileSearch(
  vector: QuestionVector,
  filter: { category: ReeCategory | null; exclude: readonly string[] },
  index: 'bit' | null = 'bit',
): { exact: SQL } | { settings: SQL; stream: SQL; take: number } {
  const literal = `[${vector.vector.join(',')}]`;
  const p = schema.reeProfileVector;
  const distance = sql`${p.embedding} <=> ${literal}::vector`;
  const take = (EXPLORE_PROFILE_REES + filter.exclude.length) * PROFILE_MAX_VECTORS;
  if (filter.category) {
    const notExcluded = filter.exclude.length ? sql`and ${schema.ree.id} not in (${sql.join(filter.exclude.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
    return {
      exact: sql`select n.ree_id as "reeId", max(1 - n.distance) as similarity from (
          select ${p.reeId} as ree_id, ${distance} as distance from ${p} join ${schema.ree} on ${schema.ree.id} = ${p.reeId}
          where ${publicRee()} and ${profileInSpace(vector.space)} and ${schema.ree.category} = ${filter.category} ${notExcluded}
          order by (${distance}) + 0 limit ${take}) n
        group by n.ree_id order by similarity desc limit ${EXPLORE_PROFILE_REES}`,
    };
  }
  const bits = sql.raw(`bit(${EMBEDDING_DIMENSIONS})`);
  return {
    settings: sql`select
      set_config('hnsw.ef_search', ${String(EXPLORE_EF_SEARCH)}, true),
      set_config('hnsw.iterative_scan', 'strict_order', true),
      set_config('enable_seqscan', 'off', true)`,
    stream:
      index === 'bit'
        ? sql`select ${p.reeId} as "reeId", ${distance} as distance from ${p} where ${profileInSpace(vector.space)}
            order by binary_quantize(${p.embedding})::${bits} <~> binary_quantize(${literal}::vector)::${bits}`
        : sql`select ${p.reeId} as "reeId", ${distance} as distance from ${p} where ${profileInSpace(vector.space)} order by ${distance}`,
    take,
  };
}

/*
 * The question's vector, kept a few minutes per server instance: the same
 * words searched again (a shared link, back and forward, the next viewer)
 * skip the embedding call, the slowest step left. Only while the embedding
 * model and its space are still the active ones.
 */
const searchVectors = new Map<string, { at: number; vector: Promise<QuestionVector> }>();

/* `timing` gets the embedding's parts when this request makes the call (not on a kept vector). */
async function searchVector(question: string, timing: StepTimer = untimed, now = Date.now()): Promise<QuestionVector> {
  const kept = searchVectors.get(question);
  if (kept && now - kept.at < EXPLORE_VECTOR_CACHE_MS) {
    const [vector, endpoint] = await Promise.all([kept.vector, endpointFor('embedding')]);
    if (vector.model === endpoint.model && vector.space === spaceOf(endpoint)) return vector;
  }
  const vector = embedQuestion(question, { timing });
  searchVectors.delete(question);
  searchVectors.set(question, { at: now, vector });
  vector.catch(() => {
    if (searchVectors.get(question)?.vector === vector) searchVectors.delete(question);
  });
  /* Oldest first in a Map: past the limit, the oldest go. */
  for (const key of searchVectors.keys()) {
    if (searchVectors.size <= EXPLORE_VECTOR_CACHE_SIZE) break;
    searchVectors.delete(key);
  }
  return vector;
}

/* --------------------------------------------------------------- the page */

export interface ExploreResult {
  mode: 'search' | 'browse';
  items: ReeCard[];
  /** Every Ree the list holds, not only this batch. */
  total: number;
  /** Where the next batch starts; null at the end of the list. */
  nextCursor: string | null;
}

/** Thrown for a `cursor` that is not one this list handed out. */
export class ExploreCursorError extends Error {
  constructor() {
    super('invalid_cursor');
  }
}

const activity = sql<number>`coalesce((${schema.ree.rank} ->> 'activity30')::int, 0)`;
/* Materialised hourly by `/api/cron/rank`: ordering by the live count aggregated every message of every public Ree per request. */
const answersRanked = sql<number>`coalesce((${schema.ree.rank} ->> 'answersAll')::int, 0)`;
const roleOrder = sql<number>`case ${schema.user.role} when 'official' then 2 when 'verified' then 1 else 0 end`;
/* Pinned first, lower `pin_order` first (negated, so it sorts descending with the rest); every unpinned Ree ties below them all. */
const pinKey = sql<number>`(-coalesce(${schema.ree.pinOrder}, 1000))`;
/* Microseconds, as stored: a JS Date would round them away and the next batch could repeat or skip a Ree created in the same millisecond. */
const createdKey = sql<string>`to_char(${schema.ree.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * Each order's key, every part descending (the lowest fee as the highest
 * negated fee) so one row comparison finds where a batch ended: the leading
 * integers (`EXPLORE_KEY_PARTS`), then the creation time, then the id.
 * Only "推荐优先" puts pinned Rees first; the other two are plain sorts.
 */
const browseKeys: Record<ExploreSort, SQL[]> = {
  active: [pinKey, activity, roleOrder],
  answers: [answersRanked, roleOrder],
  free: [sql`(-${schema.ree.queryFee})`, roleOrder, activity],
};

function keyColumns(sort: ExploreSort): SQL[] {
  return [...browseKeys[sort], sql`${schema.ree.createdAt}`, sql`${schema.ree.id}`];
}

/** Rows strictly after the key a batch ended on. */
function afterKey(sort: ExploreSort, key: ExploreKey): SQL {
  const ints = browseKeys[sort].length;
  const values = key.map((part, at) => (at < ints ? sql`${part}::int` : at === ints ? sql`${part}::timestamptz` : sql`${part}::uuid`));
  return sql`(${sql.join(keyColumns(sort), sql`, `)}) < (${sql.join(values, sql`, `)})`;
}

/**
 * `/explore` and `GET /api/explore`. A question: the two-level search's top
 * 10 (only the Rees it names, by name or tag, when the question cannot be
 * embedded), re-sorted when "回答最多" or "查询费最低" is chosen (prototype), all in
 * the first batch, never pinned. No question: public Rees, under "推荐优先"
 * the pinned ones first, then the most active in 30 days, the role only
 * breaking ties (8.2, "explore 排序"), a batch at a time after
 * the previous batch's key, so a list that changes while it scrolls neither
 * repeats nor shifts a card.
 */
export async function explore(
  query: ExploreQuery,
  batch: ExploreBatch,
  { timing = untimed, offset = 0 }: {
    timing?: StepTimer;
    /** Browsing without a cursor: Rees to skip first (`/explore?page=N`, a numbered page of the same order). */
    offset?: number;
  } = {},
): Promise<ExploreResult> {
  if (query.q) {
    if (batch.cursor) return { mode: 'search', items: [], total: 0, nextCursor: null };
    /* The names need no vector: they are looked up while the question is embedded. */
    const named = timing.measure('names', () => namedRees(query.q, { category: query.category, exclude: [] }));
    /* Awaited inside searchRees; if the embedding fails first, its own failure must not go unhandled. */
    named.catch(() => {});
    const vector = await timing.measure('embed', () => searchVector(query.q, timing)).catch((error: unknown) => {
      console.error(`explore: embedding the question failed, matching names only (${error instanceof Error ? error.message : String(error)})`);
      return null;
    });
    /* Without a vector (the embedding model down or too slow), the Rees the question names, strongest first; none is the empty result. */
    const hits = vector ? await searchRees({ question: query.q, vector, category: query.category, named, timing }) : [];
    const ids = vector ? hits.map((hit) => hit.reeId) : [...(await named).keys()].slice(0, EXPLORE_RESULTS);
    let cards = await timing.measure('cards', () => reeCards(ids, new Map(hits.map((hit) => [hit.reeId, hit.excerpt]))));
    if (query.sort === 'answers') cards = [...cards].sort((a, b) => b.answers - a.answers);
    if (query.sort === 'free') cards = [...cards].sort((a, b) => a.queryFee - b.queryFee);
    return { mode: 'search', items: cards, total: cards.length, nextCursor: null };
  }
  const key = batch.cursor ? decodeExploreCursor(query.sort, batch.cursor) : null;
  if (batch.cursor && !key) throw new ExploreCursorError();
  const where = and(publicRee(), query.category ? eq(schema.ree.category, query.category) : undefined);
  const [{ total } = { total: 0 }] = await db()
    .select({ total: sql<number>`count(*)::int` })
    .from(schema.ree)
    .where(where);
  const keys = browseKeys[query.sort];
  const rows = await db()
    .select({ ...cardColumns, key: sql<ExploreKey>`json_build_array(${sql.join([...keys, createdKey, sql`${schema.ree.id}`], sql`, `)})` })
    .from(schema.ree)
    .innerJoin(schema.user, eq(schema.user.id, schema.ree.ownerId))
    .where(and(where, key ? afterKey(query.sort, key) : undefined))
    .orderBy(...keyColumns(query.sort).map((column) => desc(column)))
    .limit(batch.size + 1)
    .offset(key ? 0 : Math.max(0, offset));
  const more = rows.length > batch.size;
  const page = rows.slice(0, batch.size);
  const last = page.at(-1);
  const cards = page.map(({ key: _key, ...row }) => toCard(row));
  return {
    mode: 'browse',
    items: cards,
    total,
    nextCursor: more && last ? encodeExploreCursor(query.sort, last.key) : null,
  };
}

/**
 * Discover's default order, pinned Rees first, then the most active, then the
 * newest. The home page's examples pass `officialOnly`: only Rees made by
 * official accounts, never a fallback to anyone else's.
 */
export async function activeRees(limit: number, { officialOnly = false }: { officialOnly?: boolean } = {}): Promise<ReeCard[]> {
  const rows = await cardQuery()
    .where(and(publicRee(), officialOnly ? eq(schema.user.role, 'official') : undefined))
    .orderBy(...keyColumns('active').map((column) => desc(column)))
    .limit(limit);
  return rows.map((row) => toCard(row));
}

/* ----------------------------------------------------------- rate limits */

export { clearRateBuckets, hitRateBucket } from '@/lib/services/rate-limit';

/**
 * One free search against the IP's and the account's one-minute limits:
 * `EXPLORE_RATE_LIMIT` until the console sets the `exploreQuestions`
 * ceiling, which then applies to both.
 */
export async function allowSearch(keys: { ip: string | null; userId: string | null }, now = new Date()): Promise<boolean> {
  const checks: [string, number][] = [];
  const set = await effectiveCeiling('exploreQuestions');
  const overridden = set !== EXPLORE_RATE_LIMIT.perUser;
  if (keys.ip) checks.push([`explore:ip:${keys.ip}`, overridden ? set : EXPLORE_RATE_LIMIT.perIp]);
  if (keys.userId) checks.push([`explore:user:${keys.userId}`, set]);
  let allowed = true;
  for (const [key, limit] of checks) {
    if (!(await hitRateBucket(key, limit, EXPLORE_RATE_LIMIT.windowSeconds, now))) allowed = false;
  }
  return allowed;
}
