/** Pasted text's counters (components/knowledge/pasted-text.ts) agree with what the server accepts. */
import { describe, expect, it } from 'vitest';
import { pastedLengths } from '@/components/knowledge/pasted-text';
import { TEXT_SOURCE_LIMITS } from '@/lib/constants';
import { validText } from '@/lib/domain/knowledge';

describe('pasted text', () => {
  it('counts a title by characters and its content by UTF-16 units, without the spaces around them', () => {
    expect(pastedLengths('  潮汐🌊 ', '\n🌊 a \n')).toEqual({ title: 3, content: 4, titleOver: false, contentOver: false });
  });

  it('is over exactly where the server refuses it', () => {
    const title = '🌊'.repeat(TEXT_SOURCE_LIMITS.title);
    const content = '🌊'.repeat(TEXT_SOURCE_LIMITS.content / 2);
    for (const [t, c] of [[title, content], [`${title}x`, 'c'], ['t', `${content}x`], [`  ${title}  `, ` ${content}\n`]] as const) {
      const { titleOver, contentOver } = pastedLengths(t, c);
      expect(validText(t, c)).toBe(!titleOver && !contentOver);
    }
    expect(pastedLengths(title, content)).toMatchObject({ titleOver: false, contentOver: false });
    expect(pastedLengths(`${title}x`, `${content}x`)).toMatchObject({ titleOver: true, contentOver: true });
  });
});
