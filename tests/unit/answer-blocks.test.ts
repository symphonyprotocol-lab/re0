import { describe, expect, it, vi } from 'vitest';
import { answerBlocks, inlineTokens, TABLE_CELLS, TABLE_COLUMNS, isArticle, withoutCitations } from '@/lib/domain/answer-blocks';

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

describe('how much a table may draw', () => {
  /** A table whose rows are all filled up to its head. */
  const table = (columns: number, rows: number) => [`|${'a|'.repeat(columns)}`, `|${'-|'.repeat(columns)}`, ...Array.from({ length: rows }, () => '||')].join('\n');
  const cellsIn = (text: string) => answerBlocks(text).reduce((sum, block) => sum + (block.kind === 'table' ? [block.head, ...block.rows].reduce((count, row) => count + row.length, 0) : 0), 0);

  it('draws one up to the widest, and shows a wider one as it was written', () => {
    expect(cellsIn(table(TABLE_COLUMNS, 2))).toBe(TABLE_COLUMNS * 3);
    const wide = table(TABLE_COLUMNS + 1, 2);
    expect(answerBlocks(wide)).toEqual([{ kind: 'code', text: wide }]);
    /* A bar inside a cell is not another column. */
    expect(answerBlocks(`|${'a \\| b|'.repeat(TABLE_COLUMNS)}\n|${'-|'.repeat(TABLE_COLUMNS)}`)).toMatchObject([{ kind: 'table', head: Array(TABLE_COLUMNS).fill('a | b') }]);
  });

  it('counts its head and every row as wide as the head: exactly the most, then one more row', () => {
    const rows = TABLE_CELLS / 4 - 1;
    expect(cellsIn(table(4, rows))).toBe(TABLE_CELLS);
    const long = table(4, rows + 1);
    expect(answerBlocks(long)).toEqual([{ kind: 'code', text: long }]);
    const narrow = table(1, TABLE_CELLS);
    expect(answerBlocks(narrow)).toEqual([{ kind: 'code', text: narrow }]);
  });

  it('shares them between all of an answer’s tables', () => {
    const half = table(5, TABLE_CELLS / 10 - 1);
    expect(answerBlocks([half, half, table(1, 0), 'After'].join('\n\n'))).toMatchObject([{ kind: 'table' }, { kind: 'table' }, { kind: 'code', text: '|a|\n|-|' }, { kind: 'paragraph', lines: ['After'] }]);
    /* One too large for what is left takes nothing from a smaller one after it. */
    expect(answerBlocks([half, table(6, 99), table(2, 1)].join('\n\n')).map((block) => block.kind)).toEqual(['table', 'code', 'table']);
    expect(cellsIn(Array(40).fill(table(20, 49)).join('\n\n'))).toBe(TABLE_CELLS);
  });

  it('loses nothing of one it does not draw, or of what is around it', () => {
    const big = `| **a** [1] |${'`b`|'.repeat(TABLE_COLUMNS)}\n|${' :-: |'.repeat(TABLE_COLUMNS + 1)}\n  | x \\| y |  \n| too | many |`;
    expect(answerBlocks(`Before\n${big}\nAfter`)).toEqual([{ kind: 'paragraph', lines: ['Before'] }, { kind: 'code', text: big }, { kind: 'paragraph', lines: ['After'] }]);
  });

  it('makes no more than the text is long, whatever the text', () => {
    const size = (text: string) => answerBlocks(text).reduce((sum, block) => sum + (block.kind === 'table' ? block.head.length * (block.rows.length + 1) : block.kind === 'list' ? block.items.length : block.kind === 'paragraph' ? block.lines.length : 1), 0);
    const fill = (piece: string) => piece.repeat(Math.ceil(20_000 / piece.length));
    for (const piece of ['- \n', '-  a\n', '1. \n', '# \n', '```\n', '|a|\n|-|\n||\n\n', '|-|\n', '||\n', '|a|\n|-|\n', 'a\n\n', 'a\n', '\n', '| a\n', `${table(20, 49)}\n\n`, `${table(400, 1000)}\n\n`]) {
      const text = fill(piece);
      expect(size(text), JSON.stringify(piece.slice(0, 20))).toBeLessThanOrEqual(text.length / 2 + TABLE_CELLS);
    }
  });

  it('reads each row once, not once for every row before it', () => {
    /* Each of these lines could be a table's head, its rule or a row. */
    const test = vi.spyOn(RegExp.prototype, 'test');
    try {
      const reads = (lines: number) => {
        test.mockClear();
        answerBlocks(Array(lines).fill('|-|').join('\n'));
        return test.mock.calls.length;
      };
      const [few, many] = [reads(TABLE_CELLS * 2), reads(TABLE_CELLS * 8)];
      expect(many / few).toBeLessThan(4.5);
    } finally {
      test.mockRestore();
    }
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
