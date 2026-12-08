/**
 * Bounties for everyone (docs/design/bounties.md §7.1, §8.1, phase 4): the
 * public list and page, what a signed-in person sees of their own entry and
 * runs, entering, withdrawing, and a run's progress.
 *
 * The hidden questions are never read here (§3.6): every query names its
 * columns, and of `bounty_question` only the count is taken. A run's answers
 * are counted, never read. Entering locks the bounty, then the Ree, then
 * writes the entry (§2.2), so it never races a takedown, a delete or another
 * entry of the same Ree or person.
 */
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  ACTIVE_ENTRY_STATUSES,
  BOUNTY_DEFAULTS,
  BOUNTY_LIMITS,
  COUNTED_RUN_STATUSES,
  OPEN_RUN_STATUSES,
  cooldownEndsAt,
  entryRefusal,
  keepsReeOut,
  placesLeft,
  runsLeft,
  type AppealKind,
  type AppealStatus,
  type BountyStatus,
  type BountySubject,
  type BountyText,
  type EntryContext,
  type EntryRefusal,
  type EntryStatus,
  type RunStatus,
} from '@/lib/domain/bounty';
import { allocate, availableOf, InsufficientCredits, type SpendableGrant } from '@/lib/domain/credits';
import { likePattern } from '@/lib/domain/list';
import type { GrantSource } from '@/lib/constants';
import { db, schema, type Executor } from '@/lib/infra/db';
import { isBountyStaff, lockEntry } from '@/lib/services/bounty-places';
import { grantsOf } from '@/lib/services/credits';
import { publicRee } from '@/lib/services/explore';
import { answerable } from '@/lib/services/retrieval';

const { bounty, bountyEntry, bountyRun, bountyRunAnswer, bountyAppeal, bountyBan, bountyQuestion, ree, knowledge } = schema;

/** Only these three are listed (§7.1). A paused or cancelled bounty keeps its page; a draft has none. */
export const LISTED_STATUSES = ['live', 'full', 'ended'] as const satisfies readonly BountyStatus[];
const VISIBLE_STATUSES = ['live', 'full', 'paused', 'ended', 'cancelled'] as const satisfies readonly BountyStatus[];

export const BOUNTY_SORTS = ['deadline', 'reward', 'fee'] as const;
export type BountySort = (typeof BOUNTY_SORTS)[number];

/** A bounty as the list's card shows it. Dates are ISO strings, so the page hands it to the browser as it is. */
export interface PublicBountyCard {
  id: string;
  slug: string;
  status: BountyStatus;
  subject: BountySubject;
  title: BountyText;
  scope: BountyText;
  rewardCredits: number;
  runFeeCredits: number;
  maxWinners: number;
  placesLeft: number;
  deadlineAt: string;
  questionCount: number;
  maxRunsPerUser: number;
}

export interface BountyWinner {
  reeId: string;
  slug: string;
  name: string;
  avatar: string | null;
  cover: string | null;
  color: string;
  owner: string;
  /** When its passing run finished. */
  passedAt: string | null;
}

/** A bounty's public page: the card, the brief, the numbers its rules quote, who entered and who won. Never a question. */
export interface PublicBounty extends PublicBountyCard {
  brief: BountyText;
  knowledgePoints: BountyText[];
  lang: 'zh' | 'en';
  runCooldownMinutes: number;
  keepPublicDays: number;
  publishedAt: string | null;
  briefUpdatedAt: string | null;
  cancelReason: string | null;
  /** People who entered, whatever became of their entry. */
  entrants: number;
  /** The reward pool (Q15). */
  pool: number;
  /** Winners whose Ree is still public; `awarded` counts every winner. */
  winners: BountyWinner[];
  awarded: number;
}

/* The card's columns: never a question, only how many there are. A subquery names the outer table's columns itself: drizzle leaves a lone table's columns unqualified, and inside the subquery they would be its own. */
const cardColumns = {
  id: bounty.id,
  slug: bounty.slug,
  status: bounty.status,
  subject: bounty.subject,
  title: bounty.title,
  scope: bounty.scope,
  rewardCredits: bounty.rewardCredits,
  runFeeCredits: bounty.runFeeCredits,
  maxWinners: bounty.maxWinners,
  slotsTaken: bounty.slotsTaken,
  deadlineAt: bounty.deadlineAt,
  maxRunsPerUser: bounty.maxRunsPerUser,
  questionCount: sql<number>`(select count(*)::int from ${bountyQuestion} q where q.bounty_id = ${bounty}.id)`,
};

type BountyRow = typeof bounty.$inferSelect;
type CardRow = Pick<BountyRow, 'id' | 'slug' | 'status' | 'subject' | 'title' | 'scope' | 'rewardCredits' | 'runFeeCredits' | 'maxWinners' | 'slotsTaken' | 'deadlineAt' | 'maxRunsPerUser'> & { questionCount: number };

function cardOf(row: CardRow): PublicBountyCard {
  return {
    id: row.id,
    slug: row.slug,
    status: row.status,
    subject: row.subject,
    title: row.title,
    scope: row.scope,
    rewardCredits: row.rewardCredits,
    runFeeCredits: row.runFeeCredits,
    maxWinners: row.maxWinners,
    placesLeft: placesLeft(row),
    deadlineAt: row.deadlineAt.toISOString(),
    questionCount: Number(row.questionCount),
    maxRunsPerUser: row.maxRunsPerUser,
  };
}

