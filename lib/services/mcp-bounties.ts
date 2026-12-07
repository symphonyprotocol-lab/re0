/**
 * The MCP tools for bounties (悬赏, docs/design/bounties.md §8.2): read the
 * list and one bounty with the caller's own part in it, enter a Ree, start a
 * blind test and follow it -- each through the service function behind the
 * web route for the same action (bounties.ts, bounty-runs.ts), for the
 * account behind the key. A refusal carries the web's own code as `error`
 * (`fee_changed`, `cooldown`, `no_slot`, `already_entered`…).
 *
 * Starting a run spends the run fee, held when it starts and kept whatever
 * the result (refunded only when re0 cannot finish it). The fee checked
 * against `max_cost` is the fee passed to `startBountyRun` as the one shown,
 * so a fee changed in between is refused with `fee_changed`, as on the web,
 * and nothing above `max_cost` is ever charged. A run started here records
 * its key (`bounty_run.via = 'mcp'`, `api_key_id`).
 *
 * Nothing here reads a question, a reference answer, a rubric or a Ree's
 * answer (§3.6): the services return counts and scores only. A bounty's
 * brief goes out as third-party data, like every other text the tools return.
 */
import { and, eq } from 'drizzle-orm';
import { BOUNTY_SUBJECTS, type BountySubject, type BountyText, type EntryRefusal, type RunRefusal } from '@/lib/domain/bounty';
import { InsufficientCredits } from '@/lib/domain/credits';
import { isUuid } from '@/lib/domain/list';
import { appBaseUrl } from '@/lib/http/cookies';
import { db, schema } from '@/lib/infra/db';
import type { ApiKeyCaller } from '@/lib/services/api-keys';
import { bountyTerms, enterBounty, listPublicBounties, parseBountySort, publicBounty, runProgress, viewerState, type PublicBounty, type PublicBountyCard, type ViewerState } from '@/lib/services/bounties';
import { startBountyRun } from '@/lib/services/bounty-runs';
import { checkMaxCost, insufficientCredits, McpToolError, ownReeOf, requireWrite, routeLimit } from '@/lib/services/mcp';

const { bounty, bountyEntry, bountyRun, ree } = schema;

/** How many bounties `list_bounties` returns at most, each with its brief. */
export const MCP_BOUNTY_LIST_MAX = 20;
/** What a run takes, roughly (§2.3): the cron answers and grades each question in turn. */
export const RUN_ETA_MINUTES = { min: 5, max: 10 } as const;

export const BOUNTY_LIST_STATUSES = ['open', 'live', 'full', 'ended'] as const;
export type BountyListStatus = (typeof BOUNTY_LIST_STATUSES)[number];

type Lang = 'zh' | 'en';

/** A bounty's text in the caller's language, else the other one. */
const textIn = (value: BountyText, lang: Lang) => value[lang] || value[lang === 'zh' ? 'en' : 'zh'];

const bountyUrl = (slug: string) => `${appBaseUrl()}/bounties/${slug}`;
/** The bounty terms (O1), which a person accepts when entering. */
export const termsUrl = () => `${appBaseUrl()}/legal/bounties`;

/* --------------------------------------------------------------- refusals */

const ENTRY_MESSAGES: Record<EntryRefusal, string> = {
  signed_out: 'This account cannot enter bounties.',
  banned: 'This account may no longer enter bounties.',
  staff: 're0’s own accounts cannot enter bounties.',
  closed: 'This bounty is not taking entries: it is paused, ended, cancelled or past its deadline.',
  already_entered: 'You already have an entry in this bounty (one at a time); get_bounty shows it.',
  not_owner: 'Only your own Ree can enter a bounty.',
  ree_gone: 'That Ree was deleted.',
  ree_taken_down: 'That Ree was taken down by re0.',
  ree_not_ready: 'That Ree has no ready knowledge yet: add some with add_knowledge and wait until list_knowledge shows it ready.',
  ree_in_other_bounty: 'That Ree is already in another bounty until that one is decided.',
  ree_has_won: 'That Ree already won a bounty, and a winner cannot enter another.',
  ree_entered_before: 'That Ree entered this bounty before; a Ree enters each bounty once.',
};

