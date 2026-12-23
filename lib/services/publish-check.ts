/**
 * The static half of the publish check (docs/design/self-test.md §2): the
 * Ree's sources, uploads apart from the web and the web grouped by source
 * policy, what is ready, and the latest self-test with whether it still
 * holds. Free and read-only; the publish dialog, MCP's `check_ree` and the
 * publish itself (which checks again under its lock) all read this.
 */
import { noteReeChange } from '@/lib/services/ree-indexing';
import { and, count, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import type { RunSnapshot } from '@/lib/domain/bounty';
import { classifySource, credits, isFetchedKind, policyDomain, sourceHosts, type SourcePolicyRow } from '@/lib/domain/source-policy';
import {
  COUNTED_SELF_TEST_ERRORS,
  FINISHED_SELF_TEST_STATUSES,
  isOpenSelfTest,
  OPEN_SELF_TEST_STATUSES,
  publishBlockers,
  qaNumber,
  selfTestValidity,
  SELF_TEST_DAILY_LIMIT,
  SELF_TEST_FEE,
  type CheckFindings,
  type PublishBlocker,
  type PublishDomainRecord,
  type PublishTicks,
  type PublishUploadRecord,
  type PublishVia,
  type SelfTestChecks,
  type SelfTestCitation,
  type SelfTestItemKind,
  type SelfTestItemState,
  type SelfTestStatus,
  type SelfTestValidity,
} from '@/lib/domain/self-test';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { isUuid } from '@/lib/domain/list';
import { POST_MAX_ANSWERS } from '@/lib/domain/post';
import { db, schema, type Executor } from '@/lib/infra/db';
import { takeSnapshot } from '@/lib/services/bounty-snapshot';
import { ceilingFor } from '@/lib/services/rate-limit-settings';
import { markPublished, ownedRee, type Ree } from '@/lib/services/rees';

const k = schema.knowledge;

export interface CheckSource {
  id: string;
  kind: string;
  title: string;
  /** The fetched address, for a web source. */
  url: string | null;
  fileSize: number | null;
  chars: number;
  status: 'pending' | 'processing' | 'ready' | 'failed';
  enabled: boolean;
}

export interface UploadGroup {
  /**
   * `you`: added on the web (or before MCP uploads were recorded); `key`:
   * added over MCP with this key -- one group per key, even when two share
   * a name, and still listed under it once the key is revoked.
   */
  by: { kind: 'you' } | { kind: 'key'; id: string; name: string; revoked: boolean };
  items: CheckSource[];
}

/**
 * The web sources one domain governs. A denied or credited group goes by
 * the domain its policy row names (`mas.gov.sg`, whichever of its hosts a
 * source came from); an unverified one by the host first shown for it
 * (`www.mom.gov.sg`; ticks match as the policy table spells it, without
 * `www.`). A source read from several hosts -- it redirected, or a site's
 * entry did -- is listed under each one whose rule applies (§2).
 */
export interface DomainGroup {
  domain: string;
  /** The policy row's sentence, for a denied or credited domain. */
  reason: string;
  items: CheckSource[];
}

export interface SelfTestItemView {
  position: number;
  kind: SelfTestItemKind;
  question: string;
  state: SelfTestItemState;
  answer: string | null;
  /** Without the passages' text, which stays on the server (§8.2). */
  citations: Omit<SelfTestCitation, 'content'>[];
  checks: SelfTestChecks;
  passed: boolean | null;
  reason: string | null;
}

export interface SelfTestView {
  id: string;
  /** `QA-0412`. */
  label: string;
  status: SelfTestStatus;
  errorCode: string | null;
  passed: boolean | null;
  answerPassed: number | null;
  declinePassed: number | null;
  feeCredits: number;
  validity: SelfTestValidity;
  createdAt: string;
  finishedAt: string | null;
  items: SelfTestItemView[];
}

export interface PublishCheck {
  ree: { id: string; name: string; queryFee: number; isPublic: boolean; isPublished: boolean; description: string };
  uploads: UploadGroup[];
  web: {
    /** Grouped by domain like the others; every source in them must go to the trash first. */
    deny: DomainGroup[];
    attribution: (DomainGroup & { creditNames: string[]; credited: boolean })[];
    unverified: DomainGroup[];
    /** `allow` domains: listed nowhere on the page, counted in the total (§4.1). */
    allowed: number;
  };
  readiness: { total: number; ready: number; processing: number; failed: number; paused: number; sampleQuestions: number; hasIntro: boolean };
  findings: CheckFindings;
  /** Before any tick: the dialog recomputes them with its ticks (`publishBlockers`). */
  blockers: PublishBlocker[];
  /**
   * Nothing stands in the way but the owner's ticks, which come with the
   * publish itself, and a finished self-test still holds. A failed one
   * still needs the second confirmation (`force`).
   */
  readyToPublish: boolean;
  /** The latest self-test, of any status. */
  selfTest: SelfTestView | null;
  /** The latest finished one, when it is not the latest (one errored or was cancelled since): what a publish may rest on. */
  usableSelfTest: SelfTestView | null;
  fee: number;
  runsToday: number;
  dailyLimit: number;
  /** For 「发布后发 2 个帖子」 (D14): the owner's daily post limit (null: none) and the most one post can cost. */
  seedPosts: { dailyLimit: number | null; maxCredits: number };
}

/** The policy table, keyed by domain: a handful of rows, read whole. */
export async function sourcePolicies(executor: Executor): Promise<Map<string, SourcePolicyRow>> {
  const rows = await executor.select({ domain: schema.sourcePolicy.domain, rule: schema.sourcePolicy.rule, creditNames: schema.sourcePolicy.creditNames, reason: schema.sourcePolicy.reason }).from(schema.sourcePolicy);
  return new Map(rows.map((row) => [row.domain, row]));
}

type TestRow = typeof schema.reeSelfTest.$inferSelect;

/** A self-test as the publish dialog shows it; `now` decides whether it still holds. */
export async function testView(executor: Executor, test: TestRow, now: Pick<RunSnapshot, 'knowledge' | 'systemPromptDigest'>): Promise<SelfTestView> {
  const items = await executor.select().from(schema.reeSelfTestItem).where(eq(schema.reeSelfTestItem.testId, test.id)).orderBy(schema.reeSelfTestItem.position);
  const citedByPassing = [...new Set(items.filter((item) => item.passed === true).flatMap((item) => item.citations.map((citation) => citation.knowledgeId)))];
  return {
    id: test.id,
    label: qaNumber(test.number),
    status: test.status,
    errorCode: test.errorCode,
    passed: test.passed,
    answerPassed: test.answerPassed,
    declinePassed: test.declinePassed,
    feeCredits: test.feeCredits,
    validity: selfTestValidity({ status: test.status, snapshot: test.snapshot, citedByPassing }, now),
    createdAt: test.createdAt.toISOString(),
    finishedAt: test.finishedAt?.toISOString() ?? null,
    items: items.map((item) => ({
      position: item.position,
      kind: item.kind,
      question: item.question,
      state: item.state,
      answer: item.answer,
      citations: item.citations.map(({ n, chunkId, knowledgeId, title }) => ({ n, chunkId, knowledgeId, title })),
      checks: item.checks,
      passed: item.passed,
      reason: item.passed === false ? item.reason : null,
    })),
  };
}

/** Runs the reads side by side, or one after another (a transaction's connection takes one query at a time). */
async function readAll<T extends readonly (() => PromiseLike<unknown>)[]>(sequential: boolean, reads: T): Promise<{ -readonly [I in keyof T]: Awaited<ReturnType<T[I]>> }> {
  if (!sequential) return (await Promise.all(reads.map((read) => read()))) as { -readonly [I in keyof T]: Awaited<ReturnType<T[I]>> };
  const done: unknown[] = [];
  for (const read of reads) done.push(await read());
  return done as { -readonly [I in keyof T]: Awaited<ReturnType<T[I]>> };
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

/** Blockers the owner clears with a tick on the publish itself. */
const TICK_BLOCKERS: readonly PublishBlocker['code'][] = ['upload_rights', 'domain_rights'];

/**
 * The publish check of one of the owner's Rees, or null for anyone else's
 * or a deleted one. Sources in the trash are left out; paused, failed and
 * processing ones are listed (they are the Ree's, shown on its page).
 * Inside a transaction (the publish's own check) the reads run one after
 * another, as a transaction's connection takes one query at a time.
 */
export async function publishCheck(executor: Executor, ownerId: string, reeId: string, now = new Date()): Promise<PublishCheck | null> {
  return (await checkWithSnapshot(executor, ownerId, reeId, now))?.check ?? null;
}

/** The check and the snapshot it was read against, for a caller that stores one (a self-test's start). */
export async function checkWithSnapshot(executor: Executor, ownerId: string, reeId: string, now = new Date()): Promise<{ check: PublishCheck; snapshot: RunSnapshot } | null> {
  const ree = await ownedRee(executor, ownerId, reeId);
  if (!ree) return null;
  const [rows, origins, policies, snapshot, [latestRow], [finishedRow], [runs]] = await readAll('rollback' in executor, [
    () =>
      executor
        .select({
          id: k.id,
          kind: k.kind,
          title: k.title,
          source: k.source,
          fileSize: k.fileSize,
          chars: sql<number>`char_length(coalesce(${k.content}, ''))`,
          status: k.status,
          enabled: k.enabled,
          keyId: k.addedViaKey,
          keyName: schema.apiKey.name,
          keyRevokedAt: schema.apiKey.revokedAt,
        })
        .from(k)
        .leftJoin(schema.apiKey, eq(schema.apiKey.id, k.addedViaKey))
        .where(and(eq(k.reeId, ree.id), isNull(k.deletedAt)))
        .orderBy(k.createdAt, k.id),
    /* Where each fetched page was finally read from: the origin of every chunk's address, once per source. */
    () =>
      executor
        .selectDistinct({ knowledgeId: schema.chunk.knowledgeId, origin: sql<string | null>`substring(${schema.chunk.locator} ->> 'url' from '^[A-Za-z][A-Za-z0-9+.-]*://[^/?#]+')` })
        .from(schema.chunk)
        .where(and(eq(schema.chunk.reeId, ree.id), sql`${schema.chunk.locator} ? 'url'`)),
    () => sourcePolicies(executor),
    () => takeSnapshot(executor, ree.id, ree.systemPrompt, now),
    () => executor.select().from(schema.reeSelfTest).where(eq(schema.reeSelfTest.reeId, ree.id)).orderBy(desc(schema.reeSelfTest.createdAt), desc(schema.reeSelfTest.number)).limit(1),
    /* Asked for on its own, so any number of errored runs since cannot hide it. */
    () =>
      executor
        .select()
        .from(schema.reeSelfTest)
        .where(and(eq(schema.reeSelfTest.reeId, ree.id), inArray(schema.reeSelfTest.status, [...FINISHED_SELF_TEST_STATUSES])))
        .orderBy(desc(schema.reeSelfTest.createdAt), desc(schema.reeSelfTest.number))
        .limit(1),
    () =>
      executor
        .select({ n: count() })
        .from(schema.reeSelfTest)
        .where(
          and(
            eq(schema.reeSelfTest.reeId, ree.id),
            gte(schema.reeSelfTest.createdAt, new Date(now.getTime() - 24 * 3_600_000)),
            or(inArray(schema.reeSelfTest.status, [...OPEN_SELF_TEST_STATUSES, ...FINISHED_SELF_TEST_STATUSES]), inArray(schema.reeSelfTest.errorCode, [...COUNTED_SELF_TEST_ERRORS])),
          ),
        ),
  ] as const);
  /* The settings are read apart from the executor, inside a transaction or not. */
  const postLimit = await ceilingFor('postsPerDay', ownerId);

  const sources = rows.map((row) => ({ ...row, chars: Number(row.chars) }));
  const view = (row: (typeof sources)[number]): CheckSource => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    url: isFetchedKind(row.kind) ? row.source : null,
    fileSize: row.fileSize,
    chars: row.chars,
    status: row.status,
    enabled: row.enabled,
  });

  /* Uploads: one group per way they came in, the web's first, then each key in the order it first added one. */
  const uploaded = sources.filter((row) => !isFetchedKind(row.kind));
  const uploads: UploadGroup[] = [...groupBy(uploaded, (row) => row.keyId ?? '').entries()]
    .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : 0))
    .map(([keyId, items]) => ({
      by: keyId === '' ? { kind: 'you' as const } : { kind: 'key' as const, id: keyId, name: items[0]!.keyName ?? '', revoked: items[0]!.keyRevokedAt !== null },
      items: items.map(view),
    }));

  /* The web: every source by each host its text came from, under the strictest rule that applies (§2). */
  const fetchedBy = new Map<string, string[]>();
  for (const { knowledgeId, origin } of origins) if (origin) fetchedBy.set(knowledgeId, [...(fetchedBy.get(knowledgeId) ?? []), origin]);
  const fetched = sources.filter((row) => isFetchedKind(row.kind));
  const groups = { deny: new Map<string, DomainGroup>(), attribution: new Map<string, DomainGroup & { creditNames: string[] }>(), unverified: new Map<string, DomainGroup>() };
  const file = <G extends DomainGroup>(into: Map<string, G>, host: string, make: () => G, row: (typeof sources)[number]) => {
    const key = policyDomain(host);
    const group = into.get(key) ?? make();
    into.set(key, group);
    if (!group.items.some((item) => item.id === row.id)) group.items.push(view(row));
  };
  let allowed = 0;
  let deniedSources = 0;
  for (const row of fetched) {
    const verdict = classifySource(sourceHosts(row.source, fetchedBy.get(row.id) ?? []), policies);
    if (verdict.allowed) allowed += 1;
    if (verdict.deny.length) deniedSources += 1;
    /* A policy's groups go by the domain its row names (`mas.gov.sg`, whichever of its hosts a source came from), as the dialog shows them. */
    for (const { row: policy } of verdict.deny) file(groups.deny, policy.domain, () => ({ domain: policy.domain, reason: policy.reason, items: [] }), row);
    for (const { row: policy } of verdict.attribution) file(groups.attribution, policy.domain, () => ({ domain: policy.domain, reason: policy.reason, creditNames: [...policy.creditNames], items: [] }), row);
    for (const host of verdict.unverified) file(groups.unverified, host, () => ({ domain: host, reason: '', items: [] }), row);
  }
  const web: PublishCheck['web'] = {
    deny: [...groups.deny.values()],
    attribution: [...groups.attribution.values()].map((group) => ({ ...group, credited: credits(ree.description, group.creditNames) })),
    unverified: [...groups.unverified.values()],
    allowed,
  };

  const readiness = {
    total: sources.length,
    ready: sources.filter((row) => row.status === 'ready').length,
    processing: sources.filter((row) => row.status === 'pending' || row.status === 'processing').length,
    failed: sources.filter((row) => row.status === 'failed').length,
    paused: sources.filter((row) => !row.enabled).length,
    sampleQuestions: ree.sampleQuestions.length,
    hasIntro: ree.description.trim() !== '',
  };

  const latest = latestRow ? await testView(executor, latestRow, snapshot) : null;
  const usable = !finishedRow ? null : finishedRow.id === latest?.id ? latest : await testView(executor, finishedRow, snapshot);
  const selfTest: CheckFindings['selfTest'] = latest && isOpenSelfTest(latest.status) ? 'running' : !usable ? 'none' : usable.validity !== 'valid' ? 'stale' : usable.passed ? 'passed' : 'failed';

  const findings: CheckFindings = {
    deniedSources,
    uploads: uploaded.length,
    unverifiedDomains: web.unverified.map((group) => group.domain),
    uncredited: web.attribution.filter((group) => !group.credited).flatMap((group) => group.creditNames.slice(0, 1)),
    processing: readiness.processing,
    /* Sources answers may use: ready and in use (`answerable`). */
    ready: snapshot.knowledge.length,
    selfTest,
  };
  const blockers = publishBlockers(findings);

  const check: PublishCheck = {
    ree: { id: ree.id, name: ree.name, queryFee: ree.queryFee, isPublic: ree.isPublic, isPublished: ree.isPublished, description: ree.description },
    uploads,
    web,
    readiness,
    findings,
    blockers,
    readyToPublish: (selfTest === 'passed' || selfTest === 'failed') && blockers.every((blocker) => TICK_BLOCKERS.includes(blocker.code)),
    selfTest: latest,
    usableSelfTest: usable && usable.id !== latest?.id ? usable : null,
    fee: SELF_TEST_FEE,
    runsToday: runs?.n ?? 0,
    dailyLimit: SELF_TEST_DAILY_LIMIT,
    seedPosts: { dailyLimit: postLimit, maxCredits: POST_MAX_ANSWERS * QUERY_BASE_FEE },
  };
  return { check, snapshot };
}

