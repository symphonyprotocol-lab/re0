import { describe, expect, it } from 'vitest';
import { answerBlocks, inlineTokens, isArticle, withoutCitations } from '@/lib/domain/answer-blocks';

describe('answerBlocks', () => {
  it('reads paragraphs, headings, lists and code, whatever the line endings', () => {
    expect(answerBlocks('One [1]\r\ntwo\r\n\r\n## Steps\r\n- a\r\n- b\r\n3. c\r\n4) d\r\n```sh\r\n# not a heading\r\n```\r\nEnd')).toEqual([
      { kind: 'paragraph', lines: ['One [1]', 'two'] },
      { kind: 'heading', level: 2, text: 'Steps' },
      { kind: 'list', ordered: false, start: 1, items: ['a', 'b', 'c', 'd'] },
      { kind: 'code', text: '# not a heading' },
      { kind: 'paragraph', lines: ['End'] },
    ]);
  });

  it('keeps where a numbered list starts', () => {
    expect(answerBlocks('2. b\n3. c')).toEqual([{ kind: 'list', ordered: true, start: 2, items: ['b', 'c'] }]);
  });

  it('reads a table, its rows as wide as its head', () => {
    expect(answerBlocks('Rates:\n| Pass | Pay |\n| --- | ---: |\n| EP | 5,600 [1] |\n| S \\| W |\n| a | b | extra |\nAfter')).toEqual([
      { kind: 'paragraph', lines: ['Rates:'] },
      { kind: 'table', head: ['Pass', 'Pay'], rows: [['EP', '5,600 [1]'], ['S | W', ''], ['a', 'b']] },
      { kind: 'paragraph', lines: ['After'] },
    ]);
  });

  it('leaves text that only looks like a table or a heading as it is', () => {
    expect(answerBlocks('| a | b |\nnot a rule\n#tag')).toEqual([{ kind: 'paragraph', lines: ['| a | b |', 'not a rule', '#tag'] }]);
  });

  it('reads text cut off half way, as it is while being written', () => {
    expect(answerBlocks('```js\nlet a')).toEqual([{ kind: 'code', text: 'let a' }]);
    expect(answerBlocks('| a |')).toEqual([{ kind: 'paragraph', lines: ['| a |'] }]);
    expect(answerBlocks('  \n\n')).toEqual([]);
  });
});

describe('isArticle', () => {
  it.each([
    ['nothing', '', false], ['three paragraphs', 'a\n\nb\n\nc', false], ['four paragraphs', 'a\n\nb\n\nc\n\nd', true],
    ['a heading', '# a', true], ['a list', 'a\n- b', true], ['code', '```\na\n```', true], ['a table', '| a |\n| - |', true], ['inline marks only', '**a** `b` [1]', false],
  ])('%s', (_, text, expected) => {
    expect(isArticle(answerBlocks(text))).toBe(expected);
  });
});

describe('inlineTokens', () => {
  it('reads marks and source numbers', () => {
    expect(inlineTokens('a **b** *c* `d [1]` [2][12] [123]')).toEqual([
      { kind: 'text', text: 'a ' }, { kind: 'bold', text: 'b' }, { kind: 'text', text: ' ' }, { kind: 'italic', text: 'c' }, { kind: 'text', text: ' ' },
      { kind: 'code', text: 'd [1]' }, { kind: 'text', text: ' ' }, { kind: 'cite', index: 2 }, { kind: 'cite', index: 12 }, { kind: 'text', text: ' [123]' },
    ]);
  });

  it('reads a summary’s markers only in a summary', () => {
    expect(inlineTokens('x [A2][B]')).toEqual([{ kind: 'text', text: 'x [A2][B]' }]);
    expect(inlineTokens('x [A2][B][F]', true)).toEqual([{ kind: 'text', text: 'x ' }, { kind: 'source', marker: 'A2' }, { kind: 'source', marker: 'B' }, { kind: 'text', text: '[F]' }]);
  });
});

it('withoutCitations drops only the source numbers', () => {
  expect(withoutCitations('Yes [1][2], see [A] and [123].')).toBe('Yes, see [A] and [123].');
});
