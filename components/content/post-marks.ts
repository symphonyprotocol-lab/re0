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

export function firstMarks({ id, helpful, voted, saved }: Post): MarksState {
  const marks = { helpful, voted, saved };
  return { id, server: marks, shown: marks };
}

/**
 * With the post as the page has it now. Each value that is new is taken;
 * one that is as the page had it before says nothing about what the reader
 * did since, which stays. The same state when nothing is new.
 */
export function receiveMarks(state: MarksState, post: Post): MarksState {
  const next = firstMarks(post);
  if (post.id !== state.id) return next;
  const { server, shown } = state;
  if (post.helpful === server.helpful && post.voted === server.voted && post.saved === server.saved) return state;
  return {
    ...next,
    shown: {
      helpful: post.helpful === server.helpful ? shown.helpful : post.helpful,
      voted: post.voted === server.voted ? shown.voted : post.voted,
      saved: post.saved === server.saved ? shown.saved : post.saved,
    },
  };
}

/** After the server took what the reader did to post `id`. Nothing, when another post is shown by now. */
export function changeMarks(state: MarksState, id: string, change: Partial<PostMarks>): MarksState {
  return id === state.id ? { ...state, shown: { ...state.shown, ...change } } : state;
}

/**
 * The vote to show: the one on its way for this post, else the post's own.
 * One that fails is only dropped, so what shows then is the newest there
 * is, not what was there before the press.
 */
export function shownVote(post: Pick<PostView, 'id' | 'helpful' | 'voted'>, pending: { id: string; vote: PostVote } | null): PostVote {
  return pending?.id === post.id ? pending.vote : { helpful: post.helpful, voted: post.voted };
}