/* ---------------------------------------------------------------- publish */

/** Why a publish was refused (§10); a blocker's own details come with it. */
export type PublishRefusal =
  | { code: 'not_found' | 'moderated' | 'not_public' | 'check_required' | 'self_test_required' | 'self_test_running' | 'self_test_stale' | 'self_test_failed' | 'no_ready_sources' }
  | { code: 'rights_required'; uploads: boolean; domains: string[] }
  | { code: 'denied_sources'; count: number }
  | { code: 'attribution_missing'; names: string[] }
  | { code: 'sources_processing'; count: number };

export type PublishResult = { ok: true; ree: Ree; recordId: string | null } | ({ ok: false } & PublishRefusal);

/**
 * What the owner vouched for. `uploads` names every upload the owner saw
 * under the one tick: the tick holds only if that is still every upload,
 * so one added since (paused or failed, which leaves the self-test valid)
 * asks for the tick again. `domains` as `PublishTicks`.
 */
export interface PublishRights {
  uploads?: readonly string[];
  domains?: readonly string[];
}

/** The owner's upload tick holds: it named exactly the uploads there are now. */
function uploadsVouched(check: PublishCheck, shown: readonly string[] = []): boolean {
  const now = check.uploads.flatMap((group) => group.items.map((item) => item.id));
  const named = new Set(shown);
  return now.length > 0 && named.size === now.length && now.every((id) => named.has(id));
}

