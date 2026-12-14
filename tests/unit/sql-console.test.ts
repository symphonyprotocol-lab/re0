import { describe, expect, it } from 'vitest';
import { capRows, cutCell, isSqlMode, isTimeout, normaliseSql, positionInTyped, SQL_CONSOLE_LIMITS } from '@/lib/domain/sql-console';

describe('the console SQL page’s parts', () => {
  it('runs the statement without what follows it', () => {
    expect(normaliseSql('  select 1 ;  ; \n')).toBe('select 1');
    expect(normaliseSql('select 1 -- note')).toBe('select 1 -- note');
    expect(normaliseSql(' ;; \n ')).toBe('');
    expect(normaliseSql('select 1; select 2')).toBe('select 1; select 2');
  });

  it('knows its two modes and nothing else', () => {
    expect(isSqlMode('read')).toBe(true);
    expect(isSqlMode('write')).toBe(true);
    expect(isSqlMode('READ')).toBe(false);
    expect(isSqlMode(undefined)).toBe(false);
  });

  it('cuts rows at the row limit, then at the size limit, never inside a row', () => {
    const rows = Array.from({ length: 6 }, (_, index) => [String(index), null]);
    expect(capRows(rows, { maxRows: 6, maxChars: 100 })).toEqual({ rows, truncated: null });
    expect(capRows(rows, { maxRows: 5, maxChars: 100 })).toEqual({ rows: rows.slice(0, 5), truncated: 'rows' });
    const wide = [['abcd'], ['efgh'], ['ijkl']];
    expect(capRows(wide, { maxRows: 10, maxChars: 8 })).toEqual({ rows: wide.slice(0, 2), truncated: 'size' });
    expect(capRows([['x'.repeat(9)]], { maxRows: 10, maxChars: 8 })).toEqual({ rows: [], truncated: 'size' });
  });

  it('treats a statement timeout and a lock timeout as running out of time, not a cancel or NOWAIT', () => {
    expect(isTimeout('57014', 'canceling statement due to statement timeout')).toBe(true);
    expect(isTimeout('55P03', 'canceling statement due to lock timeout')).toBe(true);
    expect(isTimeout('57014', 'canceling statement due to user request')).toBe(false);
    expect(isTimeout('55P03', 'could not obtain lock on row in relation "t"')).toBe(false);
    expect(isTimeout('25006', 'cannot execute UPDATE in a read-only transaction')).toBe(false);
    expect(isTimeout(null, '')).toBe(false);
  });

  it('cuts a cell at a number of characters, never inside one', () => {
    expect(cutCell(null, 3)).toEqual({ cell: null, cut: false });
    expect(cutCell('abc', 3)).toEqual({ cell: 'abc', cut: false });
    expect(cutCell('abcd', 3)).toEqual({ cell: 'abc', cut: true });
    expect(cutCell('😀😀😀', 3)).toEqual({ cell: '😀😀😀', cut: false });
    expect(cutCell('😀😀😀😀', 3)).toEqual({ cell: '😀😀😀', cut: true });
  });

  it('gives an error position in the text as typed, or none outside the statement', () => {
    expect(positionInTyped(null, 0, 'selec 1', 0)).toBeNull();
    expect(positionInTyped(1, 0, 'selec 1', 3)).toBe(4);
    expect(positionInTyped(48, 40, 'select nosuch from t', 0)).toBe(8);
    expect(positionInTyped(10, 40, 'select 1', 0)).toBeNull();
    expect(positionInTyped(60, 40, 'select 1', 0)).toBeNull();
    /* Postgres counts characters, not UTF-16 units. */
    expect(positionInTyped(5, 0, "'😀' x", 0)).toBe(5);
  });

  it('keeps its limits within what the page promises', () => {
    expect(SQL_CONSOLE_LIMITS).toMatchObject({ timeoutMs: 10_000, maxRows: 1_000, maxChars: 5_000_000, maxCellChars: 20_000 });
  });
});
