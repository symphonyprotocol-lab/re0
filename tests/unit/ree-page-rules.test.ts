/** The Ree page's decisions: its tabs, its owner's actions, its comments and the thin bar. */
import { describe, expect, it } from 'vitest';
import { nextShown } from '@/components/content/top-bar';
import { afterOwnerAction } from '@/components/ree-page/answers';
import { publishIssue, withComment, withoutComment } from '@/components/ree-page/comments';
import { reeTabAddress, reeTabOf, reeTabOfHash } from '@/components/ree-page/rules';
import type { PostView } from '@/lib/domain/post';
import type { ReeCommentPage } from '@/lib/domain/ree-comment';

describe('the tabs', () => {
  it('open from the address, old links included', () => {
    expect([{}, { tab: 'comments' }, { tab: 'intro' }, { tab: 'other' }, { tab: ['intro', 'x'] }, { ap: '2' }, { ap: '2', tab: 'comments' }].map(reeTabOf)).toEqual(['qa', 'comments', 'intro', 'qa', 'intro', 'intro', 'comments']);
    expect(['', '#ask', '#comments'].map(reeTabOfHash)).toEqual([null, null, 'comments']);
  });

  it('are in the address, in its language', () => {
    expect(reeTabAddress('/zh/r/tax', '', 'comments')).toBe('/zh/r/tax?tab=comments');
    expect(reeTabAddress('/zh/r/tax', '?tab=comments', 'qa')).toBe('/zh/r/tax');
    expect(reeTabAddress('/zh/r/tax', '?ap=2&tab=intro&utm_source=x', 'comments')).toBe('/zh/r/tax?tab=comments');
  });

  it('leave an open post window as it is', () => {
    expect(reeTabAddress('/en/r/tax', '?tab=intro&compose=public&ree=a&name=Tax+Helper', 'comments')).toBe('/en/r/tax?tab=comments&compose=public&ree=a&name=Tax+Helper');
  });
});

describe('the owner’s actions', () => {
  const post = (id: string, pinned = false) => ({ id, answers: [{ id: `${id}-a`, pinned }, { id: `${id}-b`, pinned: false }] }) as unknown as PostView;
  const shape = (items: PostView[]) => items.map((item) => [item.id, item.answers[0]!.pinned]);

  it('pin one at a time, first in the list, then another, then none, and hide', () => {
    const one = afterOwnerAction([post('a'), post('b'), post('c')], 'c', 'pin');
    expect(shape(one)).toEqual([['c', true], ['a', false], ['b', false]]);
    const other = afterOwnerAction(one, 'b', 'pin');
    expect(shape(other)).toEqual([['b', true], ['c', false], ['a', false]]);
    const none = afterOwnerAction(other, 'b', 'unpin');
    expect(shape(none)).toEqual([['b', false], ['c', false], ['a', false]]);
    expect(shape(afterOwnerAction(none, 'c', 'hide'))).toEqual([['b', false], ['a', false]]);
    /* Only the first answer is this Ree's. */
    expect(one[0]!.answers[1]!.pinned).toBe(false);
  });
});

describe('comments', () => {
  const comment = (id: string) => ({ id, authorName: 'A', authorAvatar: null, content: id, createdAt: '2026-12-01T00:00:00Z' });
  const page: ReeCommentPage = { items: [comment('a')], total: 5, next: 'n' };

  it('appear once, however often the answer comes', () => {
    const once = withComment(page, comment('b'));
    expect([once.items.map((item) => item.id), once.total, once.next]).toEqual([['b', 'a'], 6, 'n']);
    expect(withComment(once, comment('b'))).toBe(once);
  });

  it('go once, and the number never goes below none', () => {
    const gone = withoutComment(page, 'a');
    expect([gone.items, gone.total]).toEqual([[], 4]);
    expect(withoutComment(gone, 'a')).toBe(gone);
    expect(withoutComment({ ...page, total: 0 }, 'a').total).toBe(0);
  });

  it('say why one was refused', () => {
    expect([401, 404, 422, 429, 409, 500].map(publishIssue)).toEqual(['expired', 'unavailable', 'invalid', 'rateLimited', 'publishError', 'publishError']);
  });
});

it('the thin bar shows once the title is gone, and hides only once it is well back', () => {
  const seen = [200, 5, 3, -80, 30, 60, 61, 30].reduce<boolean[]>((before, bottom) => [...before, nextShown(before.at(-1) ?? false, bottom)], []);
  expect(seen).toEqual([false, false, true, true, true, true, false, false]);
});