export interface PublishInput {
  via: PublishVia;
  apiKeyId?: string | null;
  /** The self-test the owner saw: it must be the one the publish rests on now. */
  selfTestId: string | null;
  /** The owner's ticks, for this publish only. */
  rights: PublishRights;
  /** Published although the self-test failed (the second confirmation); ignored when it passed. */
  force?: boolean;
  seedPosts?: boolean;
}

/** The refusal a standing blocker gives, ticks already applied. */
function refusalOf(blockers: readonly PublishBlocker[]): PublishRefusal | null {
  const ticks = blockers.filter((blocker) => blocker.code === 'upload_rights' || blocker.code === 'domain_rights');
  for (const blocker of blockers) {
    switch (blocker.code) {
      case 'denied_sources':
        return { code: 'denied_sources', count: blocker.count };
      case 'upload_rights':
      case 'domain_rights':
        return { code: 'rights_required', uploads: ticks.some((one) => one.code === 'upload_rights'), domains: ticks.flatMap((one) => (one.code === 'domain_rights' ? one.domains : [])) };
      case 'attribution_missing':
        return { code: 'attribution_missing', names: blocker.names };
      case 'sources_processing':
        return { code: 'sources_processing', count: blocker.count };
      case 'no_ready_sources':
        return { code: 'no_ready_sources' };
      case 'self_test_required':
        return { code: 'self_test_required' };
      case 'self_test_running':
        return { code: 'self_test_running' };
      case 'self_test_stale':
        return { code: 'self_test_stale' };
    }
  }
  return null;
}

