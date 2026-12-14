import { describe, expect, it } from 'vitest';
import { capRows, isSqlMode, isTimeout, normaliseSql, SQL_CONSOLE_LIMITS } from '@/lib/domain/sql-console';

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

  it('treats a statement timeout and a lock timeout as running out of time', () => {
    expect(isTimeout('57014')).toBe(true);
    expect(isTimeout('55P03')).toBe(true);
    expect(isTimeout('25006')).toBe(false);
    expect(isTimeout(null)).toBe(false);
  });

  it('keeps its limits within what the page promises', () => {
    expect(SQL_CONSOLE_LIMITS).toMatchObject({ timeoutMs: 10_000, maxRows: 1_000, maxChars: 5_000_000 });
  });
});
