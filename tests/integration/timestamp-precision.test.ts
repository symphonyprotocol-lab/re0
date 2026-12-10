/**
 * Paging and threads compare a row's time in the database, not as read back.
 * Postgres keeps a timestamptz to the microsecond; a Date read back keeps the
 * millisecond only. A keyset cursor built from that Date, or a "the ones
 * before this one" built from it, cut at the start of the millisecond: a row
 * later in that same millisecond than its neighbour put the neighbour on the
 * wrong side, and the next page (or the thread) skipped it. Times written
 * with SQL `now()` or a column default always have such digits; here two
 * rows share one millisecond, the later one 417 microseconds into it.
 */
import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName, uniqueWord } from './setup';
import { publishForTest } from '../fixtures/publish';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const rees = await import('@/lib/services/rees');
const { listFeed, reeAnsweredPosts } = await import('@/lib/services/posts');
const { listPublicQa } = await import('@/lib/services/public-qa');
const { followupAnswerInput } = await import('@/lib/services/post-followups');
const { db, schema } = await import('@/lib/infra/db');
const { newReeDraft } = await import('@/lib/domain/ree');

async function person() {
  const subject = uniqueName('p');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: subject, avatarUrl: null }, 'en', '/');
  return userId;
}

async function publicRee(ownerId: string) {
  await rees.saveDraft(ownerId, { ...newReeDraft(), name: uniqueName('Precision').slice(0, 40), description: 'A Ree with answered posts.', category: 'business', isPublic: true, step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(ownerId);
  await publishForTest(ownerId, ree.id);
  return ree.id;
}

/** A public post with this Ree's first-round answer. */
async function answered(reeId: string, userId: string, question: string) {
  const [post] = await db().insert(schema.post).values({
    userId, source: 'post', question, lang: 'en', visibility: 'public', status: 'published', publishedAt: new Date(), answerState: 'done',
  }).returning({ id: schema.post.id });
  const [row] = await db().insert(schema.postAnswer).values({
    postId: post!.id, reeId, state: 'answered', text: 'Refunds go back to the card that paid.', answeredAt: new Date(),
  }).returning({ id: schema.postAnswer.id });
  return { postId: post!.id, answerId: row!.id };
}

/**
 * `later` 417 microseconds into a millisecond, `earlier` 100 into the same
 * one: one table's time column, as the database's own clock writes it.
 */
async function sameMillisecond(table: 'post' | 'post_answer' | 'post_followup', column: 'published_at' | 'answered_at' | 'created_at', later: string, earlier: string) {
  const t = sql.identifier(table);
  const c = sql.identifier(column);
  await db().execute(sql`update ${t} set ${c} = date_trunc('milliseconds', clock_timestamp()) + interval '417 microseconds' where id = ${later}`);
  await db().execute(sql`update ${t} set ${c} = (select date_trunc('milliseconds', x.${c}) from ${t} x where x.id = ${later}) + interval '100 microseconds' where id = ${earlier}`);
}

describeWithDb('times with microseconds', () => {
  it('the feed\'s next page starts right after the cursor post, not at the start of its millisecond', async () => {
    const author = await person();
    const reeId = await publicRee(author);
    const word = uniqueWord('feed');
    const earlier = await answered(reeId, author, `When are refunds issued? ${word}`);
    const later = await answered(reeId, author, `How long does a refund take? ${word}`);
    await sameMillisecond('post', 'published_at', later.postId, earlier.postId);
    const first = await listFeed('latest', { q: word, size: 1 });
    expect(first.items.map((item) => item.id)).toEqual([later.postId]);
    expect(first.next).toBe(later.postId);
    const second = await listFeed('latest', { q: word, size: 1, cursor: first.next });
    expect(second.items.map((item) => item.id)).toEqual([earlier.postId]);
  });

  it('a Ree page\'s answered posts page on past an answer in the same millisecond', async () => {
    const author = await person();
    const reeId = await publicRee(author);
    const earlier = await answered(reeId, author, `When are refunds issued? ${uniqueWord('ree')}`);
    const later = await answered(reeId, author, `How long does a refund take? ${uniqueWord('ree')}`);
    await sameMillisecond('post_answer', 'answered_at', later.answerId, earlier.answerId);
    const first = (await reeAnsweredPosts(reeId, { size: 1 }))!;
    expect(first.items.map((item) => item.id)).toEqual([later.postId]);
    expect(first.next).toBe(later.answerId);
    const second = (await reeAnsweredPosts(reeId, { size: 1, before: first.next }))!;
    expect(second.items.map((item) => item.id)).toEqual([earlier.postId]);
  });

  it('a Ree page\'s public Q&A pages on past an answer in the same millisecond', async () => {
    const author = await person();
    const reeId = await publicRee(author);
    const earlier = await answered(reeId, author, `When are refunds issued? ${uniqueWord('qa')}`);
    const later = await answered(reeId, author, `How long does a refund take? ${uniqueWord('qa')}`);
    await sameMillisecond('post_answer', 'answered_at', later.answerId, earlier.answerId);
    const first = (await listPublicQa(reeId, { size: 1 }))!;
    expect(first.items.map((item) => item.id)).toEqual([later.answerId]);
    expect(first.next).toBe(later.answerId);
    const second = (await listPublicQa(reeId, { size: 1, before: first.next }))!;
    expect(second.items.map((item) => item.id)).toEqual([earlier.answerId]);
  });

  it('a follow-up\'s Ree is given the follow-up asked earlier in the same millisecond', async () => {
    const author = await person();
    const reeId = await publicRee(author);
    const { postId } = await answered(reeId, author, `When are refunds issued? ${uniqueWord('fu')}`);
    const ask = async (question: string) => {
      const [row] = await db().insert(schema.postFollowup).values({ postId, userId: author, question, lang: 'en', status: 'published', publishedAt: new Date() }).returning({ id: schema.postFollowup.id });
      return row!.id;
    };
    const earlier = await ask('Does that include gift cards?');
    const later = await ask('And for a card that has expired?');
    await sameMillisecond('post_followup', 'created_at', later, earlier);
    const input = await followupAnswerInput(later, reeId);
    expect(input?.subject).toContain('Does that include gift cards?');
    expect(input?.subject).toContain('And for a card that has expired?');
    /* And the later one is no part of the earlier one's thread. */
    expect((await followupAnswerInput(earlier, reeId))?.subject).not.toContain('And for a card that has expired?');
  });
});