/** What the owner vouched for, as it stood: every upload under the one tick, and each website's rule, credit and tick. */
function publishRecord(check: PublishCheck, ticks: PublishTicks): { uploads: PublishUploadRecord[]; domains: PublishDomainRecord[] } {
  const ticked = new Set((ticks.domains ?? []).map(policyDomain));
  const ids = (group: DomainGroup) => group.items.map((item) => item.id);
  return {
    uploads: check.uploads.flatMap((group) => group.items.map((item) => ({ id: item.id, title: item.title, kind: item.kind, viaKey: group.by.kind === 'key' ? group.by.id : null }))),
    domains: [
      ...check.web.deny.map((group) => ({ domain: group.domain, rule: 'deny' as const, sources: ids(group) })),
      ...check.web.attribution.map((group) => ({ domain: group.domain, rule: 'attribution' as const, credited: group.credited, sources: ids(group) })),
      ...check.web.unverified.map((group) => ({ domain: group.domain, rule: 'unverified' as const, ticked: ticked.has(policyDomain(group.domain)), sources: ids(group) })),
    ],
  };
}

/**
 * Publishes one of the owner's Rees through the publish check (§1.3): in
 * one transaction, under the Ree's lock, the check is made again with the
 * owner's ticks, the self-test the owner saw must be the one the publish
 * rests on (finished, still valid; a failed one only with `force`), the
 * publish is recorded (`ree_publish_check`) and the Ree goes public. An
 * already published Ree is handed back as it is, recording nothing.
 */
