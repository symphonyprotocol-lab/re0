/**
 * Publishing a Ree for a test that is about something else. The site
 * publishes only through the publish check (`publishWithCheck`,
 * docs/design/self-test.md §1.3), which needs a finished self-test; a test
 * that only needs a published Ree sets it up here instead, as publishing
 * did before the check: owned, public and not taken down, then
 * `markPublished` (with the first-Ree reward). Its modules are loaded on
 * the first call, after the test has pointed the database at its own.
 */
import { and, eq, isNull } from 'drizzle-orm';

export async function publishForTest(ownerId: string, id: string) {
  const { db, schema } = await import('@/lib/infra/db');
  const { markPublished, ReePublicationError } = await import('@/lib/services/rees');
  return db().transaction(async (tx) => {
    const [current] = await tx.select().from(schema.ree).where(and(eq(schema.ree.id, id), eq(schema.ree.ownerId, ownerId), isNull(schema.ree.deletedAt))).for('update');
    if (!current) return null;
    if (current.moderatedAt) throw new ReePublicationError('moderated');
    if (!current.isPublic) throw new ReePublicationError('not_public');
    if (current.isPublished) return current;
    return markPublished(tx, ownerId, id);
  });
}
