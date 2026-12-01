/** A post's votes and save on its card, as the server and the reader change them (components/content/post-marks.ts). */
import { describe, expect, it } from 'vitest';
import { changeMarks, firstMarks, receiveMarks, shownVote } from '@/components/content/post-marks';
import { turnedVote } from '@/components/content/requests';

const post = { id: 'p1', helpful: 7, voted: false, saved: false };

describe('what a card keeps', () => {
  it('starts as the post is, and nothing is new until a value is', () => {
    const state = firstMarks(post);
    expect(state.shown).toEqual({ helpful: 7, voted: false, saved: false });
    /* Drawn again, or loaded again with the same values. */
    expect(receiveMarks(state, { ...post })).toBe(state);
  });

  it('keeps what the reader did until the server says something new', () => {
    const voted = changeMarks(firstMarks(post), 'p1', { helpful: 8, voted: true });
    expect(receiveMarks(voted, post)).toBe(voted);
    const saved = changeMarks(voted, 'p1', { saved: true });
    expect(saved.shown).toEqual({ helpful: 8, voted: true, saved: true });
    /* Loaded before the vote, with someone else's: the reader's own stay. */
    expect(receiveMarks(saved, { ...post, helpful: 9 }).shown).toEqual({ helpful: 9, voted: true, saved: true });
    /* Loaded after it. */
    const after = receiveMarks(saved, { ...post, helpful: 12, voted: true, saved: true });
    expect(after.shown).toEqual({ helpful: 12, voted: true, saved: true });
    /* Then taken back somewhere else. */
    expect(receiveMarks(after, { ...post, helpful: 11, voted: false, saved: false }).shown).toEqual({ helpful: 11, voted: false, saved: false });
  });

  it('starts again for another post, and drops what comes late for the last one', () => {
    const voted = changeMarks(firstMarks(post), 'p1', { helpful: 8, voted: true });
    const other = receiveMarks(voted, { id: 'p2', helpful: 7, voted: false, saved: true });
    expect(other).toEqual(firstMarks({ id: 'p2', helpful: 7, voted: false, saved: true }));
    expect(changeMarks(other, 'p1', { helpful: 99, voted: true, saved: false })).toBe(other);
  });
});

describe('a vote on its way', () => {
  it('shows over the post’s own, whatever arrives meanwhile', () => {
    const pending = { id: 'p1', vote: turnedVote(post) };
    expect(shownVote(post, null)).toEqual({ helpful: 7, voted: false });
    expect(shownVote(post, pending)).toEqual({ helpful: 8, voted: true });
    const refreshed = receiveMarks(firstMarks(post), { ...post, helpful: 20 });
    expect(shownVote({ id: 'p1', ...refreshed.shown }, pending)).toEqual({ helpful: 8, voted: true });
    /* Another post in its place has its own. */
    expect(shownVote({ ...post, id: 'p2' }, pending)).toEqual({ helpful: 7, voted: false });
  });

  it('that fails late goes back to the newest values, not to the ones before the press', () => {
    const state = receiveMarks(firstMarks(post), { ...post, helpful: 20, saved: true });
    expect(shownVote({ id: 'p1', ...state.shown }, null)).toEqual({ helpful: 20, voted: false });
    expect(state.shown.saved).toBe(true);
  });

  it('that works is the server’s', () => {
    const state = changeMarks(receiveMarks(firstMarks(post), { ...post, helpful: 20 }), 'p1', { helpful: 21, voted: true });
    expect(shownVote({ id: 'p1', ...state.shown }, null)).toEqual({ helpful: 21, voted: true });
  });
});
