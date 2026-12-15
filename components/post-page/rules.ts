import { channelHref } from '@/lib/domain/hashtags';
import { postsHref } from '@/lib/domain/posts-view';
import { FOLLOWUP_FOLD_HEAD, FOLLOWUP_FOLD_TAIL, FOLLOWUP_ROUND_ANSWERS, type AiAnswerView, type FollowupView, type PostAnswerView, type PostView } from '@/lib/domain/post';

/*
 * A post's page, apart from how it looks (components/post-page). What each
 * viewer may read and do is the server's: here it only decides what is
 * worth showing a button for.
 */

/** While anything is still being written, the page asks for the post again this often. */
export const POLL_MS = 2_500;
/** A round no Ree answered may still get its AI answer, written right after: the page waits this long for one. */
export const AI_WAIT_MS = 3 * 60_000;

export const isMine = (post: PostView): boolean => post.author.kind !== 'visitor' && post.author.kind !== 'example' && post.author.mine;

/** Anyone who may see it can act on it. One in the trash, under review or taken down only takes what its author does to the post itself. */
export const isLive = (post: PostView): boolean => post.status === 'published' && !post.deleted;

/**
 * Where the page's "← 返回" goes when the reader has no page of this site to
 * go back to (components/ui/kit/back-link.tsx): a search engine, a shared
 * link. Its author's own post goes to 我的帖子, on the tab (and filter)
 * that lists it in every state: the trash, under review, private,
 * archived. Anyone else's goes to its first channel, the posts on the same
 * subject, and without one to Explore's 帖子, the feed every public post
 * is in.
 */
export function postBackHref(post: PostView): string {
  if (isMine(post)) {
    if (post.deleted) return '/me/posts?tab=trash';
    /* 私密 lists an archived post only when its filter asks for archived ones. */
    if (post.visibility === 'private') return post.archived ? '/me/posts?tab=private&archived=1' : '/me/posts?tab=private';
    return '/me/posts?tab=public';
  }
  const channel = post.visibility === 'public' ? post.channels[0] : undefined;
  return channel ? channelHref(channel) : postsHref('for_you');
}

export const answersShown = (answers: readonly PostAnswerView[]) => answers.filter((entry) => entry.state === 'answered');
export const answersComing = (answers: readonly PostAnswerView[]) => answers.filter((entry) => entry.state === 'queued' || entry.state === 'answering');

/** Being written, or about to be: `quiet` is a round of the viewer's own that settled with nothing in it. */
function aiComing(ai: AiAnswerView | null, quiet: boolean, at: string, now: number): boolean {
  return ai?.state === 'running' || (ai === null && quiet && now - Date.parse(at) < AI_WAIT_MS);
}

/** Nothing on the page is still on its way. */
export function isSettled(post: PostView, now: number): boolean {
  const asked = post.author.kind === 'user' || post.author.kind === 'hidden';
  return (
    post.status !== 'pending' &&
    post.answerState === 'done' &&
    post.summary?.state !== 'running' &&
    !post.paidRequests.some((entry) => entry.state === 'answering') &&
    !aiComing(post.aiAnswer, isMine(post) && isLive(post) && post.answered === 0 && post.paidRequests.length === 0 && asked, post.createdAt, now) &&
    post.followups.every(
      (round) =>
        round.status !== 'pending' &&
        round.answerState === 'done' &&
        !round.paidRequests.some((entry) => entry.state === 'answering') &&
        !aiComing(round.aiAnswer, round.author.mine && round.status === 'published' && round.answers.length === 0 && round.paidRequests.length === 0 && round.awaiting === 0, round.createdAt, now),
    )
  );
}

/** What else on the page comes from the server (the Rees beside the post, the balance): when this changes, it is out of date. */
export function shownState(post: PostView): string {
  const requests = (entries: PostView['paidRequests']) => entries.map((entry) => entry.state).join(',');
  return [
    post.answered,
    post.summary?.state,
    post.spent,
    post.aiAnswer?.state,
    requests(post.paidRequests),
    post.followups.map((round) => [round.answerState, round.answers.length, round.spent, round.aiAnswer?.state, requests(round.paidRequests)].join(':')).join(),
  ].join('|');
}

export interface Thread {
  /** In the thread, oldest first. */
  rounds: FollowupView[];
  /** 继续问 AI rounds, folded away once a Ree has answered. */
  aiRounds: FollowupView[];
  /** A round's number: the ones everyone can see are counted. */
  numberOf: Map<string, number>;
}

export function threadOf(post: PostView): Thread {
  const ai = post.followups.filter((round) => round.aiOnly);
  const fold = ai.length > 0 && answersShown(post.answers).length > 0;
  const rounds = fold ? post.followups.filter((round) => !round.aiOnly) : post.followups;
  return {
    rounds,
    aiRounds: fold ? ai : [],
    numberOf: new Map(rounds.filter((round) => round.status === 'published' || round.status === 'hidden').map((round, index) => [round.id, index + 1])),
  };
}

