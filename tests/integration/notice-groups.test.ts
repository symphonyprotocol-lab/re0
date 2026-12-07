/** /notifications by type: only the reader's own, only that group's, in order and in pages, with the count of every unread one. */
import { describe, expect, it } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { NOTICE_PAGE_SIZE } from '@/lib/constants';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const { db, schema } = await import('@/lib/infra/db');
const { listNotices, listNoticesIn, markNoticesRead } = await import('@/lib/services/notices');

async function account() {
  const name = uniqueName('notices');
  const { userId } = await createSession({ provider: 'github', subject: name, handle: name, email: `${name}@example.test`, displayName: name, avatarUrl: null }, 'zh', '/');
  return userId;
}

describeWithDb('the notices by group', () => {
  it('pages one group, keeps other accounts out, and is marked read with the rest', async () => {
    const [reader, other] = [await account(), await account()];
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 0, minute));
    const total = NOTICE_PAGE_SIZE + 2;
    await db().insert(schema.notice).values([
      ...Array.from({ length: total }, (_, index) => ({ userId: reader, kind: 'post_answered' as const, params: { index }, createdAt: at(index) })),
      { userId: reader, kind: 'payout' as const, createdAt: at(100) },
      { userId: reader, kind: 'takedown' as const, createdAt: at(101) },
      { userId: other, kind: 'post_answered' as const, createdAt: at(200) },
    ]);

    const first = await listNoticesIn(reader, 'posts', 1);
    expect(first).toMatchObject({ total, page: 1, size: NOTICE_PAGE_SIZE, unread: total + 2 });
    expect(first.items.map((item) => item.params.index)).toEqual(Array.from({ length: NOTICE_PAGE_SIZE }, (_, index) => total - 1 - index));
    /* Past the last page is the last page. */
    const last = await listNoticesIn(reader, 'posts', 9);
    expect([last.page, last.items.map((item) => item.params.index)]).toEqual([2, [1, 0]]);
    expect((await listNoticesIn(reader, 'money', 1)).items.map((item) => item.kind)).toEqual(['payout']);
    expect((await listNoticesIn(reader, 'account', 1)).items.map((item) => item.kind)).toEqual(['takedown']);
    expect(await listNoticesIn(reader, 'all', 2)).toEqual(await listNotices(reader, 2));
    /* 50 a page: the whole group on one page; a size not offered is 20. */
    expect(await listNoticesIn(reader, 'posts', 1, 50)).toMatchObject({ total, page: 1, size: 50, items: { length: total } });
    expect((await listNoticesIn(reader, 'posts', 1, 7)).size).toBe(NOTICE_PAGE_SIZE);

    await markNoticesRead(reader, 'all');
    expect((await listNoticesIn(reader, 'money', 1)).unread).toBe(0);
    expect((await listNoticesIn(other, 'posts', 1)).unread).toBe(1);
    expect(await listNoticesIn(other, 'money', 1)).toMatchObject({ total: 0, page: 1, items: [] });
  });
});
