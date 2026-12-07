/** `plural` picks a count's words: the singular only for exactly one. */
import { describe, expect, it } from 'vitest';
import { fill, plural } from '@/i18n/format';

const forms = { one: '{n} page', other: '{n} pages' };

describe('plural', () => {
  it('takes the singular only for exactly one', () => {
    expect(plural(1, forms)).toBe('{n} page');
    expect(plural(0, forms)).toBe('{n} pages');
    expect(plural(2, forms)).toBe('{n} pages');
    expect(plural(1.5, forms)).toBe('{n} pages');
  });

  it('leaves the placeholders to fill', () => {
    expect(fill(plural(1, forms), { n: 1 })).toBe('1 page');
    expect(fill(plural(0, forms), { n: 0 })).toBe('0 pages');
  });
});
