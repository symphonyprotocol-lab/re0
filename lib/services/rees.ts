/**
 * Rees: the owner's list, the setup draft, creation from the draft, settings
 * and soft deletion (rebuild-proposal.md 3, 8.2).
 */
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { REE_COVER_MAX_BYTES, REE_PAGE_SIZES } from '@/lib/constants';
import { clampPage, likePattern, type ListResult, isUuid } from '@/lib/domain/list';
import { positiveRate } from '@/lib/domain/explore';
import type { VisitorAskSettings } from '@/lib/domain/visitor-ask';
import type { ProductSheet, ShareStyle } from '@/lib/domain/share-style';
import {
  coerceDraft,
  isAvatarPath,
  isReeCoverPath,
  newReeDraft,
  randomSlug,
  REE_BATCH_MAX,
  reeValues,
  validateReeFields,
  type ReeDraft,
  type ReeFieldError,
  type ReeFields,
  type VisibilityPlan,
  visibilityPlan,
} from '@/lib/domain/ree';
import { blobSize } from '@/lib/infra/blob';
import { db, schema, type Executor, type Tx } from '@/lib/infra/db';
import { settleBan } from '@/lib/services/bounty-bans';
import { reeBountyMarkSql, type ReeBountyMark } from '@/lib/services/my-bounties';
import { guardKeepPublic, settleGoneRee, type KeepPublicMode } from '@/lib/services/bounty-keep-public';
import { votesByOthers } from '@/lib/services/ree-feedback';
import { grantTaskReward } from '@/lib/services/task-rewards';
import { tellFollowersOfRee } from '@/lib/services/post-follows';
import { noteReeChange } from '@/lib/services/ree-indexing';

export type Ree = typeof schema.ree.$inferSelect;

/** A Ree this user may ask: their own, or public and not taken down; never a deleted one (3). */
export function usableBy(userId: string): SQL {
  return and(
    isNull(schema.ree.deletedAt),
    or(eq(schema.ree.ownerId, userId), and(eq(schema.ree.isPublic, true), eq(schema.ree.isPublished, true), isNull(schema.ree.moderatedAt))),
  )!;
}

export const REE_VISIBILITIES = ['all', 'public', 'private', 'published', 'unpublished'] as const;
export const REE_SORTS = [
  'default',
  'name_asc',
  'name_desc',
  'sources_desc',
  'sources_asc',
  'answers_desc',
  'answers_asc',
] as const;
export type ReeVisibility = (typeof REE_VISIBILITIES)[number];
export type ReeSort = (typeof REE_SORTS)[number];

export interface ReeListItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  avatarBlob: string | null;
  coverBlob: string | null;
  color: string;
  category: string;
  tags: string[];
  isPublic: boolean;
  isPublished: boolean;
  /** Taken down by an administrator: shown as "已下架" and never made public by the owner (2.5). */
  moderatedAt: Date | null;
  /** The owner's part of one answer; the asker pays `QUERY_BASE_FEE` on top. */
  queryFee: number;
  sources: number;
  readySources: number;
  answers: number;
  positiveRate: number | null;
  createdAt: Date;
  /** In a bounty, or a winner (docs/design/bounties.md §7.2); null for neither. */
  bounty: ReeBountyMark | null;
}

/**
 * Per-Ree counts, as SQL expressions: sources (any status, trash excluded),
 * ready sources (enabled ones only: a paused source is not ready, prototype
 * workspace.js `sourceSummary`), successful answers. An answer is a
 * `query_base` settlement in the ledger, one per answering Ree per question,
 * or an `anonymous_answer` row --
 * the same sources as the statistics (statistics.ts `answerCounts`), so
 * the count outlives whatever the answer was written in. The outer column is written
 * out qualified: drizzle renders a column inside a select list unqualified,
 * and a bare "id" would bind to the subquery's own table.
 */
