/**
 * In-app notices (8.2, "通知"): a list in settings and a dot in the sidebar,
 * nothing sent by email. Written in the same transaction as the change they
 * report, so a notice never describes something that did not happen.
 */
import { and, count, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { NOTICE_PAGE_SIZE } from '@/lib/constants';
import { clampPage, type ListResult } from '@/lib/domain/list';
import { db, schema, type Executor } from '@/lib/infra/db';
import { kindsIn, noticePageSize, type NoticeGroup } from '@/lib/domain/notice-groups';
import type { NoticeKind } from '@/db/schema';

export type NoticeRow = typeof schema.notice.$inferSelect;

export async function notify(
  executor: Executor,
  input: { userId: string; kind: NoticeKind; text?: string; params?: Record<string, string | number | null>; refId?: string | null },
): Promise<void> {
  await executor.insert(schema.notice).values({
    userId: input.userId,
    kind: input.kind,
    text: input.text ?? '',
    params: input.params ?? {},
    refId: input.refId ?? null,
  });
}

export async function unreadNotices(userId: string): Promise<number> {
  const [row] = await db()
    .select({ n: count() })
    .from(schema.notice)
    .where(and(eq(schema.notice.userId, userId), isNull(schema.notice.readAt)));
  return row?.n ?? 0;
}

export async function listNotices(userId: string, page: number, size: number = NOTICE_PAGE_SIZE): Promise<ListResult<NoticeRow> & { unread: number }> {
  const database = db();
  const [totals] = await database
    .select({ total: count(), unread: sql<number>`count(*) filter (where ${schema.notice.readAt} is null)::int` })
    .from(schema.notice)
    .where(eq(schema.notice.userId, userId));
  const total = totals?.total ?? 0;
  const per = noticePageSize(size);
  const current = clampPage(page, total, per);
  const items = await database
    .select()
    .from(schema.notice)
    .where(eq(schema.notice.userId, userId))
    .orderBy(desc(schema.notice.createdAt), desc(schema.notice.id))
    .limit(per)
    .offset((current - 1) * per);
  return { items, total, page: current, size: per, unread: totals?.unread ?? 0 };
}

/** One group of them, paged the same way. `unread` still counts every group, as opening the page marks them all read. */
export async function listNoticesIn(userId: string, group: NoticeGroup, page: number, size: number = NOTICE_PAGE_SIZE): Promise<ListResult<NoticeRow> & { unread: number }> {
  if (group === 'all') return listNotices(userId, page, size);
  const database = db();
  /* A takedown that took a bounty reward back is listed under 悬赏, not 账号 (`groupOfNotice`). */
  const bountyTakedown = sql`(${schema.notice.kind} = 'takedown' and ${schema.notice.params}->>'bountyClawback' is not null)`;
  const kinds = inArray(schema.notice.kind, kindsIn(group));
  const inGroup = and(eq(schema.notice.userId, userId), group === 'bounty' ? or(kinds, bountyTakedown) : group === 'account' ? and(kinds, sql`not ${bountyTakedown}`) : kinds);
  const [[totals], unread] = await Promise.all([database.select({ total: count() }).from(schema.notice).where(inGroup), unreadNotices(userId)]);
  const total = totals?.total ?? 0;
  const per = noticePageSize(size);
  const current = clampPage(page, total, per);
  const items = await database
    .select()
    .from(schema.notice)
    .where(inGroup)
    .orderBy(desc(schema.notice.createdAt), desc(schema.notice.id))
    .limit(per)
    .offset((current - 1) * per);
  return { items, total, page: current, size: per, unread };
}

/** Marks the given notices read, or all of them; only the user's own. */
export async function markNoticesRead(userId: string, ids: readonly string[] | 'all', now = new Date()): Promise<number> {
  const conditions = [eq(schema.notice.userId, userId), isNull(schema.notice.readAt)];
  if (ids !== 'all') {
    if (!ids.length) return 0;
    conditions.push(inArray(schema.notice.id, [...ids]));
  }
  const rows = await db()
    .update(schema.notice)
    .set({ readAt: now })
    .where(and(...conditions))
    .returning({ id: schema.notice.id });
  return rows.length;
}