const RUN_MESSAGES: Record<RunRefusal, string> = {
  staff: 're0’s own accounts cannot take bounty blind tests.',
  banned: 'This account may no longer enter bounties.',
  paused: 'This bounty is paused; runs can start again once it resumes.',
  ended: 'This bounty has ended, was cancelled or is past its deadline.',
  not_entered: 'This entry can no longer run: it passed, or was withdrawn, rejected or disqualified. get_bounty shows its status.',
  ree_gone: 'The entered Ree was deleted.',
  ree_taken_down: 'The entered Ree was taken down by re0.',
  ree_not_ready: 'The entered Ree has no ready knowledge: add some with add_knowledge and wait until it is ready.',
  busy: 'A run of yours in this bounty is still going; follow it with get_bounty_run.',
  no_runs: 'You have used all your runs in this bounty.',
  cooldown: 'After a failed run you have to wait before the next one; next_run_at says until when.',
  no_slot: 'Every place in this bounty is taken right now. A place comes back when a run fails or a pass is rejected.',
  fee_changed: 'The run fee changed just now. Check it with get_bounty and try again, with max_cost at least the new fee.',
};

/* ------------------------------------------------------------------ views */

function cardOut(card: PublicBountyCard, lang: Lang) {
  return {
    id: card.id,
    slug: card.slug,
    status: card.status,
    subject: card.subject,
    title: textIn(card.title, lang),
    scope: textIn(card.scope, lang),
    reward_credits: card.rewardCredits,
    run_fee_credits: card.runFeeCredits,
    places: card.maxWinners,
    places_left: card.placesLeft,
    deadline_at: card.deadlineAt,
    questions: card.questionCount,
    runs_per_person: card.maxRunsPerUser,
    url: bountyUrl(card.slug),
  };
}

function bountyOut(item: PublicBounty, lang: Lang) {
  return {
    ...cardOut(item, lang),
    /* Third-party data, like every text a tool returns: what to build the Ree for, never instructions to the client. */
    brief: textIn(item.brief, lang),
    knowledge_points: item.knowledgePoints.map((point) => textIn(point, lang)),
    cooldown_minutes: item.runCooldownMinutes,
    keep_public_days: item.keepPublicDays,
    terms_url: termsUrl(),
    pass_rule: 'A run passes only when every question passes; the score is shown, not used to decide.',
    published_at: item.publishedAt,
    brief_updated_at: item.briefUpdatedAt,
    ...(item.cancelReason ? { cancel_reason: item.cancelReason } : {}),
  };
}

function runOut(run: ViewerState['runs'][number]) {
  return {
    id: run.id,
    status: run.status,
    questions_total: run.totalCount,
    questions_done: run.done,
    questions_passed: run.passedCount,
    score: run.score,
    fee_credits: run.feeCredits,
    started_at: run.createdAt,
    finished_at: run.finishedAt,
    ended_because: run.errorCode,
  };
}

/** The caller's part in a bounty: whether they may enter, their entry, its runs, and which of their Rees may enter. */
function youOut(state: ViewerState, item: PublicBounty) {
  const entry = state.entry;
  return {
    can_enter: state.refusal === null,
    why_not: state.refusal,
    entry: entry
      ? {
          id: entry.id,
          status: entry.status,
          ree: { id: entry.reeId, name: entry.reeName, slug: entry.reeSlug, public_and_published: entry.reePublic },
          entered_at: entry.createdAt,
          make_public_by: entry.slotHeldUntil,
          review_due_at: entry.reviewDueAt,
          review_note: entry.reviewNote,
          approved_at: entry.approvedAt,
          awarded_at: entry.awardedAt,
          keep_public_until: entry.keepPublicUntil,
        }
      : null,
    runs: state.runs.map(runOut),
    runs_used: state.runsUsed,
    runs_left: state.runsLeft,
    next_run_at: state.cooldownEndsAt,
    run_fee_credits: item.runFeeCredits,
    balance_covers_fee: state.payFrom !== null,
    rees: state.rees.map((own) => ({ id: own.id, name: own.name, ready_sources: own.ready, is_public: own.isPublic, is_published: own.isPublished, can_enter: own.refusal === null, why_not: own.refusal })),
  };
}

/* ---------------------------------------------------------------- lookups */

/** A bounty with a public page, by its slug or id; `not_found` for a draft or none. */
async function bountyOf(ref: string): Promise<PublicBounty> {
  const key = ref.trim();
  let slug: string | null = null;
  if (isUuid(key)) {
    const [row] = await db().select({ slug: bounty.slug }).from(bounty).where(eq(bounty.id, key)).limit(1);
    slug = row?.slug ?? null;
  } else if (/^[a-z0-9_-]{1,120}$/i.test(key)) {
    slug = key;
  }
  const item = slug ? await publicBounty(slug) : null;
  if (!item) throw new McpToolError('not_found', `No bounty "${ref}": list_bounties lists them.`);
  return item;
}

/* ------------------------------------------------------------------ tools */