const reeId = sql.raw('"ree"."id"');
const sourcesCount = sql<number>`(select count(*)::int from ${schema.knowledge} k where k.ree_id = ${reeId} and k.deleted_at is null)`;
const readyCount = sql<number>`(select count(*)::int from ${schema.knowledge} k where k.ree_id = ${reeId} and k.deleted_at is null and k.enabled and k.status = 'ready')`;
const answersCount = sql<number>`((select count(distinct ce.ref_id)::int from ${schema.creditEntry} ce where ce.ree_id = ${reeId} and ce.reason = 'query_base')
  + (select count(*)::int from ${schema.anonymousAnswer} aa where aa.ree_id = ${reeId}))`;

function ownedLive(ownerId: string): SQL {
  return and(eq(schema.ree.ownerId, ownerId), isNull(schema.ree.deletedAt))!;
}

/** The owner's live Rees matching the search and the visibility filter. */
function listWhere(ownerId: string, query: { q: string; visibility: ReeVisibility }): SQL {
  const conditions: SQL[] = [ownedLive(ownerId)];
  if (query.visibility === 'public') conditions.push(eq(schema.ree.isPublic, true));
  if (query.visibility === 'private') conditions.push(eq(schema.ree.isPublic, false));
  if (query.visibility === 'published') conditions.push(eq(schema.ree.isPublished, true));
  if (query.visibility === 'unpublished') conditions.push(eq(schema.ree.isPublished, false));
  if (query.q) {
    const pattern = likePattern(query.q);
    conditions.push(
      or(
        ilike(schema.ree.name, pattern),
        ilike(schema.ree.description, pattern),
        sql`exists (select 1 from unnest(${schema.ree.tags}) tag where tag ilike ${pattern})`,
      )!,
    );
  }
  return and(...conditions)!;
}

export async function listRees(
  ownerId: string,
  query: { q: string; visibility: ReeVisibility; sort: ReeSort; size: number; page: number },
): Promise<ListResult<ReeListItem>> {
  const where = listWhere(ownerId, query);
  const database = db();
  const [{ total } = { total: 0 }] = await database
    .select({ total: sql<number>`count(*)::int` })
    .from(schema.ree)
    .where(where);
  const size = (REE_PAGE_SIZES as readonly number[]).includes(query.size) ? query.size : REE_PAGE_SIZES[0];
  const page = clampPage(query.page, total, size);
  const name = sql`lower(${schema.ree.name})`;
  const order = {
    default: [desc(schema.ree.createdAt)],
    name_asc: [asc(name), asc(schema.ree.createdAt)],
    name_desc: [desc(name), asc(schema.ree.createdAt)],
    sources_desc: [desc(sourcesCount), desc(schema.ree.createdAt)],
    sources_asc: [asc(sourcesCount), desc(schema.ree.createdAt)],
    answers_desc: [desc(answersCount), desc(schema.ree.createdAt)],
    answers_asc: [asc(answersCount), desc(schema.ree.createdAt)],
  }[query.sort];
  const items = await database
    .select({
      id: schema.ree.id,
      name: schema.ree.name,
      slug: schema.ree.slug,
      description: schema.ree.description,
      avatarBlob: schema.ree.avatarBlob,
      coverBlob: schema.ree.coverBlob,
      color: schema.ree.color,
      category: schema.ree.category,
      tags: schema.ree.tags,
      isPublic: schema.ree.isPublic,
      isPublished: schema.ree.isPublished,
      moderatedAt: schema.ree.moderatedAt,
      queryFee: schema.ree.queryFee,
      sources: sourcesCount,
      readySources: readyCount,
      answers: answersCount,
      up: votesByOthers('up'),
      down: votesByOthers('down'),
      createdAt: schema.ree.createdAt,
      bounty: reeBountyMarkSql(),
    })
    .from(schema.ree)
    .where(where)
    .orderBy(...order)
    .limit(size)
    .offset((page - 1) * size);
  return {
    items: items.map(({ up, down, ...ree }) => ({ ...ree, positiveRate: positiveRate(up, down) })),
    total,
    page,
    size,
  };
}