/**
 * A thread long enough to fold its middle (more than FOLLOWUP_FOLD_HEAD +
 * FOLLOWUP_FOLD_TAIL rounds, mock-up v47 folds: 7 rounds, 2 shown, 2 folded,
 * the last 3 shown). Only then are anyone else's rounds short cards.
 */
export const longThread = (rounds: readonly FollowupView[]): boolean => rounds.length > FOLLOWUP_FOLD_HEAD + FOLLOWUP_FOLD_TAIL;

/** The thread as it is listed: a long one leaves out its middle (`fold`, with how many) until it is opened. */
export function listedRounds(rounds: readonly FollowupView[], open: boolean): (FollowupView | { fold: number })[] {
  const hidden = rounds.length - FOLLOWUP_FOLD_HEAD - FOLLOWUP_FOLD_TAIL;
  if (open || hidden <= 0) return [...rounds];
  return [...rounds.slice(0, FOLLOWUP_FOLD_HEAD), { fold: hidden }, ...rounds.slice(-FOLLOWUP_FOLD_TAIL)];
}

/** What has to be unfolded for an address's `#f-<round>`, `#a-<answer>` or `#ai-<answer>` to be on the page. */
export function unfoldFor(hash: string, post: PostView): { thread: boolean; ai: boolean; round: string | null } | null {
  const [, kind, id] = /^#(f|a|ai)-(.+)$/.exec(hash) ?? [];
  if (!id) return null;
  const round = post.followups.find((entry) => (kind === 'f' ? entry.id === id : kind === 'ai' ? entry.aiAnswer?.id === id : entry.answers.some((answer) => answer.id === id)));
  if (!round) return null;
  const { rounds, aiRounds } = threadOf(post);
  const listed = listedRounds(rounds, false);
  const at = kind === 'a' ? answersShown(round.answers).findIndex((answer) => answer.id === id) : -1;
  return {
    thread: rounds.includes(round) && !listed.includes(round),
    ai: aiRounds.includes(round),
    round: at >= FOLLOWUP_ROUND_ANSWERS ? round.id : null,
  };
}

/** The post with one answer, of the first round or of a follow-up, changed. */
export function withAnswer(post: PostView, id: string, change: Partial<PostAnswerView>): PostView {
  const apply = (entry: PostAnswerView) => (entry.id === id ? { ...entry, ...change } : entry);
  return { ...post, answers: post.answers.map(apply), followups: post.followups.map((round) => ({ ...round, answers: round.answers.map(apply) })) };
}

/**
 * After a vote on an answer, from what the server says it has now. A
 * first-round answer's 有帮助 is part of the post's number too. On a
 * private post 有帮助 and 没帮助 take each other back.
 */
export function withVote(post: PostView, id: string, now: { helpful: number; voted: boolean; unhelpful?: number; unvoted?: boolean }): PostView {
  const first = post.answers.find((entry) => entry.id === id);
  const answer = first ?? post.followups.flatMap((round) => round.answers).find((entry) => entry.id === id);
  if (!answer) return post;
  const tookBack = now.unvoted === undefined && now.voted && answer.unvoted;
  const change: Partial<PostAnswerView> = {
    helpful: now.helpful,
    voted: now.voted,
    ...(tookBack ? { unvoted: false, unhelpful: Math.max(0, answer.unhelpful - 1) } : {}),
    ...(now.unvoted !== undefined ? { unvoted: now.unvoted, unhelpful: now.unhelpful ?? 0 } : {}),
  };
  const next = withAnswer(post, id, change);
  return first ? { ...next, helpful: Math.max(0, post.helpful + now.helpful - first.helpful) } : next;
}

/** The post with the requests of one round changed: its first (`scope` null) or a follow-up's. */
export function withRequests(post: PostView, scope: string | null, change: (entries: PostView['paidRequests']) => PostView['paidRequests']): PostView {
  if (scope === null) return { ...post, paidRequests: change(post.paidRequests) };
  return { ...post, followups: post.followups.map((round) => (round.id === scope ? { ...round, paidRequests: change(round.paidRequests) } : round)) };
}

/** The post with the AI answer of one round changed. */
export function withAi(post: PostView, scope: string | null, ai: AiAnswerView): PostView {
  if (scope === null) return { ...post, aiAnswer: ai };
  return { ...post, followups: post.followups.map((round) => (round.id === scope ? { ...round, aiAnswer: ai } : round)) };
}

/** The token a follow-up is sent with, and what it was made for. */
export interface FollowupToken {
  token: string;
  for: string;
}

/**
 * The same token for the same follow-up, so that sending it again after its
 * answer was lost finds the one it made; a new one once its words or its
 * Rees change, which is another follow-up. Prices are left out: agreeing to
 * a new one is still the same.
 */
export function followupToken(last: FollowupToken | null, asked: { question: string; mentions: readonly string[]; added: readonly string[] }, make: () => string): FollowupToken {
  const key = JSON.stringify([asked.question.trim(), asked.mentions, asked.added]);
  return last?.for === key ? last : { token: make(), for: key };
}