const GROUP: Partial<Record<BountyStatus, number>> = { live: 0, full: 1, ended: 2 };

/** The list's order: live, then full, then ended (§7.1), each in the chosen order; ties by deadline, the latest ended first. */
export function orderBounties<T extends Pick<PublicBountyCard, 'id' | 'status' | 'deadlineAt' | 'rewardCredits' | 'runFeeCredits'>>(items: readonly T[], sort: BountySort): T[] {
  const within = (a: T, b: T) => {
    if (sort === 'reward' && a.rewardCredits !== b.rewardCredits) return b.rewardCredits - a.rewardCredits;
    if (sort === 'fee' && a.runFeeCredits !== b.runFeeCredits) return a.runFeeCredits - b.runFeeCredits;
    const byDeadline = a.deadlineAt.localeCompare(b.deadlineAt);
    if (byDeadline !== 0) return a.status === 'ended' ? -byDeadline : byDeadline;
    return a.id < b.id ? -1 : 1;
  };
  return [...items].sort((a, b) => (GROUP[a.status] ?? 3) - (GROUP[b.status] ?? 3) || within(a, b));
}

export function parseBountySort(value: unknown): BountySort {
  return typeof value === 'string' && (BOUNTY_SORTS as readonly string[]).includes(value) ? (value as BountySort) : 'deadline';
}

/** The list (§7.1): live, full and ended bounties, only `subject`'s when given, in `sort` order. `live` counts every live one; `subjects`, the subjects any listed one has. */
export async function listPublicBounties(options: { subject?: BountySubject | null; sort?: BountySort } = {}): Promise<{ items: PublicBountyCard[]; live: number; subjects: BountySubject[] }> {
  const rows = await db().select(cardColumns).from(bounty).where(inArray(bounty.status, [...LISTED_STATUSES])).orderBy(asc(bounty.deadlineAt)).limit(500);
  const all = rows.map(cardOf);
  const items = options.subject ? all.filter((item) => item.subject === options.subject) : all;
  return {
    items: orderBounties(items, options.sort ?? 'deadline'),
    live: all.filter((item) => item.status === 'live').length,
    subjects: [...new Set(all.map((item) => item.subject))],
  };
}

/** A listed bounty with its brief: its card and what a Ree is built from (MCP `list_bounties`). Never a question. */
export type BountyBrief = PublicBountyCard &
  Pick<PublicBounty, 'brief' | 'knowledgePoints' | 'lang' | 'runCooldownMinutes' | 'keepPublicDays' | 'publishedAt' | 'briefUpdatedAt' | 'cancelReason'>;

/**
 * The listed bounties of `statuses`, with their briefs, in one query: only
 * `subject`'s when given, and with `query` those whose title, scope or a
 * knowledge point contains it, in either language. `total` counts every
 * match, `items` the first `limit` in `sort` order; `live` and `subjects`
 * are the whole list's, as `listPublicBounties` gives them.
 */
export async function listBountyBriefs(options: {
  statuses: readonly (typeof LISTED_STATUSES)[number][];
  subject?: BountySubject | null;
  query?: string;
  sort?: BountySort;
  limit: number;
}): Promise<{ items: BountyBrief[]; total: number; live: number; subjects: BountySubject[] }> {
  const pattern = options.query ? likePattern(options.query) : null;
  const rows = await db()
    .select({
      ...cardColumns,
      brief: bounty.brief,
      knowledgePoints: bounty.knowledgePoints,
      lang: bounty.lang,
      runCooldownMinutes: bounty.runCooldownMinutes,
      keepPublicDays: bounty.keepPublicDays,
      publishedAt: bounty.publishedAt,
      briefUpdatedAt: bounty.briefUpdatedAt,
      cancelReason: bounty.cancelReason,
    })
    .from(bounty)
    .where(
      and(
        inArray(bounty.status, [...options.statuses]),
        options.subject ? eq(bounty.subject, options.subject) : undefined,
        pattern
          ? sql`(${bounty.title}->>'zh' ilike ${pattern} or ${bounty.title}->>'en' ilike ${pattern} or ${bounty.scope}->>'zh' ilike ${pattern} or ${bounty.scope}->>'en' ilike ${pattern}
              or exists (select 1 from jsonb_array_elements(${bounty.knowledgePoints}) point where point->>'zh' ilike ${pattern} or point->>'en' ilike ${pattern}))`
          : undefined,
      ),
    )
    .orderBy(asc(bounty.deadlineAt))
    .limit(500);
  const items = rows.map((row) => ({
    ...cardOf(row),
    brief: row.brief,
    knowledgePoints: row.knowledgePoints,
    lang: row.lang,
    runCooldownMinutes: row.runCooldownMinutes,
    keepPublicDays: row.keepPublicDays,
    publishedAt: isoOrNull(row.publishedAt),
    briefUpdatedAt: isoOrNull(row.briefUpdatedAt),
    cancelReason: row.status === 'cancelled' ? row.cancelReason : null,
  }));
  const listed = await db().select({ status: bounty.status, subject: bounty.subject }).from(bounty).where(inArray(bounty.status, [...LISTED_STATUSES]));
  return {
    items: orderBounties(items, options.sort ?? 'deadline').slice(0, options.limit),
    total: items.length,
    live: listed.filter((row) => row.status === 'live').length,
    subjects: [...new Set(listed.map((row) => row.subject))],
  };
}

