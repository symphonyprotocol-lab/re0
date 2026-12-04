import { sql } from 'drizzle-orm';
import { db, schema } from '@/lib/infra/db';
import { ASKED, askedByOthers } from '@/lib/services/ree-counts';

export interface ReePageFigures {
  /** Questions other people asked it in the last seven days, answered or not: the same questions the public answer count is made of. */
  askedThisWeek: number;
  /** How much text its ready sources hold, in characters. Never the text. */
  characters: number;
  createdAt: Date;
}

const WEEK_MS = 7 * 86_400_000;

/** What a public Ree's page shows beyond its card's figures (设计稿 v47 Ree 页: 本周提问, 约 N 字, and the owner's 建于). */
export async function reePageFigures(ree: { id: string; ownerId: string }, now = new Date()): Promise<ReePageFigures> {
  const since = new Date(now.getTime() - WEEK_MS);
  const result = await db().execute<{ asked: number; characters: string | number; created: string | Date }>(sql`select
      (select count(*)::int from ${schema.postAnswer} a join ${schema.post} p on p.id = a.post_id
        where a.ree_id = ${ree.id} and ${ASKED} and a.created_at >= ${since.toISOString()} and ${askedByOthers(sql`${ree.ownerId}::uuid`)}) as asked,
      (select coalesce(sum(char_length(k.content)), 0)::bigint from ${schema.knowledge} k
        where k.ree_id = ${ree.id} and k.status = 'ready' and k.enabled and k.deleted_at is null) as characters,
      (select r.created_at from ${schema.ree} r where r.id = ${ree.id}) as created`);
  const row = result.rows[0]!;
  return { askedThisWeek: Number(row.asked), characters: Number(row.characters), createdAt: new Date(row.created) };
}