/** Whole-collection figures for the page header and the dashboard; they ignore search and paging. */
export async function reeTotals(ownerId: string) {
  const [row] = await db()
    .select({
      rees: sql<number>`count(*)::int`,
      public: sql<number>`count(*) filter (where ${schema.ree.isPublished})::int`,
      sources: sql<number>`coalesce(sum(${sourcesCount}), 0)::int`,
      readySources: sql<number>`coalesce(sum(${readyCount}), 0)::int`,
      answers: sql<number>`coalesce(sum(${answersCount}), 0)::int`,
    })
    .from(schema.ree)
    .where(ownedLive(ownerId));
  const totals = row ?? { rees: 0, public: 0, sources: 0, readySources: 0, answers: 0 };
  return { ...totals, private: totals.rees - totals.public };
}

/** Live sources of one Ree, any status, trash excluded: the knowledge tab's count and the settings summary. */
export async function reeSourceCount(id: string): Promise<number> {
  const [row] = await db()
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.reeId, id), isNull(schema.knowledge.deletedAt)));
  return row?.count ?? 0;
}

export interface ReeSelectionItem {
  id: string;
  name: string;
  isPublic: boolean;
  moderated: boolean;
}

/**
 * "选中全部 N 个结果": every Ree the list's search and filter match (sort and
 * paging do not matter), with what the batch review needs, at most
 * `REE_BATCH_MAX`.
 */
export async function reeSelection(ownerId: string, query: { q: string; visibility: ReeVisibility }): Promise<ReeSelectionItem[]> {
  return db()
    .select({
      id: schema.ree.id,
      name: schema.ree.name,
      isPublic: schema.ree.isPublic,
      moderated: sql<boolean>`(${schema.ree.moderatedAt} is not null)`,
    })
    .from(schema.ree)
    .where(listWhere(ownerId, query))
    .orderBy(desc(schema.ree.createdAt))
    .limit(REE_BATCH_MAX);
}

/** Just the number of live Rees, for the sidebar on every page. */
export async function reeCount(ownerId: string): Promise<number> {
  const [row] = await db().select({ count: sql<number>`count(*)::int` }).from(schema.ree).where(ownedLive(ownerId));
  return row?.count ?? 0;
}

/** The owner's live Ree, or null for anyone else's, a deleted one, or a malformed id. */
export async function ownedRee(executor: Executor, ownerId: string, id: string): Promise<Ree | null> {
  if (!isUuid(id)) return null;
  const [row] = await executor
    .select()
    .from(schema.ree)
    .where(and(eq(schema.ree.id, id), ownedLive(ownerId)))
    .limit(1);
  return row ?? null;
}

/* ------------------------------------------------------------------- draft */

export async function getDraft(userId: string): Promise<ReeDraft | null> {
  const [row] = await db().select({ draft: schema.user.reeDraft }).from(schema.user).where(eq(schema.user.id, userId));
  return row?.draft ? coerceDraft(row.draft) : null;
}

export async function saveDraft(userId: string, input: unknown): Promise<ReeDraft> {
  const draft = coerceDraft(input);
  await db().update(schema.user).set({ reeDraft: draft }).where(eq(schema.user.id, userId));
  return draft;
}

export async function clearDraft(userId: string): Promise<ReeDraft> {
  await db().update(schema.user).set({ reeDraft: null }).where(eq(schema.user.id, userId));
  return newReeDraft();
}

function draftFields(draft: ReeDraft): ReeFields & { isPublic: boolean; color: unknown } {
  return {
    name: draft.name,
    description: draft.description,
    category: draft.category,
    tags: draft.tags,
    systemPrompt: draft.systemPrompt,
    sampleQuestions: draft.sampleQuestions,
    queryFee: draft.queryFee,
    isPublic: draft.isPublic,
    color: draft.color,
  };
}

export class ReeInputError extends Error {
  constructor(
    readonly field: ReeFieldError | 'invalid_cover',
    readonly step: number,
  ) {
    super(field);
    this.name = 'ReeInputError';
  }
}

async function insertRee(tx: Tx, ownerId: string, values: ReturnType<typeof reeValues>, avatarBlob: string | null): Promise<Ree> {
  /* A slug clash is one in 36^8; retry rather than check first. */
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const slug = randomSlug();
    const [clash] = await tx.select({ id: schema.ree.id }).from(schema.ree).where(eq(schema.ree.slug, slug)).limit(1);
    if (clash) continue;
    const [row] = await tx
      .insert(schema.ree)
      .values({ ownerId, slug, avatarBlob, ...values })
      .returning();
    return row!;
  }
  throw new Error('could not find a free slug');
}

