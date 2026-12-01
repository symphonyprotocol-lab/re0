/** The share button says a Ree can be shared exactly when its share page opens (`publicReeBySlug`). */
import { expect, it, describe } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/lib/infra/db';
import { createSession } from '@/lib/services/auth';
import { publicReeBySlug } from '@/lib/services/public-rees';
import { shareStateOf } from '@/components/content/share-state';

const suite = TEST_DATABASE_URL ? describe : describe.skip;
const both = [true, false];

/** The database's rule that refuses a Ree in this state, or null. */
function refusedBy(ree: { isPublic: boolean; isPublished: boolean; moderated: boolean; deleted: boolean }): string[] {
  const rules: string[] = [];
  if (ree.isPublished && (!ree.isPublic || ree.moderated || ree.deleted)) rules.push('ree_published_public_check');
  if (ree.moderated && ree.isPublic) rules.push('ree_moderated_private_check');
  return rules;
}

/** The rule an insert broke; any other failure is the test's. */
function brokenRule(error: unknown): string {
  for (let at: unknown = error; at instanceof Error; at = at.cause) {
    const { constraint } = at as { constraint?: unknown };
    if (typeof constraint === 'string') return constraint;
  }
  throw error;
}

suite('whether a Ree can be shared', () => {
  it('agrees with its share page in every state the database allows', async () => {
    const name = uniqueName('sharer');
    const { userId } = await createSession({ provider: 'github', subject: name, handle: name, email: `${name}@example.test`, displayName: name, avatarUrl: null }, 'en', '/');
    const states: string[] = [];
    let refused = 0;
    for (const isPublic of both) {
      for (const isPublished of both) {
        for (const moderated of both) {
          for (const deleted of both) {
            const slug = uniqueName('share').toLowerCase();
            const state = { isPublic, isPublished, moderated, deleted };
            const rules = refusedBy(state);
            const values = { ownerId: userId, name: slug, slug, isPublic, isPublished, moderatedAt: moderated ? new Date() : null, deletedAt: deleted ? new Date() : null };
            let broken: string | null = null;
            await db().insert(schema.ree).values(values).catch((error: unknown) => {
              broken = brokenRule(error);
            });
            if (rules.length) {
              expect(rules, JSON.stringify(state)).toContain(broken);
              refused += 1;
              continue;
            }
            expect(broken, JSON.stringify(state)).toBeNull();
            const [ree] = await db().select().from(schema.ree).where(eq(schema.ree.slug, slug));
            const opens = (await publicReeBySlug(slug)) !== null;
            expect(shareStateOf(ree!) === 'public', JSON.stringify(state)).toBe(opens);
            states.push(shareStateOf(ree!));
          }
        }
      }
    }
    expect(refused).toBe(9);
    /* Every state a Ree can be in, and only one of the seven can be shared. */
    expect(states.sort()).toEqual(['deleted', 'deleted', 'deleted', 'moderated', 'private', 'public', 'unpublished']);
  });
});
