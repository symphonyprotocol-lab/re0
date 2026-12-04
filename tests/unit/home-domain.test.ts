/** What the bubble wall makes of an answer, and how a Ree without a picture is drawn. No database: what may be read at all is tests/integration/home.test.ts. */
import { describe, expect, it } from 'vitest';
import { pickWall, WALL_COLUMNS, WALL_ITEMS, WALL_PER_REE, WALL_QUESTION_MAX, WALL_ROWS, wallColumns, wallItem, writtenIn, type WallRow } from '@/lib/domain/home';
import { avatarColor, reeInitials, REE_MARK_COLORS } from '@/lib/domain/ree-mark';

const row = (over: Partial<WallRow> = {}): WallRow => ({
  postId: 'p', question: 'What are the neap tides?', reeId: 'r', reeSlug: 'tides', reeName: 'Tides', reeAvatar: null, reeColor: 'sage',
  text: 'They are the **smallest** tides of the month [2]. They follow a half moon [1].', long: false,
  sources: [{ index: 1, title: 'Moon' }, { index: 2, title: 'Harbour notes' }], ...over,
});

describe('the language of a text', () => {
  it('is read from its words', () => {
    expect(writtenIn('zh', '怎么给 Next.js 配 Nunito？')).toBe(true);
    expect(writtenIn('en', 'How is the tide measured?')).toBe(true);
    expect(writtenIn('en', '潮汐 is the tide')).toBe(false);
    expect(writtenIn('zh', 'How is the tide measured?')).toBe(false);
  });

  it('is neither for other languages, whatever alphabet they share', () => {
    for (const text of ['潮の満ち引きはどう測りますか', '조수는 어떻게 측정하나요?', 'Как измеряют прилив?', 'Comment mesure-t-on la marée dans un port ?', '¿Cómo se mide la marea en el puerto?']) {
      expect(writtenIn('zh', text), text).toBe(false);
      expect(writtenIn('en', text), text).toBe(false);
    }
  });
});

describe('a bubble', () => {
  it('is the answer’s opening as plain text, with the source that opening cites first', () => {
    expect(wallItem(row(), 'en')).toEqual({
      postId: 'p', question: 'What are the neap tides?', ree: { id: 'r', slug: 'tides', name: 'Tides', avatar: null, color: 'sage' },
      answer: 'They are the smallest tides of the month. They follow a half moon.', source: { index: 2, title: 'Harbour notes' },
    });
  });

  it('is nothing without a source it cites, when it is too long, or in another language', () => {
    expect(wallItem(row({ text: 'They are the smallest tides of the month.' }), 'en')).toBeNull();
    expect(wallItem(row({ sources: [{ index: 1, title: 'Moon' }] }), 'en')).toBeNull();
    expect(wallItem(row({ sources: [{ index: 2, title: ' ' }] }), 'en')).toBeNull();
    expect(wallItem(row({ question: `What is the ${'x'.repeat(WALL_QUESTION_MAX)}?` }), 'en')).toBeNull();
    expect(wallItem(row(), 'zh')).toBeNull();
    expect(wallItem(row({ question: '小潮是什么？' }), 'en')).toBeNull();
    expect(wallItem(row({ question: '小潮是什么？' }), 'zh')).toBeNull();
  });
});

describe('the wall', () => {
  it('takes each question once, a few from one Ree, and every Ree’s first before any Ree’s second', () => {
    const rows = ['a', 'b'].flatMap((ree) => Array.from({ length: 4 }, (_, n) => row({ reeId: ree, postId: `${ree}${n}`, question: `What is the tide ${ree} ${n}?` })));
    expect(pickWall([...rows, row({ reeId: 'c', postId: 'again', question: 'What is the tide A 0?' })], 'en').map((item) => item.postId)).toEqual(['a0', 'b0', 'a1', 'b1']);
    const many = Array.from({ length: 60 }, (_, n) => row({ reeId: `r${n}`, postId: `${n}`, question: `What is the tide ${n}?` }));
    expect(pickWall(many, 'en')).toHaveLength(WALL_ITEMS);
    expect(WALL_PER_REE).toBe(2);
  });

  it('fills every column and moves with any question at all; plain shapes only with none', () => {
    const empty = wallColumns([]);
    expect(empty.moves).toBe(false);
    expect(empty.columns).toHaveLength(WALL_COLUMNS);
    expect(empty.columns.flat().every((entry) => entry === null)).toBe(true);

    for (let count = 1; count <= 30; count++) {
      const items = Array.from({ length: count }, (_, n) => n);
      const { moves, columns } = wallColumns(items);
      expect(moves).toBe(true);
      expect(columns).toHaveLength(WALL_COLUMNS);
      for (const column of columns) {
        expect(column).toHaveLength(WALL_ROWS);
        expect(column).not.toContain(null);
        if (count === 1) continue;
        /* Never the same one twice in a row, nor where the moving column starts over. */
        for (let row = 0; row < WALL_ROWS; row++) expect(column[row]).not.toBe(column[(row + 1) % WALL_ROWS]);
        /* Enough of them: none twice in a column. */
        if (count >= WALL_ROWS) expect(new Set(column).size).toBe(WALL_ROWS);
      }
      /* A short list: every one in every column. */
      if (count <= WALL_ROWS) for (const column of columns) expect(new Set(column).size).toBe(count);
      /* Side by side, the same one in the same row as little as can be; with two or more in a short list, never. */
      const beside = columns.slice(1).reduce((sum, column, index) => sum + column.filter((entry, row) => entry === columns[index]![row]).length, 0);
      if (count >= 2) expect(beside).toBe(0);
      /* Not one list: as many different columns as there can be, and with enough of them, in different orders. */
      expect(new Set(columns.map((column) => column.join())).size).toBeGreaterThanOrEqual(Math.min(WALL_COLUMNS, count));
      if (count >= WALL_ROWS) expect(new Set(columns.map((column) => (Number(column[1]) - Number(column[0]) + count) % count)).size).toBeGreaterThan(1);
    }
  });
});

describe('a Ree without a picture', () => {
  it('has two letters of its name', () => {
    expect(['新加坡 雇佣法', 'Kubernetes Runbook', 'What Is Art?', 'BNT', 'q&a', '(x)', ' '].map(reeInitials)).toEqual(['新加', 'KR', 'WA', 'BN', 'QA', 'X', 'R']);
  });

  it('always has the same one of six colours', () => {
    const ids = Array.from({ length: 200 }, (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
    const colours = () => ids.map((id) => avatarColor({ id, color: 'default' }));
    expect(colours()).toEqual(colours());
    expect(new Set(colours()).size).toBe(REE_MARK_COLORS.length);
  });

  it('has its owner’s colour when they picked one', () => {
    for (const id of ['a', 'b']) expect(['lilac', 'sand', 'sage', 'rose', 'slate'].map((color) => avatarColor({ id, color }))).toEqual(['c5', 'c4', 'c1', 'c3', 'c2']);
    expect(avatarColor({ id: 'a', color: 'unknown' })).toBe(avatarColor({ id: 'a' }));
  });
});