/** The wizard's final confirmation creates the Ree and clears its draft. */
export async function createReeFromDraft(ownerId: string): Promise<{ ree: Ree }> {
  const draft = await getDraft(ownerId);
  if (!draft) throw new ReeInputError('name', 1);
  return createRee(ownerId, { ...draftFields(draft), avatarBlob: draft.avatarBlob }, { clearDraft: true });
}

/**
 * A Ree from the three steps' fields, validated as the wizard's last step
 * validates them: what the wizard creates from its draft, and what MCP's
 * `create_ree` creates without touching the draft the owner may have open
 * on the web. Private and unpublished unless `isPublic`; publishing is a
 * step of its own (`setReePublished`).
 */
export async function createRee(
  ownerId: string,
  fields: ReeFields & { isPublic: boolean; color: unknown; avatarBlob?: string | null },
  options: { clearDraft?: boolean; onCreated?: (tx: Tx, ree: Ree) => Promise<void> } = {},
): Promise<{ ree: Ree }> {
  const invalid = validateReeFields(fields, 3);
  if (invalid) throw new ReeInputError(invalid.error, invalid.step);
  return db().transaction(async (tx) => {
    const avatar = isAvatarPath(fields.avatarBlob, ownerId) ? fields.avatarBlob : null;
    const ree = await insertRee(tx, ownerId, reeValues(fields), avatar);
    if (options.clearDraft) await tx.update(schema.user).set({ reeDraft: null }).where(eq(schema.user.id, ownerId));
    /* The console's 新建 Ree writes its audit record here, so the Ree and its record land together. */
    await options.onCreated?.(tx, ree);
    return { ree };
  });
}

/**
 * A bounty winner's keep-public period (docs/design/bounties.md §11.3):
 * going private, unpublishing or deleting it inside the period is refused
 * (`KeepPublicError`) unless `keepPublic` is `confirm`, which bars the
 * account from bounties; MCP never confirms (O11).
 */
async function afterBan(userId: string | null): Promise<void> {
  if (userId) await settleBan(userId);
}

/**
 * Publication through a visibility change: still published only while public
 * and not taken down, and its publish date goes with it -- kept while it
 * stays published, cleared once it is not.
 */
function publicationIf(isPublic: boolean) {
  const stillPublished = sql<boolean>`(${isPublic} and "ree"."is_published" and "ree"."moderated_at" is null)`;
  return { isPublished: stillPublished, publishedAt: sql<Date | null>`case when ${stillPublished} then "ree"."published_at" end` };
}

