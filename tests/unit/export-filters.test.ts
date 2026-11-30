/** Console exports: what their audit records keep, and that every export goes through the one place that decides it. */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXPORT_FILTERS, exportFilters, type ExportName } from '@/lib/domain/export-filters';
import { CONSOLE_EXPORTS } from '../fixtures/console-exports';

const NAMES = Object.keys(EXPORT_FILTERS) as ExportName[];

describe('what an export records of its view', () => {
  it.each(NAMES)('%s: only listed choices and real dates, whatever the view holds', (name) => {
    const keys = ['q', 'model', 'email', 'id', 'size', 'page', 'metric', 'tab', 'other', ...Object.keys(EXPORT_FILTERS[name])];
    for (const value of ['Jane Doe', 'jane@example.test', '7f3f8a52-6d0e-4a53-9a61-0e4d6c1b2a33', 'SPRING-ABCD-EFGH-JKLM', '2026-02-30', '2026-01-01T00:00:00Z', '__proto__', '']) {
      const view = { q: value, ...Object.fromEntries(keys.map((key) => [key, value])) };
      expect(exportFilters(name, view)).toEqual({ searched: value !== '' });
    }
    for (const value of [['all'], { status: 'all' }, 1, true, null]) {
      const view = { q: '', ...Object.fromEntries(Object.keys(EXPORT_FILTERS[name]).map((key) => [key, value])) } as { q: string };
      expect(exportFilters(name, view)).toEqual({ searched: false });
    }
  });

  it('says a search was used when the model filter was, without keeping it', () => {
    expect(exportFilters('model-calls', { q: '', model: 'made-up/model' })).toEqual({ searched: true });
    expect(exportFilters('model-calls', { q: '', model: '' })).toEqual({ searched: false });
  });

  it('has only fixed choices and dates to keep: never a free-text filter', () => {
    for (const name of NAMES) {
      for (const [key, choices] of Object.entries(EXPORT_FILTERS[name]) as [string, readonly string[] | 'date'][]) {
        expect(['q', 'model', 'size', 'page'], `${name}.${key}`).not.toContain(key);
        if (choices === 'date') expect(['date', 'start', 'end']).toContain(key);
        else for (const choice of choices) expect(choice, `${name}.${key}`).toMatch(/^[a-z0-9_.-]+$/);
      }
    }
  });
});

describe('the shared export code', () => {
  it('does not compile without the view, or for an export with no entry', async () => {
    const never = false as boolean;
    if (never) {
      const { listOrCsv, csvResponse } = await import('@/lib/http/admin-lists');
      const { recordExport } = await import('@/lib/services/admin');
      const load = async () => ({ items: [], total: 0, page: 1, size: 20 });
      const request = new Request('https://console.test');
      // @ts-expect-error the view is required
      await listOrCsv(request, { id: 'id' }, load, { name: 'users', headers: [], row: () => [] });
      // @ts-expect-error the export needs an entry in EXPORT_FILTERS
      await listOrCsv(request, { id: 'id' }, load, { name: 'new-export', headers: [], row: () => [] }, { q: '' });
      // @ts-expect-error the request's parameters are not a view
      await listOrCsv(request, { id: 'id' }, load, { name: 'users', headers: [], row: () => [] }, new URL(request.url).searchParams);
      // @ts-expect-error the view is required
      await recordExport('id', 'users', 1);
      // @ts-expect-error the export needs an entry in EXPORT_FILTERS
      csvResponse('new-export', [], []);
    }
    expect(never).toBe(false);
  });
});

/* ------------------------------------------------------------ every export */

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|tsx|mts|mjs)$/.test(entry.name) ? [path] : [];
  });
}

const FILES = ['app', 'components', 'lib'].flatMap(sources).map((file) => ({ file, text: readFileSync(file, 'utf8') }));

