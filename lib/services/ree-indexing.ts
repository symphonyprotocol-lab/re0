import { and, eq } from 'drizzle-orm';
import { db, schema } from '@/lib/infra/db';
import { queueIndexNow } from '@/lib/infra/indexnow';
import { indexedUrls, reeContentLocale } from '@/lib/seo';
import { hasAnsweredExample } from '@/lib/services/posts';

/*
 * Telling search engines (IndexNow, lib/infra/indexnow.ts) about a public
 * Ree's page: when it appears (published, restored), when what a search
 * result shows of it changes (its name or description), and when it goes
 * away (unpublished, made private, taken down, deleted). Each place that
 * changes a Ree's row hands the row before and after to `noteReeChange`,
 * which only compares the two: nothing is read or sent on the owner's or
 * the administrator's request.
 */

type Row = { id: string; name: string; description: string; isPublic: boolean; isPublished: boolean; moderatedAt: Date | null; deletedAt: Date | null };

/** `publicRee()` (lib/services/explore.ts) of a row in hand: the Rees that have a public page and are in the sitemap. */
function listed(ree: Row): boolean {
  return ree.isPublic && ree.isPublished && ree.moderatedAt === null && ree.deletedAt === null;
}

/** Whether a change to a Ree is one a search engine should hear of: its page came or went, or was there throughout with another name or description. */
export function reeIndexChanged(before: Row, after: Row): boolean {
  const was = listed(before);
  const is = listed(after);
  return was !== is || (is && (before.name !== after.name || before.description !== after.description));
}

export function noteReeChange(before: Row, after: Row): void {
  if (reeIndexChanged(before, after)) queueIndexNow(`ree:${after.id}`, () => reeIndexUrls(after.id));
}

/**
 * A Ree's canonical addresses, as the sitemap lists them (lib/sitemaps.ts):
 * the English page of an official Ree, the page in each language of anyone
 * else's. A Ree that is public now is submitted only if its page is one a
 * search engine is asked to index: one with an answered question to show
 * (posts.ts `hasAnsweredExample`); without one the page says `noindex`,
 * and nothing is submitted. A Ree that is not public is submitted: its
 * page went away, and is fetched once more and found gone.
 */
export async function reeIndexUrls(id: string): Promise<string[]> {
  const [row] = await db()
    .select({ slug: schema.ree.slug, role: schema.user.role, isPublic: schema.ree.isPublic, isPublished: schema.ree.isPublished, moderatedAt: schema.ree.moderatedAt, deletedAt: schema.ree.deletedAt })
    .from(schema.ree)
    .innerJoin(schema.user, eq(schema.user.id, schema.ree.ownerId))
    .where(eq(schema.ree.id, id))
    .limit(1);
  if (!row) return [];
  if (row.isPublic && row.isPublished && row.moderatedAt === null && row.deletedAt === null) {
    const indexable = await db().select({ id: schema.ree.id }).from(schema.ree).where(and(eq(schema.ree.id, id), hasAnsweredExample())).limit(1);
    if (indexable.length === 0) return [];
  }
  return indexedUrls(`/r/${row.slug}`, reeContentLocale(row));
}
