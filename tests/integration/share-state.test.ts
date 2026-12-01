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

suite('whether a Ree can be shared', () => {
  it('agrees with its share page in every state the database allows', async () => {
    const name = uniqueName('sharer');
    const { userId } = await createSession({ provider: 'github', subject: name, handle: name, email: `${name}@example.test`, displayName: name, avatarUrl: null }, 'en', '/');
    const opened: string[] = [];
    let refused = 0;
    for (const isPublic of both) {
      for (const isPublished of both) {
        for (const moderated of both) {
          for (const deleted of both) {
            const slug = uniqueName('share').toLowerCase().replace(/[^a-z0-9-]/g, '-');
            const values = { ownerId: userId, name: slug, slug, isPublic, isPublished, moderatedAt: moderated ? new Date() : null, deletedAt: deleted ? new Date() : null };
            const added = await db().insert(schema.ree).values(values).returning({ id: schema.ree.id }).catch(() => null);
            if (!added) {
              /* A Ree that was taken down cannot be public. */
              expect([isPublic, moderated]).toEqual([true, true]);
              refused += 1;
              continue;
            }
            const [ree] = await db().select().from(schema.ree).where(eq(schema.ree.id, added[0]!.id));
            const opens = (await publicReeBySlug(slug)) !== null;
            expect(shareStateOf(ree!) === 'public', JSON.stringify(values)).toBe(opens);
            if (opens) opened.push(shareStateOf(ree!));
          }
        }
      }
    }
    expect(opened).toEqual(['public']);
    expect(refused).toBe(4);
  });
});
