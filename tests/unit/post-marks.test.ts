/** A post's votes and save on its card, as the server and the reader change them (components/content/post-marks.ts). */
import { describe, expect, it } from 'vitest';
import { acceptVote, changeMarks, firstMarks, receiveMarks, shownVote } from '@/components/content/post-marks';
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
    /* Loaded before the vote, with someone else's: the server's pair, whole. The save is its own. */
    expect(receiveMarks(saved, { ...post, helpful: 9 }).shown).toEqual({ helpful: 9, voted: false, saved: true });
    /* Loaded after it. */
    const after = receiveMarks(saved, { ...post, helpful: 12, voted: true, saved: true });
    expect(after.shown).toEqual({ helpful: 12, voted: true, saved: true });
    /* Then taken back somewhere else. */
    expect(receiveMarks(after, { ...post, helpful: 11, voted: false, saved: false }).shown).toEqual({ helpful: 11, voted: false, saved: false });
  });

  it('takes the number and the vote together, so they always belong to each other', () => {
    /* Voted, and someone else took theirs back: 7, not the 8 from before. */
    const voted = changeMarks(firstMarks(post), 'p1', { helpful: 8, voted: true });
    const loaded = receiveMarks(voted, { ...post, voted: true });
    expect(loaded.shown).toEqual({ helpful: 7, voted: true, saved: false });
    expect(receiveMarks(loaded, { ...post, voted: true })).toBe(loaded);
    /* Taken back, and someone else voted. */
    const mine = { ...post, voted: true };
    const taken = changeMarks(firstMarks(mine), 'p1', { helpful: 6, voted: false });
    expect(receiveMarks(taken, post).shown).toEqual({ helpful: 7, voted: false, saved: false });
    /* Undone in another tab, then someone else voted. */
    expect(receiveMarks(voted, { ...post, helpful: 8, voted: false }).shown).toEqual({ helpful: 8, voted: false, saved: false });
    /* A save that changes says nothing about the vote. */
    expect(receiveMarks(voted, { ...post, saved: true }).shown).toEqual({ helpful: 8, voted: true, saved: true });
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

  const before = { helpful: 7, voted: false };
  const arrive = (state: ReturnType<typeof firstMarks>, vote: { helpful: number; voted: boolean }, from = before, id = 'p1') => acceptVote(state, id, from, vote);

  it('that works is the server’s, when nothing came meanwhile', () => {
    expect(arrive(firstMarks(post), { helpful: 8, voted: true }).shown).toEqual({ helpful: 8, voted: true, saved: false });
    /* A save that came meanwhile stays. */
    expect(arrive(receiveMarks(firstMarks(post), { ...post, saved: true }), { helpful: 8, voted: true }).shown).toEqual({ helpful: 8, voted: true, saved: true });
  });

  it('that works late leaves newer values that have it already', () => {
    const newer = receiveMarks(firstMarks(post), { ...post, helpful: 9, voted: true });
    expect(arrive(newer, { helpful: 8, voted: true })).toBe(newer);
  });

  it('that works late replaces values from before it was recorded', () => {
    expect(arrive(receiveMarks(firstMarks(post), { ...post, helpful: 9 }), { helpful: 10, voted: true }).shown).toEqual({ helpful: 10, voted: true, saved: false });
  });

  it('is the same when it takes a vote back', () => {
    const mine = { ...post, voted: true };
    const from = { helpful: 7, voted: true };
    expect(arrive(firstMarks(mine), { helpful: 6, voted: false }, from).shown).toEqual({ helpful: 6, voted: false, saved: false });
    const newer = receiveMarks(firstMarks(mine), { ...post, helpful: 8 });
    expect(arrive(newer, { helpful: 6, voted: false }, from)).toBe(newer);
    expect(arrive(receiveMarks(firstMarks(mine), { ...mine, helpful: 9 }), { helpful: 8, voted: false }, from).shown).toEqual({ helpful: 8, voted: false, saved: false });
  });

  it('for a post that is no longer there changes nothing', () => {
    const other = receiveMarks(firstMarks(post), { id: 'p2', helpful: 7, voted: false, saved: false });
    expect(arrive(other, { helpful: 8, voted: true })).toBe(other);
  });
});
