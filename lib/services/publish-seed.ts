/**
 * 「发布后发 2 个帖子」(docs/design/self-test.md D14): after a publish that
 * asked for it, two of the Ree's sample questions go out as the owner's
 * public posts mentioning it. They are ordinary posts -- the daily limit and
 * the fee apply as they would to any -- and one that cannot go out is
 * skipped: the publish already stands.
 */
import { testLanguage } from '@/lib/domain/self-test-questions';
import { processPost, publishPost } from '@/lib/services/posts';

/** Sample questions posted after a publish. */
export const SEED_POSTS = 2;

/** Posts up to two sample questions, in their order, and starts their answers; the ids of those that went out. */
export async function seedPublishPosts(ownerId: string, ree: { id: string; sampleQuestions: readonly string[] }): Promise<string[]> {
  const questions = [...new Set(ree.sampleQuestions.map((question) => question.trim()).filter(Boolean))].slice(0, SEED_POSTS);
  const posted: string[] = [];
  for (const question of questions) {
    try {
      const result = await publishPost(ownerId, { question, mentionReeId: ree.id, lang: testLanguage([question], question) });
      if (!result.ok) {
        console.warn(`seed post for ${ree.id} not posted: ${result.error}`);
        continue;
      }
      if (result.duplicate) continue;
      posted.push(result.id);
    } catch (error) {
      console.warn(`seed post for ${ree.id} failed: ${error instanceof Error ? error.name : 'unknown'}`);
    }
  }
  for (const id of posted) await processPost(id).catch((error: unknown) => console.error(`post ${id} not processed: ${error instanceof Error ? error.name : 'unknown'}`));
  return posted;
}
