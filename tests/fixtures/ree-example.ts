/**
 * An answered question for a Ree, for a test that is about something
 * else: a public, published post whose first round the Ree answered, which
 * its public page shows (lib/services/posts.ts `reeAnsweredExamples`) and
 * which makes the page one a search engine is asked to index
 * (`hasAnsweredExample`). Written straight to the tables, so nothing is
 * noted for IndexNow. Answers the post's id.
 */
export async function answeredExampleFor(reeId: string, userId: string, { text = 'Tea reached Japan in the ninth century [1].', question = `What is it ${crypto.randomUUID()}?` }: { text?: string; question?: string } = {}): Promise<string> {
  const { db, schema } = await import('@/lib/infra/db');
  const [post] = await db().insert(schema.post).values({ userId, source: 'post', question, lang: 'en', visibility: 'public', status: 'published', publishedAt: new Date(), answerState: 'done', answerCount: 1 }).returning({ id: schema.post.id });
  await db().insert(schema.postAnswer).values({ postId: post!.id, reeId, state: 'answered', text, answeredAt: new Date() });
  return post!.id;
}
