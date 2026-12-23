/**
 * The console's Rees (2.5 "Rees", 8.2 "后台 Rees 列表" / "后台 Ree 详情"):
 * every Ree with its owner, filtered by public / private / taken down; one
 * Ree's overview, sources, usage and management log; a read-only preview of
 * a source; and the takedown and restore.
 *
 * A takedown turns the Ree private, marks it moderated (its owner cannot
 * republish it), takes it out of discovery, and tells the owner why. Restoring makes it public again and rebuilds its
 * discovery profile.
 */
import { noteReeChange } from '@/lib/services/ree-indexing';
import { and, asc, count, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { ADMIN_SOURCE_PAGE_SIZE } from '@/lib/constants';
import { parseAdminReason } from '@/lib/domain/adjustments';
import { parsePinOrder } from '@/lib/domain/admin-lists';
import type { ReesView, ReeVisibility } from '@/lib/domain/admin-lists';
import { clampPage, likePattern, param, type ListResult } from '@/lib/domain/list';
import { qaNumber } from '@/lib/domain/self-test';
import { db, schema } from '@/lib/infra/db';
import { AdminInputError, audit, assertConsole, type Administrator } from '@/lib/services/admin';
import { settleBan } from '@/lib/services/bounty-bans';
import { settleGoneRee } from '@/lib/services/bounty-keep-public';
import { TAKEDOWN_CATEGORIES, takedownWinner, wonEntryOf, type TakedownCategory } from '@/lib/services/bounty-takedown';
import { notify } from '@/lib/services/notices';
import { refreshProfile } from '@/lib/services/profile';
import { sourceState, sourceSummary } from '@/lib/services/statistics';
import { tellFollowersOfRee } from '@/lib/services/post-follows';

export type { ReeVisibility } from '@/lib/domain/admin-lists';

export interface AdminReeRow {
  id: string;
  name: string;
  slug: string;
  avatarBlob: string | null;
  color: string;
  visibility: ReeVisibility;
  deleted: boolean;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  ownerRole: 'normal' | 'verified' | 'official';
  queryFee: number;
  sources: number;
  readySources: number;
  createdAt: Date;
  moderatedAt: Date | null;
  moderatedReason: string | null;
  /** Discover's pin position, null when not pinned. */
  pinOrder: number | null;
}

/* `reeVisibility` in SQL: 'public' is exactly what discovery lists (`publicRee`), deleted Rees aside. */
const visibility = sql<ReeVisibility>`case when "ree"."moderated_at" is not null then 'moderated' when "ree"."is_public" and "ree"."is_published" then 'public' when "ree"."is_public" then 'unpublished' else 'private' end`;
const sources = sql<number>`(select count(*)::int from ${schema.knowledge} k where k.ree_id = "ree"."id" and k.deleted_at is null)`;
const readySources = sql<number>`(select count(*)::int from ${schema.knowledge} k where k.ree_id = "ree"."id" and k.deleted_at is null and k.status = 'ready')`;

/** Deleted Rees stay out of the console's list, as they are out of their owner's. */
function reesWhere(view: ReesView): SQL {
  const conditions: SQL[] = [isNull(schema.ree.deletedAt)];
  if (view.status !== 'all') conditions.push(sql`${visibility} = ${view.status}`);
  if (view.pin === 'pinned') conditions.push(sql`${schema.ree.pinOrder} is not null`);
  if (view.q) {
    const pattern = likePattern(view.q);
    conditions.push(
      or(
        ilike(schema.ree.name, pattern),
        ilike(schema.ree.slug, pattern),
        sql`${schema.ree.id}::text ilike ${pattern}`,
        ilike(schema.user.name, pattern),
        ilike(schema.user.email, pattern),
      )!,
    );
  }
  return and(...conditions)!;
}

export async function listAdminRees(administrator: Administrator, view: ReesView, options: { all?: boolean } = {}): Promise<ListResult<AdminReeRow>> {
  assertConsole(administrator);
  const database = db();
  const where = reesWhere(view);
  const [counted] = await database.select({ total: count() }).from(schema.ree).innerJoin(schema.user, eq(schema.user.id, schema.ree.ownerId)).where(where);
  const total = counted?.total ?? 0;
  const page = clampPage(view.page, total, view.size);
  let query = database
    .select({
      id: schema.ree.id,
      name: schema.ree.name,
      slug: schema.ree.slug,
      avatarBlob: schema.ree.avatarBlob,
      color: schema.ree.color,
      visibility,
      deletedAt: schema.ree.deletedAt,
      ownerId: schema.ree.ownerId,
      ownerName: schema.user.name,
      ownerEmail: schema.user.email,
      ownerRole: schema.user.role,
      queryFee: schema.ree.queryFee,
      sources,
      readySources,
      createdAt: schema.ree.createdAt,
      moderatedAt: schema.ree.moderatedAt,
      moderatedReason: schema.ree.moderatedReason,
      pinOrder: schema.ree.pinOrder,
    })
    .from(schema.ree)
    .innerJoin(schema.user, eq(schema.user.id, schema.ree.ownerId))
    .where(where)
    /* The pinned list reads in Discover's order: position first. */
    .orderBy(...(view.pin === 'pinned' ? [asc(schema.ree.pinOrder)] : []), view.sort === 'oldest' ? asc(schema.ree.createdAt) : desc(schema.ree.createdAt), asc(schema.ree.id))
    .$dynamic();
  if (!options.all) query = query.limit(view.size).offset((page - 1) * view.size);
  const rows = await query;
  return { items: rows.map(({ deletedAt, ...row }) => ({ ...row, deleted: Boolean(deletedAt) })), total, page, size: view.size };
}

export async function reeCounts() {
  const [row] = await db()
    .select({
      total: count(),
      public: sql<number>`count(*) filter (where ${visibility} = 'public')::int`,
      unpublished: sql<number>`count(*) filter (where ${visibility} = 'unpublished')::int`,
      private: sql<number>`count(*) filter (where ${visibility} = 'private')::int`,
      moderated: sql<number>`count(*) filter (where ${visibility} = 'moderated')::int`,
    })
    .from(schema.ree)
    .where(isNull(schema.ree.deletedAt));
  return row ?? { total: 0, public: 0, unpublished: 0, private: 0, moderated: 0 };
}

export async function adminRee(administrator: Administrator, id: string) {
  assertConsole(administrator);
  const database = db();
  const [row] = await database
    .select({ ree: schema.ree, ownerName: schema.user.name, ownerEmail: schema.user.email, ownerRole: schema.user.role, visibility })
    .from(schema.ree)
    .innerJoin(schema.user, eq(schema.user.id, schema.ree.ownerId))
    .where(eq(schema.ree.id, id))
    .limit(1);
  if (!row) return null;
  const [sources, publishes] = await Promise.all([sourceSummary([id]), publishRecords(id)]);
  return { ...row, sources, publishes };
}

/**
 * Its publishes through the publish check (docs/design/self-test.md D11):
 * how many went out although the self-test failed, and the latest one.
 */
async function publishRecords(reeId: string) {
  const record = schema.reePublishCheck;
  const [counted] = await db().select({ forced: sql<number>`count(*) filter (where ${record.forced})::int` }).from(record).where(eq(record.reeId, reeId));
  const [latest] = await db()
    .select({ createdAt: record.createdAt, via: record.via, forced: record.forced, passed: record.selfTestPassed, number: schema.reeSelfTest.number })
    .from(record)
    .innerJoin(schema.reeSelfTest, eq(schema.reeSelfTest.id, record.selfTestId))
    .where(eq(record.reeId, reeId))
    .orderBy(desc(record.createdAt))
    .limit(1);
  return { forced: counted?.forced ?? 0, latest: latest ? { createdAt: latest.createdAt, via: latest.via, forced: latest.forced, passed: latest.passed, label: qaNumber(latest.number) } : null };
}
export type AdminReeDetail = NonNullable<Awaited<ReturnType<typeof adminRee>>>;

/* -------------------------------------------------------------- sources */

export const ADMIN_SOURCE_STATES = ['all', 'ready', 'processing', 'failed', 'paused'] as const;
type Params = URLSearchParams | Record<string, string | string[] | undefined>;

export function sourceFilter(params: Params) {
  const status = param(params, 'sourceStatus');
  const page = Number(param(params, 'sourcePage'));
  return {
    q: param(params, 'sourceQ').trim().slice(0, 400),
    status: (ADMIN_SOURCE_STATES as readonly string[]).includes(status) ? (status as (typeof ADMIN_SOURCE_STATES)[number]) : 'all',
    page: Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1,
  };
}
export type SourceFilter = ReturnType<typeof sourceFilter>;

function sourcesWhere(reeId: string, filter: SourceFilter): SQL {
  const conditions: SQL[] = [eq(schema.knowledge.reeId, reeId), isNull(schema.knowledge.deletedAt)];
  if (filter.status !== 'all') conditions.push(sql`${sourceState} = ${filter.status}`);
  if (filter.q) conditions.push(ilike(schema.knowledge.title, likePattern(filter.q)));
  return and(...conditions)!;
}

const sourceOrder = [desc(schema.knowledge.updatedAt), desc(schema.knowledge.id)] as const;

export async function adminReeSources(administrator: Administrator, reeId: string, filter: SourceFilter) {
  assertConsole(administrator);
  const database = db();
  const where = sourcesWhere(reeId, filter);
  const [counted] = await database.select({ total: count() }).from(schema.knowledge).where(where);
  const total = counted?.total ?? 0;
  const page = clampPage(filter.page, total, ADMIN_SOURCE_PAGE_SIZE);
  const items = await database
    .select({ id: schema.knowledge.id, title: schema.knowledge.title, kind: schema.knowledge.kind, state: sourceState, updatedAt: schema.knowledge.updatedAt })
    .from(schema.knowledge)
    .where(where)
    .orderBy(...sourceOrder)
    .limit(ADMIN_SOURCE_PAGE_SIZE)
    .offset((page - 1) * ADMIN_SOURCE_PAGE_SIZE);
  return { items, total, page, size: ADMIN_SOURCE_PAGE_SIZE };
}

/**
 * One source, read-only, with its neighbours in the filtered list for
 * previous / next. Each call that returns content is one view and writes one
 * `ree.source.view` audit row first: the Ree is the target, with the source's
 * id and kind and the picked child's index, never its text, title or path.
 * No row, no content. Call it once per response. `childParam` is the page's
 * raw parameter; the parsed index comes back (null: the whole text).
 */
export async function adminReeSource(administrator: Administrator, reeId: string, knowledgeId: string, filter: SourceFilter, childParam = '') {
  assertConsole(administrator);
  const database = db();
  const [row] = await database
    .select({
      id: schema.knowledge.id,
      reeId: schema.knowledge.reeId,
      title: schema.knowledge.title,
      kind: schema.knowledge.kind,
      source: schema.knowledge.source,
      fileName: schema.knowledge.fileName,
      fileSize: schema.knowledge.fileSize,
      status: schema.knowledge.status,
      state: sourceState,
      error: schema.knowledge.error,
      content: schema.knowledge.content,
      children: schema.knowledge.children,
      deletedAt: schema.knowledge.deletedAt,
      createdAt: schema.knowledge.createdAt,
      updatedAt: schema.knowledge.updatedAt,
    })
    .from(schema.knowledge)
    .where(and(eq(schema.knowledge.id, knowledgeId), eq(schema.knowledge.reeId, reeId)))
    .limit(1);
  if (!row) return null;
  const ids = (await database.select({ id: schema.knowledge.id }).from(schema.knowledge).where(sourcesWhere(reeId, filter)).orderBy(...sourceOrder)).map((entry) => entry.id);
  const at = ids.indexOf(knowledgeId);
  const [chunks] = await database.select({ n: count() }).from(schema.chunk).where(eq(schema.chunk.knowledgeId, knowledgeId));
  const child = /^\d+$/.test(childParam) && Number(childParam) < row.children.length ? Number(childParam) : null;
  /* Last, so a failed read leaves no row; a failed write throws before anything is returned. */
  if (row.content || row.children.length) {
    await audit(database, { administratorId: administrator.id, action: 'ree.source.view', target: row.reeId, after: { source: row.id, kind: row.kind, ...(child === null ? {} : { child }) } });
  }
  return {
    source: row,
    child,
    chunks: chunks?.n ?? 0,
    position: at >= 0 ? at + 1 : null,
    total: ids.length,
    previous: at > 0 ? ids[at - 1]! : null,
    next: at >= 0 && at < ids.length - 1 ? ids[at + 1]! : null,
  };
}

/* ----------------------------------------------------------- management */

export async function reeAudit(administrator: Administrator, reeId: string) {
  assertConsole(administrator);
  return db()
    .select({ audit: schema.adminAudit, administrator: schema.administrator.email })
    .from(schema.adminAudit)
    .leftJoin(schema.administrator, eq(schema.administrator.id, schema.adminAudit.administratorId))
    .where(eq(schema.adminAudit.target, reeId))
    .orderBy(desc(schema.adminAudit.createdAt));
}

/**
 * The Ree's place in discovery after a takedown or restore: step 4's profile
 * vectors exist only for public Rees, so this removes or rebuilds them. An
 * administrator's decision, so the platform pays the rebuild, not the owner.
 * A model failure here does not undo the decision; the next knowledge run
 * rebuilds the profile.
 */
async function refreshDiscovery(reeId: string): Promise<void> {
  try {
    await refreshProfile(reeId, { billTo: 'platform' });
  } catch (error) {
    console.warn(`profile refresh after moderation failed ree=${reeId}`, error instanceof Error ? error.message : error);
  }
}

/**
 * A Ree that won a bounty needs a reason category first (docs/design/
 * bounties.md §5.4 A): `violation` takes back what is left of the reward and
 * bars the account, and needs `confirm`; `other` takes nothing. Its bounty
 * is locked before the Ree, as every bounty change does. Open bounty
 * entries of the Ree are disqualified once it commits.
 */
export async function takeDownRee(administratorId: string, reeId: string, rawReason: unknown, now = new Date(), options: { category?: unknown; confirm?: unknown } = {}) {
  const reason = parseAdminReason(rawReason);
  if (!reason) throw new AdminInputError('reason');
  const won = await wonEntryOf(db(), reeId);
  const category = (TAKEDOWN_CATEGORIES as readonly unknown[]).includes(options.category) ? (options.category as TakedownCategory) : null;
  if (won && !category) throw new AdminInputError('category_required');
  if (won && category === 'violation' && options.confirm !== true) throw new AdminInputError('confirm_required');
  let banned: string | null = null;
  let taken: typeof schema.ree.$inferSelect | null = null;
  await db().transaction(async (tx) => {
    if (won) await tx.select({ id: schema.bounty.id }).from(schema.bounty).where(eq(schema.bounty.id, won.bountyId)).for('update');
    const [ree] = await tx.select().from(schema.ree).where(eq(schema.ree.id, reeId)).for('update');
    if (!ree) throw new AdminInputError('not_found');
    if (ree.deletedAt || ree.moderatedAt || !ree.isPublic) throw new AdminInputError('stale');
    /* Read again under the Ree's lock: an award or a takeback since the first read changes what the dialog asked for, and the bounty locked above. */
    const current = await wonEntryOf(tx, reeId);
    if ((current?.entryId ?? null) !== (won?.entryId ?? null)) throw new AdminInputError(current ? 'category_required' : 'stale');
    await tx
      .update(schema.ree)
      .set({ isPublic: false, isPublished: false, publishedAt: null, moderatedAt: now, moderatedBy: administratorId, moderatedReason: reason, updatedAt: now })
      .where(eq(schema.ree.id, reeId));
    await audit(tx, {
      administratorId,
      action: 'ree.takedown',
      target: reeId,
      before: { visibility: ree.isPublished ? 'public' : 'unpublished', name: ree.name },
      after: { visibility: 'moderated', reason },
    });
    const bounty = won && category ? await takedownWinner(tx, administratorId, won, category, reason, now) : null;
    banned = bounty?.banned ?? null;
    await notify(tx, { userId: ree.ownerId, kind: 'takedown', text: reason, params: { ree: ree.name, reeId, ...bounty?.params }, refId: reeId });
    taken = ree;
  });
  /* A public page gone: search engines are told (ree-indexing.ts). */
  if (taken) noteReeChange(taken, { ...(taken as typeof schema.ree.$inferSelect), isPublic: false, isPublished: false, moderatedAt: now });
  if (banned) await settleBan(banned, now);
  await settleGoneRee(reeId, 'taken_down', now);
  await refreshDiscovery(reeId);
}

export async function restoreRee(administratorId: string, reeId: string, rawReason: unknown, now = new Date()) {
  const reason = parseAdminReason(rawReason);
  if (!reason) throw new AdminInputError('reason');
  let restored: [typeof schema.ree.$inferSelect, boolean] | null = null;
  await db().transaction(async (tx) => {
    const [ree] = await tx.select().from(schema.ree).where(eq(schema.ree.id, reeId)).for('update');
    if (!ree) throw new AdminInputError('not_found');
    if (ree.deletedAt || !ree.moderatedAt) throw new AdminInputError('stale');
    /* Back to where the takedown found it: a Ree its owner had not published yet stays unpublished. Older takedowns recorded 'public' either way and restore published, as before. */
    const [takedown] = await tx
      .select({ before: schema.adminAudit.before })
      .from(schema.adminAudit)
      .where(and(eq(schema.adminAudit.action, 'ree.takedown'), eq(schema.adminAudit.target, reeId)))
      .orderBy(desc(schema.adminAudit.createdAt))
      .limit(1);
    const published = (takedown?.before as { visibility?: string } | null)?.visibility !== 'unpublished';
    /* Restored published, it is published again now: the takedown cleared the date of the publish before it. */
    await tx
      .update(schema.ree)
      .set({ isPublic: true, isPublished: published, publishedAt: published ? now : null, moderatedAt: null, moderatedBy: null, moderatedReason: null, updatedAt: now })
      .where(eq(schema.ree.id, reeId));
    if (published) await tellFollowersOfRee(tx, reeId);
    await audit(tx, {
      administratorId,
      action: 'ree.restore',
      target: reeId,
      before: { visibility: 'moderated', reason: ree.moderatedReason },
      after: { visibility: published ? 'public' : 'unpublished', reason },
    });
    await notify(tx, { userId: ree.ownerId, kind: 'restore', text: reason, params: { ree: ree.name, reeId }, refId: reeId });
    restored = [ree, published];
  });
  if (restored) {
    const [ree, published] = restored as [typeof schema.ree.$inferSelect, boolean];
    noteReeChange(ree, { ...ree, isPublic: true, isPublished: published, moderatedAt: null });
  }
  await refreshDiscovery(reeId);
}

/**
 * Pins a Ree to the top of Discover's default order and the home page at
 * `order` (1 leads), or unpins it with null. Any live Ree can be pinned
 * ahead of its publication; it shows only while discovery lists it, so a
 * Ree unpublished, taken down or deleted later simply drops out. The reason
 * is optional; every change is audited.
 */
export async function setReePin(administratorId: string, reeId: string, rawOrder: unknown, rawReason: unknown = '', now = new Date()): Promise<{ pinOrder: number | null }> {
  const order = parsePinOrder(rawOrder);
  if (order === undefined) throw new AdminInputError('pin_order');
  const given = typeof rawReason === 'string' ? rawReason.trim() : '';
  const reason = given ? parseAdminReason(given) : '';
  if (reason === null) throw new AdminInputError('reason');
  return db().transaction(async (tx) => {
    const [ree] = await tx.select().from(schema.ree).where(eq(schema.ree.id, reeId)).for('update');
    if (!ree) throw new AdminInputError('not_found');
    if (ree.deletedAt) throw new AdminInputError('stale');
    if (ree.pinOrder === order) return { pinOrder: order };
    await tx
      .update(schema.ree)
      .set(order === null ? { pinOrder: null, pinnedAt: null, pinnedBy: null } : { pinOrder: order, pinnedAt: now, pinnedBy: administratorId })
      .where(eq(schema.ree.id, reeId));
    await audit(tx, {
      administratorId,
      action: order === null ? 'ree.unpin' : 'ree.pin',
      target: reeId,
      before: { pinOrder: ree.pinOrder, name: ree.name },
      after: { pinOrder: order, ...(reason ? { reason } : {}) },
    });
    return { pinOrder: order };
  });
}