export async function publishWithCheck(ownerId: string, reeId: string, input: PublishInput, now = new Date()): Promise<PublishResult> {
  if (!isUuid(reeId)) return { ok: false, code: 'not_found' };
  const result = await db().transaction(async (tx): Promise<PublishResult> => {
    const [target] = await tx.select().from(schema.ree).where(and(eq(schema.ree.id, reeId), eq(schema.ree.ownerId, ownerId), isNull(schema.ree.deletedAt))).for('update');
    if (!target) return { ok: false, code: 'not_found' };
    if (target.moderatedAt) return { ok: false, code: 'moderated' };
    if (!target.isPublic) return { ok: false, code: 'not_public' };
    if (target.isPublished) return { ok: true, ree: target, recordId: null };
    if (!input.selfTestId || !isUuid(input.selfTestId)) return { ok: false, code: 'check_required' };
    /*
     * Hold the knowledge still until this commits: a source added, rewritten,
     * restored or re-read meanwhile would be published unchecked, on a
     * self-test that no longer matches. A new source waits on the Ree's row
     * (its foreign key); these locks make edits of the existing ones, and
     * their new chunks, wait too.
     */
    await tx.select({ id: schema.knowledge.id }).from(schema.knowledge).where(eq(schema.knowledge.reeId, reeId)).orderBy(schema.knowledge.id).for('update');
    const check = await publishCheck(tx, ownerId, reeId, now);
    if (!check) return { ok: false, code: 'not_found' };
    const ticks: PublishTicks = { uploads: uploadsVouched(check, input.rights.uploads), domains: input.rights.domains ?? [] };
    const refused = refusalOf(publishBlockers(check.findings, ticks));
    if (refused) return { ok: false, ...refused };
    /* The run the publish rests on: the latest finished one, still valid (the blockers above say so). */
    const resting = check.usableSelfTest ?? check.selfTest;
    if (!resting || resting.id !== input.selfTestId) return { ok: false, code: 'self_test_stale' };
    const passed = resting.passed === true;
    if (!passed && input.force !== true) return { ok: false, code: 'self_test_failed' };
    /* The uploads recorded are the ones the owner named: the tick held, so they are every upload there is. */
    const record = publishRecord(check, ticks);
    const [row] = await tx
      .insert(schema.reePublishCheck)
      .values({
        reeId,
        userId: ownerId,
        via: input.via,
        apiKeyId: input.via === 'mcp' ? (input.apiKeyId ?? null) : null,
        selfTestId: resting.id,
        selfTestPassed: passed,
        forced: !passed,
        uploadRights: record.uploads.length > 0 ? ticks.uploads === true : null,
        uploads: record.uploads,
        domains: record.domains,
        seedPosts: input.seedPosts === true,
        createdAt: now,
      })
      .returning({ id: schema.reePublishCheck.id });
    return { ok: true, ree: await markPublished(tx, ownerId, reeId, now), recordId: row!.id };
  });
  /* Published just now (a record was made): its page is new to search engines (ree-indexing.ts). */
  if (result.ok && result.recordId) noteReeChange({ ...result.ree, isPublished: false }, result.ree);
  return result;
}
