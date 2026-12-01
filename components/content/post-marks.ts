import type { PostView } from '@/lib/domain/post';
import type { PostVote } from '@/components/content/requests';

/*
 * A post's votes and save where it is shown, apart from how they look. They
 * change from two sides: the server, whenever the page is loaded again, and
 * the reader, whose votes and saves the page does not load again for.
 */

export interface PostMarks extends PostVote {
  saved: boolean;
}

export interface MarksState {
  id: string;
  /** As the page last had them. */
  server: PostMarks;
  /** What to show: those, with what the reader did since. */
  shown: PostMarks;
}

type Post = Pick<PostView, 'id' | 'helpful' | 'voted' | 'saved'>;

const sameVote = (a: PostVote, b: PostVote) => a.helpful === b.helpful && a.voted === b.voted;

export function firstMarks({ id, helpful, voted, saved }: Post): MarksState {
  const marks = { helpful, voted, saved };
  return { id, server: marks, shown: marks };
}

/**
 * With the post as the page has it now. The vote (its number and the
 * reader's own, always together) and the save are each taken when new; as
 * the page had them before, they say nothing about what the reader did
 * since, which stays. The same state when nothing is new.
 *
 * Only the values are compared: ones that went back to what the page had
 * before look like nothing new.
 */
export function receiveMarks(state: MarksState, post: Post): MarksState {
  const next = firstMarks(post);
  if (post.id !== state.id) return next;
  const { server, shown } = state;
  const vote = sameVote(post, server) ? shown : post;
  const save = post.saved === server.saved ? shown : post;
  if (vote === shown && save === shown) return state;
  return { ...next, shown: { helpful: vote.helpful, voted: vote.voted, saved: save.saved } };
}

/** After the server took what the reader did to post `id`. Nothing, when another post is shown by now. */
export function changeMarks(state: MarksState, id: string, change: Partial<PostMarks>): MarksState {
  return id === state.id ? { ...state, shown: { ...state.shown, ...change } } : state;
}

/**
 * After the server took a vote on post `id`: `vote` is its answer, and
 * `before` the vote the post had when it was pressed. A vote that came
 * meanwhile and has the reader's own as the answer does is newer, and
 * stays. One without it is from before the server had it. Nothing, when
 * another post is shown by now.
 */
export function acceptVote(state: MarksState, id: string, before: PostVote, vote: PostVote): MarksState {
  if (id === state.id && !sameVote(state.shown, before) && state.shown.voted === vote.voted) return state;
  return changeMarks(state, id, { helpful: vote.helpful, voted: vote.voted });
}

/**
 * The vote to show: the one on its way for this post, else the post's own.
 * One that fails is only dropped, so what shows then is the newest there
 * is, not what was there before the press.
 */
export function shownVote(post: Pick<PostView, 'id' | 'helpful' | 'voted'>, pending: { id: string; vote: PostVote } | null): PostVote {
  return pending?.id === post.id ? pending.vote : { helpful: post.helpful, voted: post.voted };
}