/** One bounty's public page, by its address; null for a draft or none. */
export async function publicBounty(slug: string): Promise<PublicBounty | null> {
  const [row] = await db()
    .select({
      ...cardColumns,
      brief: bounty.brief,
      knowledgePoints: bounty.knowledgePoints,
      lang: bounty.lang,
      runCooldownMinutes: bounty.runCooldownMinutes,
      keepPublicDays: bounty.keepPublicDays,
      publishedAt: bounty.publishedAt,
      briefUpdatedAt: bounty.briefUpdatedAt,
      cancelReason: bounty.cancelReason,
      budgetCredits: bounty.budgetCredits,
    })
    .from(bounty)
    .where(and(eq(bounty.slug, slug), inArray(bounty.status, [...VISIBLE_STATUSES])))
    .limit(1);
  if (!row) return null;
  const [entrants] = await db().select({ n: sql<number>`count(distinct ${bountyEntry.userId})::int` }).from(bountyEntry).where(eq(bountyEntry.bountyId, row.id));
  const [awarded] = await db().select({ n: count() }).from(bountyEntry).where(and(eq(bountyEntry.bountyId, row.id), eq(bountyEntry.status, 'awarded')));
  const winners = await db()
    .select({ reeId: ree.id, slug: ree.slug, name: ree.name, avatar: ree.avatarBlob, cover: ree.coverBlob, color: ree.color, owner: schema.user.name, passedAt: bountyRun.finishedAt })
    .from(bountyEntry)
    .innerJoin(ree, eq(ree.id, bountyEntry.reeId))
    .innerJoin(schema.user, eq(schema.user.id, ree.ownerId))
    .leftJoin(bountyRun, eq(bountyRun.id, bountyEntry.passingRunId))
    .where(and(eq(bountyEntry.bountyId, row.id), eq(bountyEntry.status, 'awarded'), publicRee()))
    .orderBy(asc(bountyEntry.awardedAt));
  return {
    ...cardOf(row),
    brief: row.brief,
    knowledgePoints: row.knowledgePoints,
    lang: row.lang,
    runCooldownMinutes: row.runCooldownMinutes,
    keepPublicDays: row.keepPublicDays,
    publishedAt: isoOrNull(row.publishedAt),
    briefUpdatedAt: isoOrNull(row.briefUpdatedAt),
    cancelReason: row.status === 'cancelled' ? row.cancelReason : null,
    entrants: Number(entrants?.n ?? 0),
    pool: row.budgetCredits,
    winners: winners.map((winner) => ({ ...winner, passedAt: isoOrNull(winner.passedAt) })),
    awarded: awarded?.n ?? 0,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A visible bounty's slug from its id (notices carry the id), else null. */
export async function bountySlugOf(id: string): Promise<string | null> {
  if (!UUID.test(id)) return null;
  const [row] = await db()
    .select({ slug: bounty.slug })
    .from(bounty)
    .where(and(eq(bounty.id, id), inArray(bounty.status, [...VISIBLE_STATUSES])))
    .limit(1);
  return row?.slug ?? null;
}

/* ------------------------------------------------------------- the viewer */

export interface ViewerEntry {
  id: string;
  status: EntryStatus;
  reeId: string;
  reeName: string;
  reeSlug: string;
  /** Public and published, not taken down: what collecting needs. */
  reePublic: boolean;
  createdAt: string;
  slotHeldUntil: string | null;
  reviewDueAt: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  approvedAt: string | null;
  awardedAt: string | null;
  keepPublicUntil: string | null;
  rejections: number;
  /** Why it was last rejected, from its `bounty_rejected` notice: `review` (an admin's, `reviewNote` says why) or one re0 applied; null if not known. */
  rejectReason: RejectReason | null;
}

export interface ViewerRun {
  id: string;
  status: RunStatus;
  totalCount: number;
  /** Questions answered so far: how many, never which or how. */
  done: number;
  passedCount: number | null;
  score: number | null;
  feeCredits: number;
  createdAt: string;
  finishedAt: string | null;
  /** When its snapshot was taken, and how many sources it holds. */
  snapshotAt: string;
  snapshotSources: number;
  /** Which balances its fee came out of. */
  paidFrom: { source: GrantSource; amount: number }[];
  /** Why it ended early, when the page has words for it; any other code stays on the server. */
  errorCode: RunEndCode | null;
}

/** The early ends a person is told about (phase 3): their Ree deleted or taken down mid-run, or a run left queued too long. */
/** The `bounty_rejected` notice's reasons (§10.1, §11.3). */
export const REJECT_REASONS = ['review', 'more_lapsed', 'not_public', 'ree_deleted', 'account_disabled', 'banned'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];
const rejectReasonOf = (value: unknown): RejectReason | null => ((REJECT_REASONS as readonly unknown[]).includes(value) ? (value as RejectReason) : null);

export const RUN_END_CODES = ['ree_gone', 'ree_taken_down', 'queue_timeout'] as const;
export type RunEndCode = (typeof RUN_END_CODES)[number];
const runEndCode = (code: string | null): RunEndCode | null => ((RUN_END_CODES as readonly string[]).includes(code ?? '') ? (code as RunEndCode) : null);

export interface ViewerAppeal {
  id: string;
  kind: AppealKind;
  entryId: string;
  runId: string | null;
  rejectionNo: number | null;
  status: AppealStatus;
  note: string;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
}

/** One of the viewer's Rees in the enter dialog: whether it may enter, and if not why. */
export interface ViewerRee {
  id: string;
  name: string;
  avatar: string | null;
  color: string;
  sources: number;
  ready: number;
  isPublic: boolean;
  isPublished: boolean;
  refusal: EntryRefusal | null;
  /** The other bounty it is in, or the one it won. */
  other: BountyText | null;
}

export type SpendSource = 'plan' | 'welcome' | 'pack';

export interface ViewerState {
  /** Why this person may not enter at all, whichever Ree: staff, barred, closed, or already in. */
  refusal: EntryRefusal | null;
  entry: ViewerEntry | null;
  /** This entry's runs, the latest first. */
  runs: ViewerRun[];
  runsUsed: number;
  runsLeft: number;
  cooldownEndsAt: string | null;
  appeals: ViewerAppeal[];
  appealsLeft: number;
  /** The first page of their Rees, those that may enter first (`REE_PAGE`); `reesMore` when there are more, which `viewerRees` pages and searches. */
  rees: ViewerRee[];
  reesMore: boolean;
  /** What can pay a run now, by source. */
  balance: Record<SpendSource, number>;
  /** Where the fee would come from now and what each source keeps; null when the balance cannot cover it. */
  payFrom: { source: GrantSource; amount: number; left: number }[] | null;
}

const isoOrNull = (value: Date | string | null) => (value ? new Date(value).toISOString() : null);

/** Where `fee` would come from now, by source in the spend order (O6), and what each source keeps after. */
export function payFromOf(grants: readonly SpendableGrant[], fee: number, now: Date): ViewerState['payFrom'] {
  try {
    const parts = new Map<GrantSource, number>();
    for (const part of allocate(grants, fee, now)) parts.set(part.source, (parts.get(part.source) ?? 0) + part.amount);
    return [...parts].map(([source, amount]) => ({ source, amount, left: availableOf(grants, now, [source]) - amount }));
  } catch (error) {
    if (error instanceof InsufficientCredits) return null;
    throw error;
  }
}

type ViewerBounty = Pick<PublicBounty, 'id' | 'status' | 'deadlineAt' | 'runFeeCredits' | 'maxRunsPerUser' | 'runCooldownMinutes'>;

/** The enter dialog shows this many of a person's Rees at a time. */
export const REE_PAGE = 50;

/** What entering checks of the person, whichever Ree. */
interface Entrant {
  userId: string;
  staff: boolean;
  banned: boolean;
  hasActiveEntry: boolean;
}

async function entrantOf(executor: Executor, userId: string, hasActiveEntry: boolean): Promise<Entrant> {
  const staff = await isBountyStaff(executor, userId);
  const [ban] = await executor.select({ userId: bountyBan.userId }).from(bountyBan).where(eq(bountyBan.userId, userId)).limit(1);
  return { userId, staff, banned: Boolean(ban), hasActiveEntry };
}

type ContextOf = (overrides?: Partial<EntryContext['ree']>) => EntryContext;

/** `entryRefusal`'s input for this person and bounty, with one of their Rees, or a Ree that may enter. */
function contextFor(item: Pick<ViewerBounty, 'status' | 'deadlineAt'>, who: Entrant): ContextOf {
  return (overrides = {}) => ({
    bounty: { status: item.status, deadlineAt: new Date(item.deadlineAt) },
    user: { id: who.userId, role: who.staff ? 'official' : 'normal', disabled: false, banned: who.banned, administrator: false },
    hasActiveEntry: who.hasActiveEntry,
    ree: { ownerId: who.userId, deletedAt: null, moderatedAt: null, readySources: 1, inOtherBounty: false, hasWon: false, enteredHereBefore: false, ...overrides },
  });
}

/**
 * A page of the person's Rees for the enter dialog, each with why it may
 * not enter: those that may first (so the first page has one if any can),
 * then the most recently changed. `q` matches the name or the handle.
 */
async function reePage(
  executor: Executor,
  userId: string,
  item: Pick<ViewerBounty, 'id'>,
  context: ContextOf,
  page: { q?: string; offset?: number },
  now: Date,
): Promise<{ rees: ViewerRee[]; more: boolean }> {
  const q = page.q?.trim() ?? '';
  const mayEnter = sql`case when ${ree}.moderated_at is null
    and exists (select 1 from ${knowledge} k where k.ree_id = ${ree}.id and k.status = 'ready' and k.enabled and k.deleted_at is null)
    and not exists (select 1 from ${bountyEntry} e where e.ree_id = ${ree}.id and (e.bounty_id = ${item.id} or e.status in (${sql.join(
      ACTIVE_ENTRY_STATUSES.map((status) => sql`${status}`),
      sql`, `,
    )})))
    then 0 else 1 end`;
  const rows = await executor
    .select({
      id: ree.id,
      name: ree.name,
      avatar: ree.avatarBlob,
      color: ree.color,
      isPublic: ree.isPublic,
      isPublished: ree.isPublished,
      moderatedAt: ree.moderatedAt,
      sources: sql<number>`(select count(*)::int from ${knowledge} k where k.ree_id = ${ree}.id and k.deleted_at is null)`,
      ready: sql<number>`(select count(*)::int from ${knowledge} k where k.ree_id = ${ree}.id and k.status = 'ready' and k.enabled and k.deleted_at is null)`,
    })
    .from(ree)
    .where(and(eq(ree.ownerId, userId), isNull(ree.deletedAt), q ? or(ilike(ree.name, likePattern(q)), ilike(ree.slug, likePattern(q.replace(/^@/, '')))) : undefined))
    .orderBy(mayEnter, desc(ree.updatedAt), asc(ree.id))
    .offset(Math.max(0, Math.floor(page.offset ?? 0)))
    .limit(REE_PAGE + 1);
  const reeRows = rows.slice(0, REE_PAGE);
  const ids = reeRows.map((row) => row.id);
  const elsewhere = ids.length
    ? await executor
        .select({ reeId: bountyEntry.reeId, bountyId: bountyEntry.bountyId, status: bountyEntry.status, title: bounty.title })
        .from(bountyEntry)
        .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
        .where(inArray(bountyEntry.reeId, ids))
    : [];
  const rees = reeRows.map((row) => {
    const other = elsewhere.find((entry) => entry.reeId === row.id && entry.bountyId !== item.id && keepsReeOut(entry));
    const won = elsewhere.find((entry) => entry.reeId === row.id && entry.status === 'awarded');
    const enteredHereBefore = elsewhere.some((entry) => entry.reeId === row.id && entry.bountyId === item.id);
    const refusal = entryRefusal(context({ moderatedAt: row.moderatedAt, readySources: row.ready, inOtherBounty: Boolean(other), hasWon: Boolean(won), enteredHereBefore }), now);
    return { id: row.id, name: row.name, avatar: row.avatar, color: row.color, sources: row.sources, ready: row.ready, isPublic: row.isPublic, isPublished: row.isPublished, refusal, other: (won ?? other)?.title ?? null };
  });
  return { rees, more: rows.length > REE_PAGE };
}

/** More of the person's Rees for the enter dialog (`GET /api/bounties/[slug]/rees`): the page from `offset`, or those matching `q`. */
export async function viewerRees(userId: string, item: ViewerBounty, page: { q?: string; offset?: number }, now = new Date()): Promise<{ rees: ViewerRee[]; more: boolean }> {
  const executor = db();
  const [active] = await executor
    .select({ id: bountyEntry.id })
    .from(bountyEntry)
    .where(and(eq(bountyEntry.bountyId, item.id), eq(bountyEntry.userId, userId), inArray(bountyEntry.status, [...ACTIVE_ENTRY_STATUSES])))
    .limit(1);
  return reePage(executor, userId, item, contextFor(item, await entrantOf(executor, userId, Boolean(active))), page, now);
}

/** Everything a signed-in person sees of their own part in a bounty (§7.1): their entry, its runs and appeals, and which of their Rees may enter. */
export async function viewerState(userId: string, item: ViewerBounty, now = new Date()): Promise<ViewerState> {
  const executor = db();
  const entries = await executor
    .select({
      id: bountyEntry.id,
      status: bountyEntry.status,
      reeId: bountyEntry.reeId,
      reeName: ree.name,
      reeSlug: ree.slug,
      reePublic: sql<boolean>`(${ree.isPublic} and ${ree.isPublished} and ${ree.moderatedAt} is null and ${ree.deletedAt} is null)`,
      createdAt: bountyEntry.createdAt,
      slotHeldUntil: bountyEntry.slotHeldUntil,
      reviewDueAt: bountyEntry.reviewDueAt,
      reviewNote: bountyEntry.reviewNote,
      reviewedAt: bountyEntry.reviewedAt,
      approvedAt: bountyEntry.approvedAt,
      awardedAt: bountyEntry.awardedAt,
      keepPublicUntil: bountyEntry.keepPublicUntil,
      rejections: bountyEntry.rejections,
    })
    .from(bountyEntry)
    .innerJoin(ree, eq(ree.id, bountyEntry.reeId))
    .where(and(eq(bountyEntry.bountyId, item.id), eq(bountyEntry.userId, userId)))
    .orderBy(desc(bountyEntry.createdAt));
  const isActive = (status: EntryStatus) => (ACTIVE_ENTRY_STATUSES as readonly EntryStatus[]).includes(status);
  const mine = and(eq(bountyRun.bountyId, item.id), eq(bountyRun.userId, userId));
  const appealRows = await executor
    .select({
      id: bountyAppeal.id,
      kind: bountyAppeal.kind,
      entryId: bountyAppeal.entryId,
      runId: bountyAppeal.runId,
      rejectionNo: bountyAppeal.rejectionNo,
      status: bountyAppeal.status,
      note: bountyAppeal.note,
      decisionNote: bountyAppeal.decisionNote,
      createdAt: bountyAppeal.createdAt,
      decidedAt: bountyAppeal.decidedAt,
    })
    .from(bountyAppeal)
    .where(and(eq(bountyAppeal.bountyId, item.id), eq(bountyAppeal.userId, userId)))
    .orderBy(desc(bountyAppeal.createdAt));
  const appealsLeft = Math.max(0, BOUNTY_LIMITS.appealsPerBounty - appealRows.length);
  const failedRuns = await executor.select({ id: bountyRun.id, entryId: bountyRun.entryId, finishedAt: bountyRun.finishedAt }).from(bountyRun).where(and(mine, eq(bountyRun.status, 'failed')));
  const withinAppealDays = (at: Date | null) => at !== null && now.getTime() < at.getTime() + BOUNTY_LIMITS.appealDays * 86_400_000;
  /* Whether an entry that ended still has an appeal to make or waiting (§4): its rejection, or a failed run of a closed one. */
  const appealable = (entry: (typeof entries)[number]) => {
    if (entry.status === 'rejected') {
      const mineHere = appealRows.filter((one) => one.kind === 'rejection' && one.entryId === entry.id);
      return mineHere.some((one) => one.status === 'open') || (appealsLeft > 0 && withinAppealDays(entry.reviewedAt) && !mineHere.some((one) => one.rejectionNo === entry.rejections));
    }
    if (entry.status !== 'closed') return false;
    return failedRuns.some((run) => {
      if (run.entryId !== entry.id) return false;
      const appeal = appealRows.find((one) => one.runId === run.id);
      return appeal ? appeal.status === 'open' : appealsLeft > 0 && withinAppealDays(run.finishedAt);
    });
  };
  /*
   * The entry the page is about: the active one; else, of those that ended,
   * the newest that can still be appealed (so a rejection is not hidden
   * behind a closed card); else the one closed when the bounty ended, else
   * the last rejected one.
   */
  const over = entries.filter((entry) => entry.status === 'closed' || entry.status === 'rejected');
  let shown =
    entries.find((entry) => isActive(entry.status)) ?? over.find(appealable) ?? over.find((entry) => entry.status === 'closed') ?? over.find((entry) => entry.status === 'rejected') ?? null;

  const runsOf = (entryId: string) =>
    executor
      .select({
        id: bountyRun.id,
        status: bountyRun.status,
        totalCount: bountyRun.totalCount,
        passedCount: bountyRun.passedCount,
        score: bountyRun.score,
        feeCredits: bountyRun.feeCredits,
        createdAt: bountyRun.createdAt,
        finishedAt: bountyRun.finishedAt,
        snapshotAt: sql<string | null>`${bountyRun.snapshot}->>'asOf'`,
        snapshotSources: sql<number>`jsonb_array_length(coalesce(${bountyRun.snapshot}->'knowledge', '[]'::jsonb))`,
        holdId: bountyRun.holdId,
        errorCode: bountyRun.errorCode,
        done: sql<number>`(select count(*)::int from ${bountyRunAnswer} a where a.run_id = ${bountyRun}.id and a.state not in ('queued', 'answering'))`,
      })
      .from(bountyRun)
      .where(and(mine, eq(bountyRun.entryId, entryId)))
      .orderBy(desc(bountyRun.createdAt));
  let runRows = shown ? await runsOf(shown.id) : [];
  /* Else an entry that ended because its Ree was deleted or taken down mid-run: the page says what happened until another entry takes its place. */
  const last = entries[0];
  if (!shown && last && (last.status === 'withdrawn' || last.status === 'disqualified')) {
    const lastRuns = await runsOf(last.id);
    const code = runEndCode(lastRuns[0]?.errorCode ?? null);
    if (code === 'ree_gone' || code === 'ree_taken_down') {
      shown = last;
      runRows = lastRuns;
    }
  }
  const [rejectedNotice] =
    shown?.status === 'rejected'
      ? await executor
          .select({ params: schema.notice.params })
          .from(schema.notice)
          .where(and(eq(schema.notice.userId, userId), eq(schema.notice.kind, 'bounty_rejected'), eq(schema.notice.refId, shown.id)))
          .orderBy(desc(schema.notice.createdAt))
          .limit(1)
      : [];
  const holdIds = runRows.flatMap((run) => (run.holdId ? [run.holdId] : []));
  const holds = holdIds.length ? await executor.select({ id: schema.creditHold.id, allocations: schema.creditHold.allocations }).from(schema.creditHold).where(inArray(schema.creditHold.id, holdIds)) : [];
  const paidFrom = (holdId: string | null) => {
    const parts = new Map<GrantSource, number>();
    for (const part of holds.find((hold) => hold.id === holdId)?.allocations ?? []) parts.set(part.source, (parts.get(part.source) ?? 0) + part.amount);
    return [...parts].map(([source, amount]) => ({ source, amount }));
  };
  const [used] = await executor.select({ n: count() }).from(bountyRun).where(and(mine, inArray(bountyRun.status, [...COUNTED_RUN_STATUSES])));
  const [failed] = await executor.select({ at: sql<string | null>`max(${bountyRun.finishedAt})` }).from(bountyRun).where(and(mine, eq(bountyRun.status, 'failed')));

  /* Their Rees, and for each whether it may enter. */
  const who = await entrantOf(executor, userId, entries.some((entry) => isActive(entry.status)));
  const context = contextFor(item, who);
  const { rees, more: reesMore } = await reePage(executor, userId, item, context, {}, now);

  const grants = await grantsOf(executor, userId, false);
  const runsUsed = used?.n ?? 0;
  const cooldown = cooldownEndsAt(failed?.at ? new Date(failed.at) : null, item.runCooldownMinutes, now);
  return {
    refusal: entryRefusal(context(), now),
    entry: shown
      ? {
          id: shown.id,
          status: shown.status,
          reeId: shown.reeId,
          reeName: shown.reeName,
          reeSlug: shown.reeSlug,
          reePublic: Boolean(shown.reePublic),
          createdAt: shown.createdAt.toISOString(),
          slotHeldUntil: isoOrNull(shown.slotHeldUntil),
          reviewDueAt: isoOrNull(shown.reviewDueAt),
          reviewNote: shown.reviewNote,
          reviewedAt: isoOrNull(shown.reviewedAt),
          approvedAt: isoOrNull(shown.approvedAt),
          awardedAt: isoOrNull(shown.awardedAt),
          keepPublicUntil: isoOrNull(shown.keepPublicUntil),
          rejections: shown.rejections,
          rejectReason: rejectReasonOf(rejectedNotice?.params.reason),
        }
      : null,
    runs: runRows.map(({ holdId, ...run }) => ({
      ...run,
      createdAt: run.createdAt.toISOString(),
      finishedAt: isoOrNull(run.finishedAt),
      snapshotAt: run.snapshotAt ?? run.createdAt.toISOString(),
      snapshotSources: Number(run.snapshotSources ?? 0),
      done: Number(run.done),
      paidFrom: paidFrom(holdId),
      errorCode: runEndCode(run.errorCode),
    })),
    runsUsed,
    runsLeft: runsLeft(item.maxRunsPerUser, runsUsed),
    cooldownEndsAt: cooldown?.toISOString() ?? null,
    appeals: appealRows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString(), decidedAt: isoOrNull(row.decidedAt) })),
    appealsLeft,
    rees,
    reesMore,
    balance: { plan: availableOf(grants, now, ['plan']), welcome: availableOf(grants, now, ['welcome']), pack: availableOf(grants, now, ['pack']) },
    payFrom: payFromOf(grants, item.runFeeCredits, now),
  };
}

