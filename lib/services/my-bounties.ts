/**
 * A person's own bounties (docs/design/bounties.md §7.2, phase 6): the
 * 「我的悬赏」 tab of 我的 Ree, the mark a Ree card wears, what a Ree's own
 * pages say about the bounty it is in or won, and the reward still in a
 * balance. Never a question or an answer: of a run only its status, score,
 * count, fee and time are read.
 */
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import {
  COUNTED_RUN_STATUSES,
  OPEN_RUN_STATUSES,
  cooldownEndsAt,
  isPastDeadline,
  placesLeft,
  runsLeft,
  type BountyStatus,
  type BountySubject,
  type BountyText,
  type EntryStatus,
  type RunStatus,
} from '@/lib/domain/bounty';
import { db, schema } from '@/lib/infra/db';

const { bounty, bountyEntry, bountyRun, ree, creditGrant } = schema;

/** The entries that keep a Ree in a bounty until they are decided. */
const OPEN_ENTRY: readonly EntryStatus[] = ['entered', 'pending_review', 'approved'];
const OPEN_BOUNTY: readonly BountyStatus[] = ['live', 'full', 'paused'];

/** How an entry stands, as its card's badge says it. */
export type MyEntryState =
  | 'joined'
  | 'running'
  | 'failed'
  | 'no_runs'
  | 'closed'
  | 'pass_private'
  | 'more'
  | 'review'
  | 'approved'
  | 'awarded'
  | 'rejected'
  | 'withdrawn'
  | 'disqualified';

/** The states in which another run can still come, so what the Ree's knowledge is now matters to the bounty. */
export const RUNS_AHEAD: ReadonlySet<MyEntryState> = new Set(['joined', 'running', 'failed']);

/** One run in the card's table, numbered from the first. */
export interface MyBountyRun {
  n: number;
  id: string;
  status: RunStatus;
  score: number | null;
  passedCount: number | null;
  totalCount: number;
  feeCredits: number;
  createdAt: string;
}

export interface MyBountyEntry {
  entryId: string;
  bounty: {
    id: string;
    slug: string;
    subject: BountySubject;
    title: BountyText;
    status: BountyStatus;
    deadlineAt: string;
    rewardCredits: number;
    runFeeCredits: number;
    maxRunsPerUser: number;
    placesLeft: number;
  };
  ree: { id: string; name: string };
  status: EntryStatus;
  state: MyEntryState;
  /** When the latest run's snapshot was taken; null before the first run. */
  snapshotAt: string | null;
  /** Every run of this person in this bounty, whichever Ree, the first first: runs count per person. */
  runs: MyBountyRun[];
  runsUsed: number;
  runsLeft: number;
  cooldownEndsAt: string | null;
  /** The reward paid, when awarded, less what a takedown took back. */
  reward: number | null;
  awardedAt: string | null;
}

export interface MyBounties {
  stats: {
    /** Rewards of passes waiting for review or payout. */
    inReview: number;
    /** Rewards paid, less what a takedown took back. */
    paidOut: number;
    /** Fees of the runs that were graded (passed or failed); a run still going has cost nothing yet (as `spent` in api-keys.ts `usageOf`). */
    spent: number;
    /** Bounties with an entry still open. */
    entered: number;
  };
  /** One card per bounty entered, the latest first. */
  entries: MyBountyEntry[];
}

const iso = (value: Date | null) => (value ? value.toISOString() : null);

/** A reward as it stands: what was granted (else the bounty's reward) less what a takedown took back. */
const netReward = (granted: number | null, rewardCredits: number, clawedBack: number) => Math.max(0, Number(granted ?? rewardCredits) - Number(clawedBack));

/**
 * The run an entry's state reads, of runs oldest first: one still open, else
 * the latest that was decided. A run refunded after an error or cancelled
 * counts for nothing, so it does not hide the failure before it.
 */
export function stateRun<T extends { status: RunStatus }>(runs: readonly T[]): T | null {
  const open = runs.find((run) => (OPEN_RUN_STATUSES as readonly RunStatus[]).includes(run.status));
  if (open) return open;
  for (let at = runs.length - 1; at >= 0; at -= 1) if (runs[at]!.status === 'passed' || runs[at]!.status === 'failed') return runs[at]!;
  return null;
}

