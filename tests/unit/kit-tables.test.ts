/**
 * The kit's two table components draw the same table: records.tsx's
 * `DataTable` (the console's lists) renders through data-table.tsx's, so
 * both get one header row, one column variable and one phone layout.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DataTable as Grid } from '@/components/ui/kit/data-table';
import { DataTable as Records } from '@/components/ui/kit/records';

describe('the kit tables', () => {
  it('draw records through the kit table: a name across a phone row, labelled cells, actions, a last line', () => {
    const html = renderToStaticMarkup(
      createElement(Records, {
        label: 'Users',
        columns: [{ label: 'User', width: 2 }, { label: 'Role' }, { label: 'Actions', actions: true }],
        rows: [['Ada', 'Admin', 'Edit']],
        more: '1 more',
      }),
    );
    expect(html).toContain('style="--ui-table-cols:minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)"');
    expect(html).toContain('<div class="ui-table-row is-head" role="row"><span role="columnheader">User</span><span role="columnheader">Role</span><span role="columnheader"><span class="ui-sr">Actions</span></span></div>');
    expect(html).toContain('<span role="cell" class="is-wide ui-table-title">Ada</span>');
    expect(html).toContain('<span role="cell" data-l="Role">Admin</span>');
    expect(html).toContain('<span role="cell" class="is-wide ui-table-acts">Edit</span>');
    expect(html).toContain('<div class="ui-table-foot" role="row"><span role="cell">1 more</span></div>');
    expect(html).not.toContain('--gc');
  });

  it('give way to `empty` with no rows', () => {
    expect(renderToStaticMarkup(createElement(Records, { columns: [{ label: 'User' }], rows: [], empty: 'None yet' }))).toBe('None yet');
  });

  it('stay a table until a phone when asked to', () => {
    const html = renderToStaticMarkup(createElement(Grid, { label: 'Ledger', columns: '1fr 1fr', head: ['A', 'B'], rows: [{ key: 'a', cells: ['x', { content: 'y', label: 'B' }] }], stack: 'phone', className: 'acct-ledger-table' }));
    expect(html).toContain('class="ui-table is-stack-phone acct-ledger-table"');
    expect(renderToStaticMarkup(createElement(Grid, { label: 'Ledger', columns: '1fr', head: ['A'], rows: [] }))).toContain('class="ui-table"');
  });
});