export async function updateRee(
  ownerId: string,
  id: string,
  fields: ReeFields & { isPublic: boolean; color: unknown; avatarBlob: string | null; coverBlob?: string | null; publicQaEnabled?: boolean; answersPosts?: boolean | null; visitorAskSettings?: VisitorAskSettings; shareStyle?: ShareStyle; productSheet?: Partial<ProductSheet> },
  keepPublic: KeepPublicMode = 'refuse',
): Promise<Ree | null> {
  const invalid = validateReeFields(fields, 3);
  if (invalid) throw new ReeInputError(invalid.error, invalid.step);
  /* Only the owner's own upload, in the exact shape `/api/upload-token` writes; anything else clears it. */
  const avatarBlob = isAvatarPath(fields.avatarBlob, ownerId) ? fields.avatarBlob : null;
  const { coverBlob } = fields;
  if (coverBlob !== undefined && coverBlob !== null) {
    if (!isReeCoverPath(coverBlob, id.toLowerCase())) throw new ReeInputError('invalid_cover', 1);
    if (!(await ownedRee(db(), ownerId, id))) return null;
    const size = await blobSize(coverBlob);
    if (!size || size > REE_COVER_MAX_BYTES) throw new ReeInputError('invalid_cover', 1);
  }
  let banned: string | null = null;
  let before: Ree | null = null;
  const saved = await db().transaction(async (tx) => {
    const [current] = await tx.select().from(schema.ree).where(and(eq(schema.ree.id, id), ownedLive(ownerId))).for('update');
    if (!current) return null;
    if (!fields.isPublic) banned = await guardKeepPublic(tx, current, keepPublic, new Date());
    const [row] = await tx
      .update(schema.ree)
      /* A Ree an administrator took down stays private until it is restored (2.5). */
      .set({ ...reeValues(fields), isPublic: sql`(${fields.isPublic} and "ree"."moderated_at" is null)`, ...publicationIf(fields.isPublic), avatarBlob, coverBlob, ...(fields.publicQaEnabled === undefined ? {} : { publicQaEnabled: fields.publicQaEnabled }), ...(typeof fields.answersPosts === 'boolean' ? { answersPosts: fields.answersPosts } : {}), ...(fields.visitorAskSettings ? { visitorAsks: fields.visitorAskSettings.enabled, visitorAsksPerVisitor: fields.visitorAskSettings.perVisitor, visitorAsksPerDay: fields.visitorAskSettings.perDay } : {}), ...(fields.shareStyle ? { shareStyle: fields.shareStyle } : {}), ...(fields.productSheet ? { productSheet: fields.productSheet } : {}), updatedAt: new Date() })
      .where(and(eq(schema.ree.id, id), ownedLive(ownerId)))
      .returning();
    /* Private now: out of discovery (8.2). Public: its answers may be the first some followers can read (有答案时通知我). */
    if (row && !row.isPublished) await hide(tx, row.id);
    else if (row) await tellFollowersOfRee(tx, row.id);
    if (row) before = current;
    return row ?? null;
  });
  /* A public page renamed, described anew or gone private: search engines are told (ree-indexing.ts). */
  if (saved && before) noteReeChange(before, saved);
  await afterBan(banned);
  return saved;
}

/**
 * "设为公开 / 设为私有" for many Rees at once (prototype owned-rees.js
 * `batchVisibility`): the owner's live Rees are locked and planned again,
 * those already at the target are left alone and a taken-down Ree is
 * skipped when going public -- the same rule as `updateRee`. Going private
 * leaves discovery exactly as the single update does. Only visibility
 * changes; knowledge, videos, posts, billing and statistics stay.
 */
export async function setReesVisibility(ownerId: string, ids: readonly string[], isPublic: boolean, keepPublic: KeepPublicMode = 'refuse'): Promise<VisibilityPlan> {
  const banned: string[] = [];
  const changed: Parameters<typeof noteReeChange>[0][] = [];
  const result = await db().transaction(async (tx) => {
    const rows = await tx
      .select({ id: schema.ree.id, name: schema.ree.name, description: schema.ree.description, isPublic: schema.ree.isPublic, isPublished: schema.ree.isPublished, moderatedAt: schema.ree.moderatedAt, deletedAt: schema.ree.deletedAt })
      .from(schema.ree)
      .where(and(inArray(schema.ree.id, [...ids]), ownedLive(ownerId)))
      .orderBy(asc(schema.ree.id))
      .for('update');
    const plan = visibilityPlan(
      rows.map((row) => ({ id: row.id, isPublic: row.isPublic, moderated: row.moderatedAt !== null })),
      ids,
      isPublic,
    );
    if (!isPublic) {
      for (const row of rows) {
        if (!plan.changes.includes(row.id)) continue;
        const userId = await guardKeepPublic(tx, row, keepPublic, new Date());
        if (userId) banned.push(userId);
      }
    }
    if (plan.changes.length) {
      await tx
        .update(schema.ree)
        .set({ isPublic: sql`(${isPublic} and "ree"."moderated_at" is null)`, ...publicationIf(isPublic), updatedAt: new Date() })
        .where(inArray(schema.ree.id, plan.changes));
      if (!isPublic) for (const id of plan.changes) await hide(tx, id);
      else await tellFollowersOfRee(tx, plan.changes);
      /* Going private unpublishes (`publicationIf`); going public never publishes, so only the former changes a public page. */
      if (!isPublic) changed.push(...rows.filter((row) => plan.changes.includes(row.id)));
    }
    return plan;
  });
  for (const row of changed) noteReeChange(row, { ...row, isPublic: false, isPublished: false });
  for (const userId of new Set(banned)) await afterBan(userId);
  return result;
}