/** The badge's state (`MyEntryState`) from the entry, its bounty and the person's runs in it. */
export function entryState(input: {
  status: EntryStatus;
  bounty: { status: BountyStatus; deadlineAt: Date };
  reePublic: boolean;
  slotHeldUntil: Date | null;
  reviewNote: string | null;
  lastRun: { status: RunStatus } | null;
  runsLeft: number;
}, now: Date): MyEntryState {
  switch (input.status) {
    case 'pending_review':
      if (input.reviewNote) return 'more';
      return input.slotHeldUntil && !input.reePublic ? 'pass_private' : 'review';
    case 'approved':
      return 'approved';
    case 'awarded':
      return 'awarded';
    case 'rejected':
      return 'rejected';
    case 'withdrawn':
      return 'withdrawn';
    case 'disqualified':
      return 'disqualified';
    /* Closed with its bounty (§2.2): never a run going, never another to come. */
    case 'closed':
      return 'closed';
    default:
      break;
  }
  if (input.lastRun && (OPEN_RUN_STATUSES as readonly RunStatus[]).includes(input.lastRun.status)) return 'running';
  const open = OPEN_BOUNTY.includes(input.bounty.status) && !isPastDeadline(input.bounty.deadlineAt, now);
  if (!open) return 'closed';
  if (input.runsLeft === 0) return 'no_runs';
  return input.lastRun?.status === 'failed' ? 'failed' : 'joined';
}

/** 「我的悬赏」 (`/rees?tab=bounties`): the four figures and a card per bounty the person entered. */
export async function myBounties(userId: string, now = new Date()): Promise<MyBounties> {
  const executor = db();
  const rows = await executor
    .select({
      entryId: bountyEntry.id,
      status: bountyEntry.status,
      createdAt: bountyEntry.createdAt,
      slotHeldUntil: bountyEntry.slotHeldUntil,
      reviewNote: bountyEntry.reviewNote,
      awardedAt: bountyEntry.awardedAt,
      reward: creditGrant.amount,
      clawedBack: bountyEntry.clawedBackCredits,
      reeId: ree.id,
      reeName: ree.name,
      reePublic: sql<boolean>`(${ree.isPublic} and ${ree.isPublished} and ${ree.moderatedAt} is null and ${ree.deletedAt} is null)`,
      bountyId: bounty.id,
      slug: bounty.slug,
      subject: bounty.subject,
      title: bounty.title,
      bountyStatus: bounty.status,
      deadlineAt: bounty.deadlineAt,
      rewardCredits: bounty.rewardCredits,
      runFeeCredits: bounty.runFeeCredits,
      maxRunsPerUser: bounty.maxRunsPerUser,
      runCooldownMinutes: bounty.runCooldownMinutes,
      maxWinners: bounty.maxWinners,
      slotsTaken: bounty.slotsTaken,
    })
    .from(bountyEntry)
    .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
    .innerJoin(ree, eq(ree.id, bountyEntry.reeId))
    .leftJoin(creditGrant, eq(creditGrant.id, bountyEntry.awardGrantId))
    .where(eq(bountyEntry.userId, userId))
    .orderBy(desc(bountyEntry.createdAt), asc(bountyEntry.id));
  const bountyIds = [...new Set(rows.map((row) => row.bountyId))];
  const runs = bountyIds.length
    ? await executor
        .select({
          id: bountyRun.id,
          bountyId: bountyRun.bountyId,
          status: bountyRun.status,
          score: bountyRun.score,
          passedCount: bountyRun.passedCount,
          totalCount: bountyRun.totalCount,
          feeCredits: bountyRun.feeCredits,
          createdAt: bountyRun.createdAt,
          finishedAt: bountyRun.finishedAt,
          snapshotAt: sql<string | null>`${bountyRun.snapshot}->>'asOf'`,
        })
        .from(bountyRun)
        .where(and(eq(bountyRun.userId, userId), inArray(bountyRun.bountyId, bountyIds)))
        .orderBy(asc(bountyRun.createdAt), asc(bountyRun.id))
    : [];

  const stats = { inReview: 0, paidOut: 0, spent: 0, entered: 0 };
  const counted = (status: RunStatus) => (COUNTED_RUN_STATUSES as readonly RunStatus[]).includes(status);
  /* Only graded runs have cost anything: one queued, running or grading may still be refunded (as phase 7's `spent`). */
  for (const run of runs) if (run.status === 'passed' || run.status === 'failed') stats.spent += run.feeCredits;
  for (const row of rows) {
    if (row.status === 'pending_review' || row.status === 'approved') stats.inReview += row.rewardCredits;
    if (row.status === 'awarded') stats.paidOut += netReward(row.reward, row.rewardCredits, row.clawedBack);
  }

  const entries: MyBountyEntry[] = [];
  for (const bountyId of bountyIds) {
    const mine = rows.filter((row) => row.bountyId === bountyId);
    /* The card is about the open entry, else the one that won, else the latest. */
    const row = mine.find((one) => OPEN_ENTRY.includes(one.status)) ?? mine.find((one) => one.status === 'awarded') ?? mine[0]!;
    const own = runs.filter((run) => run.bountyId === bountyId);
    const used = own.filter((run) => counted(run.status)).length;
    const left = runsLeft(row.maxRunsPerUser, used);
    const last = own.at(-1) ?? null;
    const decided = stateRun(own);
    const lastFailed = own.filter((run) => run.status === 'failed').reduce<Date | null>((at, run) => (run.finishedAt && (!at || run.finishedAt > at) ? run.finishedAt : at), null);
    const deadlineAt = row.deadlineAt;
    const state = entryState({ status: row.status, bounty: { status: row.bountyStatus, deadlineAt }, reePublic: Boolean(row.reePublic), slotHeldUntil: row.slotHeldUntil, reviewNote: row.reviewNote, lastRun: decided, runsLeft: left }, now);
    if (OPEN_ENTRY.includes(row.status) && (row.status !== 'entered' || state !== 'closed')) stats.entered += 1;
    entries.push({
      entryId: row.entryId,
      bounty: {
        id: bountyId,
        slug: row.slug,
        subject: row.subject,
        title: row.title,
        status: row.bountyStatus,
        deadlineAt: deadlineAt.toISOString(),
        rewardCredits: row.rewardCredits,
        runFeeCredits: row.runFeeCredits,
        maxRunsPerUser: row.maxRunsPerUser,
        placesLeft: placesLeft(row),
      },
      ree: { id: row.reeId, name: row.reeName },
      status: row.status,
      state,
      snapshotAt: last ? (last.snapshotAt ?? last.createdAt.toISOString()) : null,
      runs: own.map((run, at) => ({ n: at + 1, id: run.id, status: run.status, score: run.score, passedCount: run.passedCount, totalCount: run.totalCount, feeCredits: run.feeCredits, createdAt: run.createdAt.toISOString() })),
      runsUsed: used,
      runsLeft: left,
      cooldownEndsAt: state === 'failed' ? iso(cooldownEndsAt(lastFailed, row.runCooldownMinutes, now)) : null,
      reward: row.status === 'awarded' ? netReward(row.reward, row.rewardCredits, row.clawedBack) : null,
      awardedAt: iso(row.awardedAt),
    });
  }
  return { stats, entries };
}

