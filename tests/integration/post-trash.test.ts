/**
 * The trash's hourly purge (lib/services/posts.ts `purgePostTrash`): posts
 * trashed more than 30 days ago go for good, and only those. One restored
 * while the purge runs stays, and the count is of what was deleted.
 */
import { describe, expect, it } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const posts = await import('@/lib/services/posts');
const { db, schema } = await import('@/lib/infra/db');

/* Far in the past, so the purge's cutoff reaches only this file's posts. */
const DAY = 86_400_000;
const LONG_AGO = new Date('2000-01-01T00:00:00Z');
const NOW = new Date(LONG_AGO.getTime() + 35 * DAY);

async function author() {
  const subject = uniqueName('trash');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'Trash', avatarUrl: null }, 'en', '/');
  return userId;
}

async function trashed(userId: string, deletedAt: Date) {
  const [row] = await db()
    .insert(schema.post)
    .values({ userId, source: 'post', question: uniqueName('Trashed'), lang: 'en', visibility: 'public', status: 'published', publishedAt: LONG_AGO, answerState: 'done', deletedAt })
    .returning({ id: schema.post.id });
  return row!.id;
}

const left = async (ids: string[]) => (await db().select({ id: schema.post.id }).from(schema.post).where(inArray(schema.post.id, ids))).map((row) => row.id).sort();

describeWithDb('the trash purge', () => {
  it('deletes posts trashed more than 30 days ago, keeps younger ones, and counts what it deleted', async () => {
    const userId = await author();
    const old = [await trashed(userId, LONG_AGO), await trashed(userId, new Date(LONG_AGO.getTime() + DAY))];
    const young = await trashed(userId, new Date(NOW.getTime() - 10 * DAY));
    expect(await posts.purgePostTrash(NOW)).toBe(2);
    expect(await left([...old, young])).toEqual([young]);
  });

  it('keeps a post restored while the purge runs, and does not count it', async () => {
    const userId = await author();
    const id = await trashed(userId, LONG_AGO);
    /* The restore takes the row and waits, uncommitted, until the purge's delete is queued behind it. */
    let commit!: () => void;
    let updated!: () => void;
    const held = new Promise<void>((resolve) => (updated = resolve));
    const restore = db().transaction(async (tx) => {
      await tx.update(schema.post).set({ deletedAt: null }).where(eq(schema.post.id, id));
      updated();
      await new Promise<void>((resolve) => (commit = resolve));
    });
    await held;
    const purge = posts.purgePostTrash(NOW);
    for (let tries = 0; ; tries += 1) {
      const waiting = (await db().execute(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query ilike 'delete from "post"%'`)).rows as { n: number }[];
      if (Number(waiting[0]?.n ?? 0) > 0) break;
      if (tries > 100) throw new Error('the purge never reached its delete');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    commit();
    await restore;
    expect(await purge).toBe(0);
    const [row] = await db().select({ deletedAt: schema.post.deletedAt }).from(schema.post).where(eq(schema.post.id, id));
    expect(row).toEqual({ deletedAt: null });
  });
});
