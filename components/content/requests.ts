import type { AiAnswerView, PostView } from '@/lib/domain/post';

/*
 * What the shared buttons send, and what its answer means, apart from how
 * they look. Each sends one request and never throws: a network that is
 * down is a failure like any other. The server checks every one.
 */

/** The answer, or null when there was none. */
async function send(url: string, method: string, body?: unknown): Promise<Response | null> {
  try {
    return await fetch(url, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch {
    return null;
  }
}

/** Its body, or null when it is not what was asked for. */
async function read<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

/* ---- A post: 有帮助 and 收藏 ---- */

export interface PostVote {
  helpful: number;
  voted: boolean;
}

/** The other way round, as it shows before the server answers. */
export function turnedVote({ helpful, voted }: PostVote): PostVote {
  return { helpful: Math.max(0, helpful + (voted ? -1 : 1)), voted: !voted };
}

/** Turns the vote of `post`, as it was before the press. `vote` is what to show now: the server's, or that again if it failed. */
export async function votePost(post: Pick<PostView, 'id' | 'helpful' | 'voted'>): Promise<{ ok: boolean; vote: PostVote; rewarded: boolean }> {
  const response = await send(`/api/posts/${post.id}/helpful`, 'POST', { on: !post.voted });
  const body = response?.ok ? await read<PostVote & { taskReward?: number }>(response) : null;
  if (!body) return { ok: false, vote: { helpful: post.helpful, voted: post.voted }, rewarded: false };
  return { ok: true, vote: { helpful: Number(body.helpful) || 0, voted: body.voted === true }, rewarded: Number(body.taskReward) > 0 };
}

/** Saves or unsaves it. `saved` is what it is now. */
export async function savePost(post: Pick<PostView, 'id' | 'saved'>): Promise<{ ok: boolean; saved: boolean }> {
  const response = await send(`/api/posts/${post.id}/save`, 'POST', { on: !post.saved });
  return response?.ok ? { ok: true, saved: !post.saved } : { ok: false, saved: post.saved };
}

/* ---- A Ree ---- */

/** Saves (`on`) or unsaves a Ree. Only `done` changed anything; on `signIn` the session has ended. */
export async function favoriteRee(reeId: string, on: boolean): Promise<'done' | 'signIn' | 'unavailable' | 'failed'> {
  const response = await send(`/api/rees/${reeId}/favorite`, on ? 'PUT' : 'DELETE');
  if (response?.status === 401) return 'signIn';
  if (response?.status === 404) return 'unavailable';
  return response?.ok ? 'done' : 'failed';
}

/* ---- An AI answer ---- */

/** Votes on it; the vote it already has is taken back. `ai` is what to show now: unchanged if it failed. */
export async function voteAiAnswer(ai: AiAnswerView, choice: 'helpful' | 'unhelpful'): Promise<{ ok: boolean; ai: AiAnswerView }> {
  const response = await send(`/api/posts/ai-answers/${ai.id}/vote`, 'POST', { vote: ai.vote === choice ? null : choice });
  const body = response?.ok ? await read<{ vote?: AiAnswerView['vote'] }>(response) : null;
  return body ? { ok: true, ai: { ...ai, vote: body.vote ?? null } } : { ok: false, ai };
}

export async function reportAiAnswer(id: string): Promise<boolean> {
  return (await send(`/api/posts/ai-answers/${id}/report`, 'POST'))?.ok ?? false;
}

/** `outdated`: it has been written, or a Ree has answered, since; the post has to be loaded again. */
export type AiGeneration = { state: 'started' | 'outdated' | 'failed' } | { state: 'insufficient'; needed: number; balance: number };

/** Has the AI answer of one round written: the post's first, or a follow-up's. */
export async function generateAiAnswer(postId: string, followupId: string | null): Promise<AiGeneration> {
  const response = await send(`/api/posts/${postId}/ai-answer`, 'POST', { followupId });
  if (!response) return { state: 'failed' };
  if (response.ok) return { state: 'started' };
  const body = (await read<{ error?: string; needed?: number; balance?: number }>(response)) ?? {};
  if (response.status === 402) return { state: 'insufficient', needed: Number(body.needed) || 0, balance: Number(body.balance) || 0 };
  return { state: body.error === 'already' || body.error === 'answered' ? 'outdated' : 'failed' };
}