/** How many cards 「我的悬赏」 shows (its tab's count): the bounties the person entered. */
export async function myBountyCount(userId: string): Promise<number> {
  const [row] = await db()
    .select({ n: sql<number>`count(distinct ${bountyEntry.bountyId})::int` })
    .from(bountyEntry)
    .where(eq(bountyEntry.userId, userId));
  return Number(row?.n ?? 0);
}

/* --------------------------------------------------------- a Ree's mark */

export type ReeBountyMark = 'entered' | 'won';

/**
 * The mark of a Ree on its owner's pages: a winner, or in a bounty -- a pass
 * waiting for review or payout, or an entry in a bounty still running. A
 * winner's mark comes first; a reward a takedown took back in full is no win
 * left to show. Built when asked, so importing this file reads no table.
 */
export const reeBountyMarkSql = () => sql<ReeBountyMark | null>`case
  when exists (select 1 from ${bountyEntry} e join ${bounty} b on b.id = e.bounty_id left join ${creditGrant} g on g.id = e.award_grant_id
    where e.ree_id = ${ree}.id and e.status = 'awarded' and e.clawed_back_credits < coalesce(g.amount, b.reward_credits)) then 'won'
  when exists (select 1 from ${bountyEntry} e join ${bounty} b on b.id = e.bounty_id where e.ree_id = ${ree}.id
    and (e.status in ('pending_review', 'approved') or (e.status = 'entered' and b.status in ('live', 'full', 'paused') and b.deadline_at > now()))) then 'entered'
  end`;

/** What a Ree's own pages say about its bounty (§7.2): the one it won, or the one it is in; null for neither. */
export type ReeBounty =
  | {
      kind: 'won';
      slug: string;
      title: BountyText;
      reward: number;
      awardedAt: string;
      keepPublicUntil: string | null;
    }
  | {
      kind: 'entered';
      slug: string;
      title: BountyText;
      state: MyEntryState;
      /** The person's run in the bounty that its state reads (`stateRun`). */
      last: { status: RunStatus; passedCount: number | null; totalCount: number } | null;
      runsLeft: number;
      cooldownEndsAt: string | null;
    };

