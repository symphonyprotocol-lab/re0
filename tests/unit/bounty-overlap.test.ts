import { describe, expect, it } from 'vitest';
import { BOUNTY_OVERLAP, overlapText, referenceCoverage } from '@/lib/domain/bounty-overlap';

describe('bounty overlap', () => {
  it('prepares text for comparison', () => {
    expect(overlapText('Tylosaurus, 1869 — 海王龙！')).toBe('tylosaurus1869海王龙');
  });

  it('is 1 when the source holds the whole answer', () => {
    const answer = 'Tylosaurus has a long toothless rostrum at the tip of its snout.';
    expect(referenceCoverage(`Notes.\n${answer.toUpperCase().replace(/ /g, '  ')}\nMore notes.`, [answer])).toEqual([1]);
  });

  it('is partial for part of an answer, and per answer', () => {
    const [part, none] = referenceCoverage('zz abcdefghijkl zz', ['abcdefghijklmnop', 'qrstuvwxyz123456']);
    expect(part).toBeGreaterThan(0);
    expect(part).toBeLessThan(1);
    expect(none).toBe(0);
  });

  it('compares Chinese text', () => {
    const answer = '海王龙的吻部前端有一段没有牙的延长，沧龙没有。';
    expect(referenceCoverage(`笔记：${answer}`, [answer])[0]).toBe(1);
    expect(referenceCoverage('完全无关的一段话，讲的是别的事情。', [answer])[0]).toBe(0);
  });

  it('does not measure an answer too short to compare', () => {
    expect(referenceCoverage('anything at all', ['short', ''])).toEqual([null, null]);
    expect(referenceCoverage('x'.repeat(BOUNTY_OVERLAP.span), ['x'.repeat(BOUNTY_OVERLAP.span)])).toEqual([1]);
  });
});