export class ReePublicationError extends Error {
  constructor(readonly code: 'not_public' | 'moderated' | 'check_required') {
    super(code);
    this.name = 'ReePublicationError';
  }
}

/**
 * Unpublishes an owned Ree (it stays public), or reports it already
 * published. Publishing goes through the publish check
 * (`publishWithCheck`, docs/design/self-test.md §1.3): asked to publish a
 * Ree that is not, this refuses with `check_required`. The console's
 * restore of a taken-down Ree has its own path. Unpublishing a Ree whose
 * bounty reward is in its keep-public period asks first (bounties §5.4).
 */
export async function setReePublished(ownerId: string, id: string, isPublished: boolean, keepPublic: KeepPublicMode = 'refuse'): Promise<Ree | null> {
  if (!isUuid(id)) return null;
  let banned: string | null = null;
  let unpublished: Ree | null = null;
  const result = await db().transaction(async (tx) => {
    const [current] = await tx.select().from(schema.ree).where(and(eq(schema.ree.id, id), ownedLive(ownerId))).for('update');
    if (!current) return null;
    if (isPublished && current.moderatedAt) throw new ReePublicationError('moderated');
    if (isPublished && !current.isPublic) throw new ReePublicationError('not_public');
    if (current.isPublished === isPublished) return current;
    if (isPublished) throw new ReePublicationError('check_required');
    banned = await guardKeepPublic(tx, current, keepPublic, new Date());
    /* Only ever unpublishing here: the date of the publish goes with it. */
    const [ree] = await tx.update(schema.ree).set({ isPublished: false, publishedAt: null, updatedAt: new Date() }).where(eq(schema.ree.id, id)).returning();
    await hide(tx, id);
    unpublished = current;
    return ree!;
  });
  if (result && unpublished) noteReeChange(unpublished, result);
  await afterBan(banned);
  return result;
}

/**
 * Publishes a Ree whose publish check has just passed, inside that check's
 * transaction (the Ree row already locked). The owner's first published Ree
 * pays its 新手任务 reward once (task-rewards.ts). `now` is the publish
 * date settings shows, the same time as the check's record.
 */
export async function markPublished(tx: Tx, ownerId: string, id: string, now = new Date()): Promise<Ree> {
  const [ree] = await tx.update(schema.ree).set({ isPublished: true, publishedAt: now, updatedAt: now }).where(eq(schema.ree.id, id)).returning();
  await grantTaskReward(tx, ownerId, 'first_ree', id);
  await tellFollowersOfRee(tx, id);
  return ree!;
}

/** Out of discovery: a Ree that stops being public has no profile vectors (only public Rees have them). */
async function hide(tx: Tx, reeId: string): Promise<void> {
  await tx.delete(schema.reeProfileVector).where(eq(schema.reeProfileVector.reeId, reeId));
}

/** Soft: the row stays so past answers and the ledger still show the name (8.2, "Ree 删除"). */
export async function deleteRee(ownerId: string, id: string, keepPublic: KeepPublicMode = 'refuse'): Promise<boolean> {
  if (!isUuid(id)) return false;
  let banned: string | null = null;
  let gone: Ree | null = null;
  const deleted = await db().transaction(async (tx) => {
    const [current] = await tx.select().from(schema.ree).where(and(eq(schema.ree.id, id), ownedLive(ownerId))).for('update');
    if (!current) return false;
    banned = await guardKeepPublic(tx, current, keepPublic, new Date());
    const rows = await tx
      .update(schema.ree)
      .set({ deletedAt: new Date(), isPublic: false, isPublished: false, publishedAt: null })
      .where(and(eq(schema.ree.id, id), ownedLive(ownerId)))
      .returning({ id: schema.ree.id });
    if (rows.length) await hide(tx, id);
    if (rows.length) gone = current;
    return rows.length > 0;
  });
  if (gone) noteReeChange(gone, { ...(gone as Ree), deletedAt: new Date(), isPublic: false, isPublished: false });
  if (deleted) await settleGoneRee(id, 'deleted');
  await afterBan(banned);
  return deleted;
}