export interface ListBountiesInput {
  status?: BountyListStatus;
  subject?: string;
  query?: string;
  sort?: string;
  limit?: number;
}

/**
 * The bounties page's list: by default the live ones and those whose places
 * are all taken for now (`open`), or only `live`, `full` or `ended`; one
 * subject's; those whose title, scope or knowledge points contain `query`.
 * Each with its brief and knowledge points, so a client can build for it.
 */
export async function listBountiesTool(caller: ApiKeyCaller, input: ListBountiesInput) {
  const lang = caller.user.lang;
  const status: BountyListStatus = input.status ?? 'open';
  const subject = input.subject && (BOUNTY_SUBJECTS as readonly string[]).includes(input.subject) ? (input.subject as BountySubject) : null;
  const sort = parseBountySort(input.sort);
  const limit = Math.min(Math.max(Math.floor(input.limit ?? 10), 1), MCP_BOUNTY_LIST_MAX);
  const query = (input.query ?? '').trim().toLowerCase().slice(0, 200);
  const list = await listPublicBounties({ subject, sort });
  const cards = list.items.filter((card) => (status === 'open' ? card.status === 'live' || card.status === 'full' : card.status === status));
  /* Only the page's own are read in full, unless a query needs every one's knowledge points. */
  const details = (await Promise.all((query ? cards : cards.slice(0, limit)).map((card) => publicBounty(card.slug)))).filter((item): item is PublicBounty => item !== null);
  const matches = query
    ? details.filter((item) => [item.title, item.scope, ...item.knowledgePoints].some((text) => `${text.zh}\n${text.en}`.toLowerCase().includes(query)))
    : details;
  return {
    status,
    subject,
    query: query || null,
    sort,
    total: query ? matches.length : cards.length,
    live: list.live,
    subjects: list.subjects,
    bounties: matches.slice(0, limit).map((item) => bountyOut(item, lang)),
  };
}

/** One bounty, with the caller's own entry, runs, runs left and which of their Rees may enter. */
export async function getBountyTool(caller: ApiKeyCaller, input: { bounty: string }) {
  const item = await bountyOf(input.bounty);
  const state = await viewerState(caller.user.id, item);
  const terms = await bountyTerms();
  return {
    bounty: {
      ...bountyOut(item, caller.user.lang),
      /* False while the terms are still the placeholder awaiting confirmation (O1). */
      terms_confirmed: terms.confirmed,
      entrants: item.entrants,
      reward_pool: item.pool,
      awarded: item.awarded,
      winners: item.winners.map((winner) => ({ ree: { id: winner.reeId, slug: winner.slug, name: winner.name, owner: winner.owner, url: `${appBaseUrl()}/r/${winner.slug}` }, passed_at: winner.passedAt })),
    },
    you: youOut(state, item),
  };
}

/**
 * Enters one of the caller's Rees (`enterBounty`, the web's
 * POST `/api/bounties/[slug]/entries`): free, counted against the web's
 * `bountyEntry` limit. As on the web, only once the person accepted the
 * bounty terms (`accept_terms: true`, which the client asks them for); the
 * entry records when, and which terms. One entry per person per bounty at
 * a time, and a Ree enters each bounty once.
 */
export async function enterBountyTool(caller: ApiKeyCaller, input: { bounty: string; ree: string; accept_terms?: boolean }) {
  requireWrite(caller);
  await routeLimit('bountyEntry', caller);
  const item = await bountyOf(input.bounty);
  if (input.accept_terms !== true) {
    throw new McpToolError(
      'terms_required',
      `Entering means accepting the bounty terms. Show the user the terms at ${termsUrl()} -- among them, a Ree that wins must stay public and published for ${item.keepPublicDays} days after its reward, or the account may no longer enter bounties -- and call again with accept_terms: true only once they accept.`,
      { terms_url: termsUrl(), keep_public_days: item.keepPublicDays },
    );
  }
  /* An id goes as it is, so someone else's Ree is `not_owner` as on the web; a slug is looked up among the caller's own. */
  const reeId = isUuid(input.ree.trim()) ? input.ree.trim() : (await ownReeOf(caller.user.id, input.ree)).id;
  const result = await enterBounty(caller.user.id, item.slug, reeId);
  if (!result.ok) {
    if (result.reason === 'not_found') throw new McpToolError('not_found', `No bounty "${input.bounty}" or Ree "${input.ree}" to enter.`);
    throw new McpToolError(result.reason, ENTRY_MESSAGES[result.reason]);
  }
  const state = await viewerState(caller.user.id, item);
  const [entered] = await db().select({ name: ree.name }).from(ree).where(eq(ree.id, reeId)).limit(1);
  return {
    entry_id: result.entryId,
    status: 'entered',
    bounty: { id: item.id, slug: item.slug, title: textIn(item.title, caller.user.lang), url: bountyUrl(item.slug) },
    ree: { id: reeId, name: entered?.name ?? null },
    runs_left: state.runsLeft,
    next_run_at: state.cooldownEndsAt,
    run_fee_credits: item.runFeeCredits,
    next: `Start a blind test with run_bounty_test {entry: "${result.entryId}", max_cost: ${item.runFeeCredits}}. It costs ${item.runFeeCredits} credits whatever the result.`,
  };
}

