/**
 * The static half of the publish check (docs/design/self-test.md §2): the
 * Ree's sources, uploads apart from the web and the web grouped by source
 * policy, what is ready, and the latest self-test with whether it still
 * holds. Free and read-only; the publish dialog, MCP's `check_ree` and the
 * publish itself (which checks again under its lock) all read this.
 */
import { and, count, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { RunSnapshot } from '@/lib/domain/bounty';
import { credits, isFetchedKind, policyFor, sourceHost, type SourcePolicyRow } from '@/lib/domain/source-policy';
import {
  FINISHED_SELF_TEST_STATUSES,
  isFinishedSelfTest,
  isOpenSelfTest,
  OPEN_SELF_TEST_STATUSES,
  publishBlockers,
  qaNumber,
  selfTestValidity,
  SELF_TEST_DAILY_LIMIT,
  SELF_TEST_FEE,
  type CheckFindings,
  type PublishBlocker,
  type SelfTestChecks,
  type SelfTestCitation,
  type SelfTestItemKind,
  type SelfTestItemState,
  type SelfTestStatus,
  type SelfTestValidity,
} from '@/lib/domain/self-test';
import { schema, type Executor } from '@/lib/infra/db';
import { takeSnapshot } from '@/lib/services/bounty-snapshot';
import { ownedRee } from '@/lib/services/rees';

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
  /** `you`: added on the web (or before MCP uploads were recorded); `key`: added over MCP with this key. */
  by: { kind: 'you' } | { kind: 'key'; name: string };
  items: CheckSource[];
}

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
  citations: SelfTestCitation[];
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
  /** The latest self-test, of any status. */
  selfTest: SelfTestView | null;
  /** The latest finished one, when it is not the latest (one errored since): what a publish may rest on. */
  usableSelfTest: SelfTestView | null;
  fee: number;
  runsToday: number;
  dailyLimit: number;
}

/** The policy table, keyed by domain: a handful of rows, read whole. */
export async function sourcePolicies(executor: Executor): Promise<Map<string, SourcePolicyRow>> {
  const rows = await executor.select({ domain: schema.sourcePolicy.domain, rule: schema.sourcePolicy.rule, creditNames: schema.sourcePolicy.creditNames, reason: schema.sourcePolicy.reason }).from(schema.sourcePolicy);
  return new Map(rows.map((row) => [row.domain, row]));
}

type TestRow = typeof schema.reeSelfTest.$inferSelect;

async function testView(executor: Executor, test: TestRow, now: Pick<RunSnapshot, 'knowledge' | 'systemPromptDigest'>): Promise<SelfTestView> {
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
      citations: item.citations,
      checks: item.checks,
      passed: item.passed,
      reason: item.passed === false ? item.reason : null,
    })),
  };
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

/**
 * The publish check of one of the owner's Rees, or null for anyone else's
 * or a deleted one. Sources in the trash are left out; paused, failed and
 * processing ones are listed (they are the Ree's, shown on its page).
 */
export async function publishCheck(executor: Executor, ownerId: string, reeId: string, now = new Date()): Promise<PublishCheck | null> {
  const ree = await ownedRee(executor, ownerId, reeId);
  if (!ree) return null;
  const [rows, policies, snapshot, tests, [runs]] = await Promise.all([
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
        keyName: schema.apiKey.name,
      })
      .from(k)
      .leftJoin(schema.apiKey, eq(schema.apiKey.id, k.addedViaKey))
      .where(and(eq(k.reeId, ree.id), isNull(k.deletedAt)))
      .orderBy(k.createdAt, k.id),
    sourcePolicies(executor),
    takeSnapshot(executor, ree.id, ree.systemPrompt, now),
    executor.select().from(schema.reeSelfTest).where(eq(schema.reeSelfTest.reeId, ree.id)).orderBy(desc(schema.reeSelfTest.createdAt)).limit(10),
    executor
      .select({ n: count() })
      .from(schema.reeSelfTest)
      .where(and(eq(schema.reeSelfTest.reeId, ree.id), gte(schema.reeSelfTest.createdAt, new Date(now.getTime() - 24 * 3_600_000)), inArray(schema.reeSelfTest.status, [...OPEN_SELF_TEST_STATUSES, ...FINISHED_SELF_TEST_STATUSES]))),
  ]);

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

  /* Uploads: one group per way they came in, the web's first. */
  const uploaded = sources.filter((row) => !isFetchedKind(row.kind));
  const uploads: UploadGroup[] = [...groupBy(uploaded, (row) => row.keyName ?? '').entries()]
    .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)))
    .map(([name, items]) => ({ by: name === '' ? { kind: 'you' as const } : { kind: 'key' as const, name }, items: items.map(view) }));

  /* The web: by host, then by the rule that governs it. A source whose address does not parse is unverified under its raw text. */
  const fetched = sources.filter((row) => isFetchedKind(row.kind));
  const web: PublishCheck['web'] = { deny: [], attribution: [], unverified: [], allowed: 0 };
  for (const [host, items] of groupBy(fetched, (row) => sourceHost(row.source) ?? row.source ?? '')) {
    const policy = policyFor(host, policies);
    const group = { domain: host, reason: policy?.reason ?? '', items: items.map(view) };
    if (!policy) web.unverified.push(group);
    else if (policy.rule === 'deny') web.deny.push(group);
    else if (policy.rule === 'attribution') web.attribution.push({ ...group, creditNames: [...policy.creditNames], credited: credits(ree.description, policy.creditNames) });
    else web.allowed += items.length;
  }

  const readiness = {
    total: sources.length,
    ready: sources.filter((row) => row.status === 'ready').length,
    processing: sources.filter((row) => row.status === 'pending' || row.status === 'processing').length,
    failed: sources.filter((row) => row.status === 'failed').length,
    paused: sources.filter((row) => !row.enabled).length,
    sampleQuestions: ree.sampleQuestions.length,
    hasIntro: ree.description.trim() !== '',
  };

  const latest = tests[0] ? await testView(executor, tests[0], snapshot) : null;
  const finished = tests.find((test) => isFinishedSelfTest(test.status));
  const usable = !finished ? null : finished.id === latest?.id ? latest : await testView(executor, finished, snapshot);
  const selfTest: CheckFindings['selfTest'] = latest && isOpenSelfTest(latest.status) ? 'running' : !usable ? 'none' : usable.validity !== 'valid' ? 'stale' : usable.passed ? 'passed' : 'failed';

  const findings: CheckFindings = {
    deniedSources: web.deny.reduce((sum, group) => sum + group.items.length, 0),
    uploads: uploaded.length,
    unverifiedDomains: web.unverified.map((group) => group.domain),
    uncredited: web.attribution.filter((group) => !group.credited).flatMap((group) => group.creditNames.slice(0, 1)),
    processing: readiness.processing,
    /* Sources answers may use: ready and in use (`answerable`). */
    ready: snapshot.knowledge.length,
    selfTest,
  };

  return {
    ree: { id: ree.id, name: ree.name, queryFee: ree.queryFee, isPublic: ree.isPublic, isPublished: ree.isPublished, description: ree.description },
    uploads,
    web,
    readiness,
    findings,
    blockers: publishBlockers(findings),
    selfTest: latest,
    usableSelfTest: usable && usable.id !== latest?.id ? usable : null,
    fee: SELF_TEST_FEE,
    runsToday: runs?.n ?? 0,
    dailyLimit: SELF_TEST_DAILY_LIMIT,
  };
}
