import { asc, sql } from 'drizzle-orm';
import { db, schema, type Executor } from '@/lib/infra/db';
import type { SourceRule } from '@/lib/domain/source-policy';

/** One row of the policy table as 来源策略 shows it to everyone. */
export interface PublicSourcePolicyRow {
  domain: string;
  rule: SourceRule;
  /** For `attribution`: the names the intro may credit, any one of them. */
  creditNames: string[];
  reason: string;
}

/**
 * The whole policy table for `/legal/source` (U19: the table is public):
 * 禁止 first, then 需要署名, then the allowed ones, each by domain. Only
 * the domain, its rule, the names an attribution row may be credited by,
 * and its one-sentence reason; who changed it stays in the console.
 */
export async function publicSourcePolicy(executor: Executor = db()): Promise<PublicSourcePolicyRow[]> {
  const table = schema.sourcePolicy;
  return executor
    .select({ domain: table.domain, rule: table.rule, creditNames: table.creditNames, reason: table.reason })
    .from(table)
    .orderBy(sql`case ${table.rule} when 'deny' then 0 when 'attribution' then 1 else 2 end`, asc(table.domain));
}