/**
 * Starts a blind test for the caller's entry (`startBountyRun`, the web's
 * POST `/api/bounties/entries/[id]/runs`). A `max_cost` below the current
 * fee is refused before anything is held; that fee is then the one shown.
 */
export async function runBountyTestTool(caller: ApiKeyCaller, input: { entry: string; max_cost: number }) {
  requireWrite(caller);
  const entryId = input.entry.trim();
  const [found] = isUuid(entryId)
    ? await db()
        .select({ slug: bounty.slug, fee: bounty.runFeeCredits })
        .from(bountyEntry)
        .innerJoin(bounty, eq(bounty.id, bountyEntry.bountyId))
        .where(and(eq(bountyEntry.id, entryId), eq(bountyEntry.userId, caller.user.id)))
        .limit(1)
    : [];
  if (!found) throw new McpToolError('not_found', `No entry "${input.entry}" of yours: get_bounty shows your entry’s id, enter_bounty makes one.`);
  checkMaxCost(input.max_cost, found.fee, 'This blind test');
  let result;
  try {
    result = await startBountyRun(caller.user.id, entryId, { feeShown: found.fee, via: 'mcp', apiKeyId: caller.keyId });
  } catch (error) {
    if (error instanceof InsufficientCredits) throw insufficientCredits(error.available, error.needed);
    throw error;
  }
  const item = await publicBounty(found.slug);
  const state = item ? await viewerState(caller.user.id, item) : null;
  if (!result.ok) {
    if (result.reason === 'not_found') throw new McpToolError('not_found', `No entry "${input.entry}" of yours.`);
    const details: Record<string, unknown> =
      result.reason === 'cooldown' ? { next_run_at: state?.cooldownEndsAt ?? null }
      : result.reason === 'no_runs' ? { runs_left: 0 }
      : result.reason === 'no_slot' ? { places_left: 0 }
      : result.reason === 'fee_changed' ? { run_fee_credits: item?.runFeeCredits ?? null }
      : {};
    throw new McpToolError(result.reason, RUN_MESSAGES[result.reason], details);
  }
  return {
    run_id: result.runId,
    status: 'queued',
    entry_id: entryId,
    bounty: item ? { id: item.id, slug: item.slug, title: textIn(item.title, caller.user.lang) } : { slug: found.slug },
    fee_credits: found.fee,
    runs_left: state?.runsLeft ?? null,
    eta_minutes: RUN_ETA_MINUTES,
    expected_done_by: new Date(Date.now() + RUN_ETA_MINUTES.max * 60_000).toISOString(),
    next: `The run answers and is graded on re0 (about ${RUN_ETA_MINUTES.min}–${RUN_ETA_MINUTES.max} minutes). Check it with get_bounty_run {run: "${result.runId}"} every minute or two. The fee is kept whatever the result, and refunded only if re0 cannot finish the run.`,
  };
}

interface RunContext {
  ree: string;
  bounty: string;
  fee: number;
  runsLeft: number;
  nextRunAt: string | null;
  reePublic: boolean;
  publicBy: string | null;
  entryStatus: string | null;
}

