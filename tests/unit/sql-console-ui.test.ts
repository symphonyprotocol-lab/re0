/** The console's SQL page as drawn: its limits and modes in both languages, a result grid, and a failure. */
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages, type Locale } from '@/i18n';
import { SqlConsole, SqlResult } from '@/components/admin/sql-console';

function render(locale: Locale, children: ReactNode): string {
  return renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children })).replaceAll('&#x27;', "'").replaceAll('&quot;', '"');
}

describe('the console SQL page', () => {
  it('states its limits and starts read-only, in both languages', () => {
    const zh = render('zh', createElement(SqlConsole));
    expect(zh).toContain('SQL 查询');
    expect(zh).toContain('最长 10 秒');
    expect(zh).toContain('最多显示 1,000 行、共约 500 万个字符，每个单元格最多 20,000 个字符');
    expect(zh).toMatch(/role="radio"[^>]*aria-checked="true"[^>]*>.*只读/);
    expect(zh).not.toContain('one-time-code');
    /* The live region is there before any result, so its change is announced. */
    expect(zh).toMatch(/<p class="ui-sr" role="status" aria-live="polite"><\/p>/);
    const en = render('en', createElement(SqlConsole));
    expect(en).toContain('for at most 10 seconds');
    expect(en).toContain('At most 1,000 rows and about 5 million characters');
  });

  it('draws rows with their columns, NULL apart from text, and says when it cut them', () => {
    const html = render(
      'en',
      createElement(SqlResult, {
        outcome: { ok: true, mode: 'read', command: 'SELECT', columns: [{ name: 'id', type: 'integer' }, { name: 'label', type: 'text' }], rows: [['1', 'NULL'], ['2', null]], rowCount: 2, truncated: 'rows', cellsCut: true, durationMs: 12 },
      }),
    );
    expect(html).toContain('<th scope="col"><span>id</span><small>integer</small></th>');
    expect(html).toContain('<td>NULL</td>');
    expect(html).toContain('<span class="cn-sql-null">NULL</span>');
    expect(html).toContain('Read-only · rolled back');
    expect(html).toContain('Only the first 2 rows are shown');
    expect(html).toContain('12 ms');
    expect(html).toContain('Some cells are longer than 20,000 characters');
  });

  it('reports a write’s count and a failure’s SQLSTATE and position', () => {
    const written = render('zh', createElement(SqlResult, { outcome: { ok: true, mode: 'write', command: 'UPDATE', columns: [], rows: [], rowCount: 3, truncated: null, cellsCut: false, durationMs: 4 } }));
    expect(written).toContain('已提交');
    expect(written).toContain('UPDATE · 3 行');
    const failed = render(
      'en',
      createElement(SqlResult, { outcome: { ok: false, mode: 'read', error: { code: '42601', message: 'syntax error at or near "selec"', detail: null, hint: null, position: 4, timeout: false, refused: null }, durationMs: 1 } }),
    );
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('syntax error at or near "selec"');
    expect(failed).toContain('SQLSTATE 42601 · near character 4');
    const slow = render('zh', createElement(SqlResult, { outcome: { ok: false, mode: 'read', error: { code: '57014', message: 'canceling statement due to statement timeout', detail: null, hint: null, position: null, timeout: true, refused: null }, durationMs: 10_000 } }));
    expect(slow).toContain('已超时取消');
    const control = render('en', createElement(SqlResult, { outcome: { ok: false, mode: 'write', error: { code: null, message: 'transaction_control', detail: null, hint: null, position: null, timeout: false, refused: 'transaction_control' }, durationMs: 1 } }));
    expect(control).toContain('transaction statements are refused');
    expect(control).not.toContain('SQLSTATE');
  });

  it('says one row, not one rows, and shows a write query’s full count', () => {
    const one = render('en', createElement(SqlResult, { outcome: { ok: true, mode: 'write', command: 'DELETE', columns: [], rows: [], rowCount: 1, truncated: null, cellsCut: false, durationMs: 1 } }));
    expect(one).toContain('DELETE · 1 row<');
    const query = render('en', createElement(SqlResult, { outcome: { ok: true, mode: 'write', command: 'SELECT', columns: [{ name: 'n', type: 'bigint' }], rows: [['1']], rowCount: 50, truncated: 'rows', cellsCut: false, durationMs: 1 } }));
    expect(query).toContain('SELECT · 1 row<');
    expect(query).toContain('The query had 50 rows; all of them ran and were committed.');
    const empty = render('zh', createElement(SqlResult, { outcome: { ok: true, mode: 'read', command: 'SELECT', columns: [], rows: [[], []], rowCount: 2, truncated: null, cellsCut: false, durationMs: 1 } }));
    expect(empty).toContain('查询没有列。行数：2');
  });
});