/* --------------------------------------------------------------- entering */

export type EnterResult = { ok: true; entryId: string } | { ok: false; reason: EntryRefusal | 'not_found' | 'terms_required' };

/** Which refusal a unique index stands for, when two requests got past the checks at once. */
function refusalOfConflict(error: unknown): EntryRefusal | null {
  const outer = (error ?? {}) as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  if ((outer.code ?? outer.cause?.code) !== '23505') return null;
  const constraint = outer.constraint ?? outer.cause?.constraint ?? '';
  if (constraint === 'bounty_entry_ree_key') return 'ree_entered_before';
  if (constraint === 'bounty_entry_ree_open_key') return 'ree_in_other_bounty';
  return 'already_entered';
}

/**
 * Enters `reeId` in the bounty at `slug` for this person (§2.2, §8.1), in one
 * transaction: locks the bounty, then the Ree, checks every rule
 * (`entryRefusal`), writes the entry and, for the first one, `locked_at`
 * under the bounty's lock. Entering is free. Only once the person accepted
 * the terms (`acceptTerms: true`, checked here too, before anything is
 * read or written: `terms_required` otherwise); the entry records when, and
 * which terms (`bounty_settings.terms_confirmed_at` then).
 */
export async function enterBounty(userId: string, slug: string, reeId: string, terms: { acceptTerms: boolean }, now = new Date()): Promise<EnterResult> {
  if (terms?.acceptTerms !== true) return { ok: false, reason: 'terms_required' };
  const [head] = await db().select({ id: bounty.id }).from(bounty).where(eq(bounty.slug, slug)).limit(1);
  if (!head) return { ok: false, reason: 'not_found' };
  try {
    return await db().transaction(async (tx) => {
      const [row] = await tx.select({ id: bounty.id, status: bounty.status, deadlineAt: bounty.deadlineAt, lockedAt: bounty.lockedAt }).from(bounty).where(eq(bounty.id, head.id)).for('update');
      if (!row || row.status === 'draft') return { ok: false, reason: 'not_found' } as const;
      const [target] = await tx.select({ id: ree.id, ownerId: ree.ownerId, deletedAt: ree.deletedAt, moderatedAt: ree.moderatedAt }).from(ree).where(eq(ree.id, reeId)).for('update');
      if (!target) return { ok: false, reason: 'not_found' } as const;
      const [person] = await tx.select({ id: schema.user.id, role: schema.user.role, disabledAt: schema.user.disabledAt }).from(schema.user).where(eq(schema.user.id, userId));
      const [ban] = await tx.select({ userId: bountyBan.userId }).from(bountyBan).where(eq(bountyBan.userId, userId)).limit(1);
      const [activeHere] = await tx
        .select({ id: bountyEntry.id })
        .from(bountyEntry)
        .where(and(eq(bountyEntry.bountyId, row.id), eq(bountyEntry.userId, userId), inArray(bountyEntry.status, [...ACTIVE_ENTRY_STATUSES])))
        .limit(1);
      const others = await tx.select({ bountyId: bountyEntry.bountyId, status: bountyEntry.status }).from(bountyEntry).where(eq(bountyEntry.reeId, target.id));
      const [ready] = await tx.select({ n: count() }).from(knowledge).where(and(eq(knowledge.reeId, target.id), ...answerable()));
      const staff = person ? await isBountyStaff(tx, userId) : false;
      const refusal = entryRefusal(
        {
          bounty: row,
          user: person ? { id: person.id, role: person.role, disabled: person.disabledAt !== null, banned: Boolean(ban), administrator: staff } : null,
          hasActiveEntry: Boolean(activeHere),
          ree: {
            ownerId: target.ownerId,
            deletedAt: target.deletedAt,
            moderatedAt: target.moderatedAt,
            readySources: ready?.n ?? 0,
            inOtherBounty: others.some((entry) => entry.bountyId !== row.id && keepsReeOut(entry)),
            hasWon: others.some((entry) => entry.status === 'awarded'),
            enteredHereBefore: others.some((entry) => entry.bountyId === row.id),
          },
        },
        now,
      );
      if (refusal) return { ok: false, reason: refusal } as const;
      const [terms] = await tx.select({ confirmedAt: schema.bountySettings.termsConfirmedAt }).from(schema.bountySettings).limit(1);
      const [entry] = await tx
        .insert(bountyEntry)
        .values({ bountyId: row.id, reeId: target.id, userId, termsAcceptedAt: now, termsVersionAt: terms?.confirmedAt ?? null, createdAt: now })
        .returning({ id: bountyEntry.id });
      /* From the first entry on, the questions are fixed (Q24). */
      if (!row.lockedAt) await tx.update(bounty).set({ lockedAt: now, updatedAt: now }).where(eq(bounty.id, row.id));
      return { ok: true, entryId: entry!.id } as const;
    });
  } catch (error) {
    const refusal = refusalOfConflict(error);
    if (refusal) return { ok: false, reason: refusal };
    throw error;
  }
}