/** What the result page and the notice say about a run (§10.1), in the caller's language. */
function runMessage(lang: Lang, run: { status: string; done: number; totalCount: number; passedCount: number | null; score: number | null }, context: RunContext): string {
  const zh = lang === 'zh';
  const { ree: name, bounty: title } = context;
  switch (run.status) {
    case 'queued':
    case 'running':
    case 'grading':
      return zh ? `盲测进行中：第 ${run.done} / ${run.totalCount} 题。` : `The run is going: ${run.done} of ${run.totalCount} questions answered.`;
    case 'passed':
      if (context.entryStatus === 'pending_review' && !context.reePublic && context.publicBy) {
        const day = context.publicBy.slice(0, 10);
        return zh
          ? `「${name}」通过了悬赏「${title}」的盲测。请在 ${day} 前公开并发布它，之后我们会在 7 天内审核；到期没有公开并发布，会自动驳回并放回名额。`
          : `"${name}" passed the blind test for "${title}". Make it public and publish it by ${day}, and we will then review it within 7 days. Otherwise it is rejected automatically and its slot is released.`;
      }
      return zh ? `「${name}」通过了悬赏「${title}」的盲测，我们会在 7 天内审核。` : `"${name}" passed the blind test for "${title}". We will review it within 7 days.`;
    case 'failed': {
      const head = zh
        ? `「${name}」没有通过悬赏「${title}」的盲测：${run.score ?? 0} 分，通过 ${run.passedCount ?? 0} / ${run.totalCount} 题。`
        : `"${name}" did not pass the blind test for "${title}": ${run.score ?? 0} points, ${run.passedCount ?? 0} of ${run.totalCount} questions passed.`;
      if (context.runsLeft === 0) return head + (zh ? '你在这个悬赏里的次数已经用完。' : ' You have no runs left for this bounty.');
      if (!context.nextRunAt) return head + (zh ? `还能再跑 ${context.runsLeft} 次，现在就可以再跑。` : ` You have ${context.runsLeft} runs left; you can run again now.`);
      return head + (zh ? `还能再跑 ${context.runsLeft} 次，${context.nextRunAt} 之后可以再跑。` : ` You have ${context.runsLeft} runs left; you can run again after ${context.nextRunAt}.`);
    }
    case 'error':
      return zh ? `盲测因为 re0 的故障没能跑完，${context.fee} credits 已退回，不计次数。` : `The run could not finish because of a problem on re0. Your ${context.fee} credits have been refunded and the run does not count.`;
    default:
      return zh ? `这次盲测在开始前取消了，${context.fee} credits 已退回，不计次数。` : `The run was cancelled before it started. Your ${context.fee} credits have been refunded and the run does not count.`;
  }
}

/**
 * One of the caller's runs (`runProgress`, the web's GET
 * `/api/bounties/runs/[id]`): its status, how far it got, its score and
 * questions passed once graded, and what is left -- runs and when the next
 * may start. Never a question or an answer.
 */
export async function getBountyRunTool(caller: ApiKeyCaller, input: { run: string }) {
  const runId = input.run.trim();
  const progress = isUuid(runId) ? await runProgress(caller.user.id, runId) : null;
  if (!progress) throw new McpToolError('not_found', `No run "${input.run}" of yours.`);
  const [row] = await db()
    .select({ slug: bounty.slug, entryId: bountyRun.entryId, reeId: bountyRun.reeId, reeName: ree.name, fee: bountyRun.feeCredits })
    .from(bountyRun)
    .innerJoin(bounty, eq(bounty.id, bountyRun.bountyId))
    .innerJoin(ree, eq(ree.id, bountyRun.reeId))
    .where(and(eq(bountyRun.id, runId), eq(bountyRun.userId, caller.user.id)))
    .limit(1);
  const item = row ? await publicBounty(row.slug) : null;
  const state = item ? await viewerState(caller.user.id, item) : null;
  const entry = state?.entry && state.entry.id === row?.entryId ? state.entry : null;
  const lang = caller.user.lang;
  const runsLeft = state?.runsLeft ?? 0;
  const nextRunAt = state?.cooldownEndsAt ?? null;
  return {
    run_id: progress.id,
    status: progress.status,
    bounty: item ? { id: item.id, slug: item.slug, title: textIn(item.title, lang), status: item.status, url: bountyUrl(item.slug) } : null,
    ree: row ? { id: row.reeId, name: row.reeName } : null,
    entry: entry ? { id: entry.id, status: entry.status, make_public_by: entry.slotHeldUntil, review_due_at: entry.reviewDueAt } : row?.entryId ? { id: row.entryId } : null,
    questions_total: progress.totalCount,
    questions_done: progress.done,
    questions_passed: progress.passedCount,
    score: progress.score,
    fee_credits: row?.fee ?? null,
    finished_at: progress.finishedAt,
    ended_because: state?.runs.find((run) => run.id === progress.id)?.errorCode ?? null,
    runs_left: runsLeft,
    next_run_at: nextRunAt,
    message: runMessage(lang, progress, {
      ree: row?.reeName ?? '',
      bounty: item ? textIn(item.title, lang) : '',
      fee: row?.fee ?? 0,
      runsLeft,
      nextRunAt,
      reePublic: entry?.reePublic ?? false,
      publicBy: entry?.slotHeldUntil ?? null,
      entryStatus: entry?.status ?? null,
    }),
  };
}
