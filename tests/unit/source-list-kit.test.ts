/**
 * The kit's source rows (components/ui/kit/source-list.tsx) in their three
 * forms: boxes (the publish dialog), a definition list and a table (来源策略).
 * One look, so the same classes; the markup and roles follow what they hold.
 */
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PolicyPill, SourceGroup, SourceList, SourceMore, SourceRow } from '@/components/ui/kit/source-list';

/* Children as arguments, as JSX would pass them; the props' own types are the components' business. */
const h = createElement as unknown as (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ReactElement;
const html = (tree: ReactElement) => renderToStaticMarkup(tree);

describe('source rows', () => {
  it('are boxes by default: a group head, a row with its pill and line, and a more button', () => {
    const markup = html(
      h(SourceList, { upload: true }, h(SourceGroup, { icon: 'upload', tone: 'upl', title: 'Yours', note: 'Uploads' }, h('i', null, 'extra')), h(SourceRow, { title: 'a.pdf', pol: h(PolicyPill, { tone: 'upl' }, 'File'), sub: '2 KB', meta: 'file' }), h(SourceMore, null, '2 more')),
    );
    expect(markup).toMatch(/^<div class="ui-srcs is-upl"><div class="ui-sg is-upl"><svg[\s\S]*?<\/svg><b>Yours<\/b><span>Uploads<\/span><i>extra<\/i><\/div>/);
    expect(markup).toContain('<div class="ui-srow"><span class="ui-srow-t">a.pdf</span><span class="ui-srow-a"><span class="ui-pol is-upl">File</span></span><span class="ui-srow-u is-file">2 KB</span></div>');
    expect(markup).toContain('<button type="button" class="ui-srow is-more">2 more</button>');
  });

  it('leave out a missing pill and line, and set a domain in mono when asked', () => {
    expect(html(h(SourceRow, { title: 'x' }))).toBe('<div class="ui-srow"><span class="ui-srow-t">x</span></div>');
    expect(html(h(SourceRow, { title: 'a.example', mono: true }))).toContain('<span class="ui-srow-t is-mono">a.example</span>');
  });

  it('make a definition list: each group a term and its meaning', () => {
    const markup = html(h(SourceList, { as: 'dl' }, h(SourceGroup, { as: 'dl', icon: 'ban', tone: 'deny', title: 'Not allowed', note: 'Blocked.' })));
    expect(markup).toMatch(/^<dl class="ui-srcs"><div class="ui-sg is-deny"><dt><svg[\s\S]*?<\/svg><b>Not allowed<\/b><\/dt><dd>Blocked.<\/dd><\/div><\/dl>$/);
  });

  it('make a table: a header row that is read but not shown, and rows of three cells', () => {
    const markup = html(
      h(SourceList, { as: 'table', columns: ['Domain', 'Rule', 'Reason'] }, h(SourceRow, { as: 'tr', mono: true, title: 'a.example', pol: h(PolicyPill, { tone: 'deny' }, 'Not allowed'), sub: 'Why.', meta: 'note' }), h(SourceRow, { as: 'tr', title: 'b.example', pol: 'ok', meta: 'note' })),
    );
    expect(markup).toContain('<table class="ui-srcs" role="table"><thead class="ui-sr" role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Domain</th><th scope="col" role="columnheader">Rule</th><th scope="col" role="columnheader">Reason</th></tr></thead><tbody role="rowgroup">');
    expect(markup).toContain('<tr class="ui-srow" role="row"><td class="ui-srow-t is-mono" role="cell">a.example</td><td class="ui-srow-a" role="cell"><span class="ui-pol is-deny">Not allowed</span></td><td class="ui-srow-u is-note" role="cell">Why.</td></tr>');
    /* The third cell is there with nothing in it, so every row has three. */
    expect(markup).toContain('<td class="ui-srow-u is-note" role="cell"></td></tr>');
    expect(markup.match(/<td\b/g)).toHaveLength(6);
  });
});