export type WithdrawResult = { ok: true } | { ok: false; reason: 'not_found' | 'not_entered' | 'busy' };

/**
 * Withdraws the person's entry (§2.2, §8.1): only while it is `entered` and
 * no run of it is open. The Ree may not enter this bounty again; the person
 * may enter another Ree (O10).
 */
export async function withdrawEntry(userId: string, entryId: string, now = new Date()): Promise<WithdrawResult> {
  return db().transaction(async (tx) => {
    /* Bounty, then Ree, then entry, as everywhere else (§2.2). */
    const entry = (await lockEntry(tx, entryId))?.entry;
    if (!entry || entry.userId !== userId) return { ok: false, reason: 'not_found' } as const;
    if (entry.status !== 'entered') return { ok: false, reason: 'not_entered' } as const;
    const [open] = await tx
      .select({ id: bountyRun.id })
      .from(bountyRun)
      .where(and(eq(bountyRun.entryId, entryId), inArray(bountyRun.status, [...OPEN_RUN_STATUSES])))
      .limit(1);
    if (open) return { ok: false, reason: 'busy' } as const;
    await tx.update(bountyEntry).set({ status: 'withdrawn', withdrawnAt: now }).where(eq(bountyEntry.id, entryId));
    return { ok: true } as const;
  });
}