/** The files whose code (not comments) matches. */
function matching(pattern: RegExp, files = FILES): string[] {
  return files.filter(({ text }) => pattern.test(text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1'))).map(({ file }) => file);
}

const LISTS = 'lib/http/admin-lists.ts';
const CODES = 'app/api/admin/redeem-batches/[id]/codes/route.ts';

/** How a file can send an export itself, and the files that may. */
const WAYS: [string, RegExp, string[]][] = [
  ['writes CSV', /\btoCsv\b|\bcsvCell\b/, ['lib/domain/csv.ts', LISTS]],
  /* The codes just made, saved by the browser that is showing them. */
  ['sends CSV', /(?:text|application)\/csv|\.csv[`'"]/, ['components/admin/redeem-codes.tsx', LISTS]],
  /* The codes' own export is recorded by `exportCodes`. */
  ['answers with CSV', /\bcsvResponse\b|\bwantsCsv\b/, [CODES, LISTS]],
  ['sends a download', /content-disposition/i, ['app/api/rees/[id]/knowledge/[kid]/file/route.ts', 'app/api/rees/[id]/knowledge/[kid]/text/route.ts', 'app/media/[...path]/route.ts', LISTS]],
  ['records an export', /\brecordExport\b/, [LISTS, 'lib/services/admin.ts']],
  ['writes an export record', /action:\s*['"](?:admin\.export|redeem\.batch\.export)['"]/, ['lib/services/admin-redeem.ts', 'lib/services/admin.ts']],
];

describe('every console export', () => {
  it.each(WAYS)('only known files: %s', (_, pattern, allowed) => {
    expect(matching(pattern).sort()).toEqual([...allowed].sort());
  });

  it('flags a new export that skips the shared code', () => {
    const found = (text: string) => WAYS.filter(([, pattern]) => matching(pattern, [{ file: 'new.ts', text }]).length).map(([way]) => way);
    expect(found(`return new Response(toCsv(headers, rows));`)).toEqual(['writes CSV']);
    expect(found(`return new Response(text, { headers: { 'content-type': 'text/csv' } });`)).toEqual(['sends CSV']);
    expect(found(`if (wantsCsv(request)) return csvResponse('users', [], []);`)).toEqual(['answers with CSV']);
    expect(found(`headers.set('Content-Disposition', 'attachment');`)).toEqual(['sends a download']);
    expect(found(`await recordExport(id, 'users', 1, view);`)).toEqual(['records an export']);
    expect(found(`await audit(tx, { administratorId, action: 'admin.export', after: { q } });`)).toEqual(['writes an export record']);
    expect(found(`/* \`toCsv\` and text/csv, only in a comment */ // recordExport`)).toEqual([]);
  });

  it('is in the list the route tests run', () => {
    const routes = matching(/\blistOrCsv\(|\bcsvResponse\(/)
      .filter((file) => file !== LISTS)
      .map((file) => relative('app/api/admin', file).replace(/\/route\.ts$/, ''));
    expect([...new Set(CONSOLE_EXPORTS.map((item) => item.route))].sort()).toEqual(routes.sort());
    expect([...new Set(CONSOLE_EXPORTS.map((item) => item.name))].sort()).toEqual([...NAMES].sort());
    /* A route with two lists has an entry for each. */
    for (const route of routes) {
      const text = readFileSync(join('app/api/admin', route, 'route.ts'), 'utf8');
      expect(CONSOLE_EXPORTS.filter((item) => item.route === route), route).toHaveLength((text.match(/\blistOrCsv\(|\bcsvResponse\(/g) ?? []).length);
    }
  });

  it('has no request to take parameters from where it is recorded', () => {
    const lists = FILES.find(({ file }) => file === LISTS)!.text;
    /* Only whether the request asks for CSV. */
    expect(lists.match(/searchParams/g)).toHaveLength(1);
    expect(lists).toContain("searchParams.get('format') === 'csv'");
    expect(FILES.find(({ file }) => file === 'lib/domain/export-filters.ts')!.text).not.toMatch(/searchParams|Request\b|\bparam\(/);
  });
});
