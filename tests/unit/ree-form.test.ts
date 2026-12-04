/** 设置: how many changes are not saved yet (components/ree-form/changes.ts). */
import { describe, expect, it } from 'vitest';
import { changeCount } from '@/components/ree-form/changes';

describe('what is not saved yet', () => {
  const saved = { name: 'Tides', tags: ['sea'], queryFee: 0, answersPosts: null as boolean | null, sheet: { features: [{ title: 'a', body: '' }] } };

  it('counts each changed field once, however much of it changed', () => {
    expect(changeCount({ ...saved }, saved)).toBe(0);
    expect(changeCount({ ...saved, name: 'Tides and moons', tags: ['sea', 'moon'] }, saved)).toBe(2);
    expect(changeCount({ ...saved, sheet: { features: [{ title: 'b', body: 'c' }] } }, saved)).toBe(1);
  });

  it('goes back to nothing when a change is undone', () => {
    const edited = { ...saved, tags: [...saved.tags, 'moon'] };
    expect(changeCount(edited, saved)).toBe(1);
    expect(changeCount({ ...edited, tags: ['sea'] }, saved)).toBe(0);
  });

  it('tells an unset choice from off, and an emptied number from 0', () => {
    expect(changeCount({ ...saved, answersPosts: false }, saved)).toBe(1);
    expect(changeCount({ ...saved, queryFee: Number.NaN }, saved)).toBe(1);
    expect(changeCount({ ...saved, queryFee: Number.NaN }, { ...saved, queryFee: Number.NaN })).toBe(0);
  });
});
