/** Notices that count Rees read right at one (audit #9): English says "A Ree", Chinese keeps its one form. */
import { describe, expect, it } from 'vitest';
import { messages } from '@/i18n';
import { fill, plural } from '@/i18n/format';

const keys = ['postAnswered', 'postPaidRequests', 'followupAnswered', 'followupPaidRequests'] as const;

describe('Ree counts in notices', () => {
  it('says "A Ree" for one and the number otherwise, in English', () => {
    const l = messages('en').notices.lines;
    for (const key of keys) {
      expect(fill(plural(1, l[key]), { n: '1', question: 'Q' })).toMatch(/^A Ree /);
      expect(fill(plural(3, l[key]), { n: '3', question: 'Q' })).toMatch(/^3 Rees /);
      expect(fill(plural(0, l[key]), { n: '0', question: 'Q' })).toMatch(/^0 Rees /);
    }
  });

  it('keeps one sentence for every count in Chinese', () => {
    const l = messages('zh').notices.lines;
    for (const key of keys) expect(l[key].one).toBe(l[key].other);
  });
});