export async function reeBounty(reeId: string, now = new Date()): Promise<ReeBounty | null> {
  const executor = db();
  const [won] = await executor
    .select({ slug: bounty.slug, title: bounty.title, reward: creditGrant.amount, rewardCredits: bounty.rewardCredits, clawedBack: bountyEntry.clawedBackCredits, awardedAt: bountyEntry.awardedAt, keepPublicUntil: bountyEntry.keepPublicUntil })
    .from(bountyEntry)
    .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
    .leftJoin(creditGrant, eq(creditGrant.id, bountyEntry.awardGrantId))
    .where(
      and(
        eq(bountyEntry.reeId, reeId),
        eq(bountyEntry.status, 'awarded'),
        isNotNull(bountyEntry.awardedAt),
        /* As the mark: a reward taken back in full is no win left to show. */
        sql`${bountyEntry.clawedBackCredits} < coalesce(${creditGrant.amount}, ${bounty.rewardCredits})`,
      ),
    )
    .orderBy(desc(bountyEntry.awardedAt))
    .limit(1);
  if (won) return { kind: 'won', slug: won.slug, title: won.title, reward: netReward(won.reward, won.rewardCredits, won.clawedBack), awardedAt: won.awardedAt!.toISOString(), keepPublicUntil: iso(won.keepPublicUntil) };
  const [open] = await executor
    .select({
      userId: bountyEntry.userId,
      status: bountyEntry.status,
      slotHeldUntil: bountyEntry.slotHeldUntil,
      reviewNote: bountyEntry.reviewNote,
      reePublic: sql<boolean>`(${ree.isPublic} and ${ree.isPublished} and ${ree.moderatedAt} is null and ${ree.deletedAt} is null)`,
      bountyId: bounty.id,
      slug: bounty.slug,
      title: bounty.title,
      bountyStatus: bounty.status,
      deadlineAt: bounty.deadlineAt,
      maxRunsPerUser: bounty.maxRunsPerUser,
      runCooldownMinutes: bounty.runCooldownMinutes,
    })
    .from(bountyEntry)
    .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
    .innerJoin(ree, eq(ree.id, bountyEntry.reeId))
    .where(and(eq(bountyEntry.reeId, reeId), inArray(bountyEntry.status, [...OPEN_ENTRY])))
    .orderBy(desc(bountyEntry.createdAt))
    .limit(1);
  if (!open) return null;
  const runs = await executor
    .select({ status: bountyRun.status, passedCount: bountyRun.passedCount, totalCount: bountyRun.totalCount, finishedAt: bountyRun.finishedAt })
    .from(bountyRun)
    .where(and(eq(bountyRun.bountyId, open.bountyId), eq(bountyRun.userId, open.userId)))
    .orderBy(desc(bountyRun.createdAt), desc(bountyRun.id));
  const used = runs.filter((run) => (COUNTED_RUN_STATUSES as readonly RunStatus[]).includes(run.status)).length;
  const left = runsLeft(open.maxRunsPerUser, used);
  const last = stateRun([...runs].reverse());
  const lastFailed = runs.find((run) => run.status === 'failed')?.finishedAt ?? null;
  const state = entryState({ status: open.status, bounty: { status: open.bountyStatus, deadlineAt: open.deadlineAt }, reePublic: Boolean(open.reePublic), slotHeldUntil: open.slotHeldUntil, reviewNote: open.reviewNote, lastRun: last, runsLeft: left }, now);
  /* An entry left in a bounty that ended: nothing more can happen to it, and the Ree's pages say nothing (as its mark). */
  if (state === 'closed') return null;
  return {
    kind: 'entered',
    slug: open.slug,
    title: open.title,
    state,
    last: last && { status: last.status, passedCount: last.passedCount, totalCount: last.totalCount },
    runsLeft: left,
    cooldownEndsAt: state === 'failed' ? iso(cooldownEndsAt(lastFailed, open.runCooldownMinutes, now)) : null,
  };
}

/* ------------------------------------------------- rewards in a balance */

/** What is left in the person's balance of the bounty rewards paid to them (§5.2: 「其中悬赏奖励 20,000（{悬赏名}）」), and which bounties it came from. */
export async function rewardsHeld(userId: string): Promise<{ amount: number; titles: BountyText[] }> {
  const rows = await db()
    .select({ remaining: creditGrant.remaining, title: bounty.title })
    .from(bountyEntry)
    .innerJoin(creditGrant, eq(creditGrant.id, bountyEntry.awardGrantId))
    .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
    .where(and(eq(bountyEntry.userId, userId), eq(creditGrant.userId, userId), sql`${creditGrant.remaining} > 0`))
    .orderBy(desc(bountyEntry.awardedAt));
  return { amount: rows.reduce((sum, row) => sum + Number(row.remaining), 0), titles: rows.map((row) => row.title) };
}