/* ------------------------------------------------------- a run's progress */

export interface RunProgress {
  id: string;
  status: RunStatus;
  totalCount: number;
  done: number;
  passedCount: number | null;
  score: number | null;
  finishedAt: string | null;
}

/** How far the person's own run has got, and its result once there is one (§8.1). Never a question or an answer. */
export async function runProgress(userId: string, runId: string): Promise<RunProgress | null> {
  const [row] = await db()
    .select({
      id: bountyRun.id,
      status: bountyRun.status,
      totalCount: bountyRun.totalCount,
      passedCount: bountyRun.passedCount,
      score: bountyRun.score,
      finishedAt: bountyRun.finishedAt,
      done: sql<number>`(select count(*)::int from ${bountyRunAnswer} a where a.run_id = ${bountyRun}.id and a.state not in ('queued', 'answering'))`,
    })
    .from(bountyRun)
    .where(and(eq(bountyRun.id, runId), eq(bountyRun.userId, userId)))
    .limit(1);
  if (!row) return null;
  return { ...row, done: Number(row.done), finishedAt: isoOrNull(row.finishedAt) };
}

/* ---------------------------------------------------------------- 首页 */

/** 首页's bounty card (O13): how many are live, and the one it names -- the featured one while its deadline is ahead, else the live one with places left that ends first. */
export async function homeBounty(now = new Date()): Promise<{ live: number; featured: PublicBountyCard | null }> {
  const [live] = await db().select({ n: count() }).from(bounty).where(eq(bounty.status, 'live'));
  const [featured] = await db()
    .select(cardColumns)
    .from(bounty)
    .where(and(inArray(bounty.status, ['live', 'full']), sql`${bounty.featuredAt} is not null`, sql`${bounty.deadlineAt} > ${now}`))
    .limit(1);
  const [soonest] = featured
    ? [featured]
    : await db()
        .select(cardColumns)
        .from(bounty)
        .where(and(eq(bounty.status, 'live'), sql`${bounty.slotsTaken} < ${bounty.maxWinners}`, sql`${bounty.deadlineAt} > ${now}`))
        .orderBy(asc(bounty.deadlineAt))
        .limit(1);
  return { live: live?.n ?? 0, featured: soonest ? cardOf(soonest) : null };
}

/* ------------------------------------------------------------ the terms */

/** `/legal/bounties` (O1): whether the terms were confirmed in the console, and the keep-public days they quote. */
export async function bountyTerms(): Promise<{ confirmed: boolean; keepPublicDays: number }> {
  const [row] = await db()
    .select({ confirmedAt: schema.bountySettings.termsConfirmedAt, keepPublicDays: schema.bountySettings.defaultKeepPublicDays })
    .from(schema.bountySettings)
    .limit(1);
  return { confirmed: Boolean(row?.confirmedAt), keepPublicDays: row?.keepPublicDays ?? BOUNTY_DEFAULTS.keepPublicDays };
}
