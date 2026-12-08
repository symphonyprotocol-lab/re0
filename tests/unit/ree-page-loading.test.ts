/**
 * A new page's loading state is as wide as the page (`ui-page`), or the
 * whole page jumps when it arrives. An old page keeps the shared one.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const workspace = join(__dirname, '../../app/(product)/(workspace)');

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? pages(path) : name === 'page.tsx' ? [path] : [];
  });
}

/** The loading state a page shows: the nearest one above it. */
function loadingOf(page: string): string {
  for (let dir = dirname(page); ; dir = dirname(dir)) if (existsSync(join(dir, 'loading.tsx'))) return join(dir, 'loading.tsx');
}

describe('loading states under 我的 Ree', () => {
  const mine = [...pages(join(workspace, 'rees')), ...pages(join(workspace, 'workspace'))];
  const isNew = (page: string) => /ui-page|ree-create\//.test(readFileSync(page, 'utf8'));
  /* 我的 Ree's own list keeps its head and tabs while it loads (mock-up `mine-mload`), in the same page-wide frame. */
  const isWide = (page: string) => /my-rees\/(page-loading|list-states)/.test(readFileSync(loadingOf(page), 'utf8'));

  it('are as wide as the page', () => {
    const fresh = mine.filter(isNew);
    expect(fresh.length).toBeGreaterThanOrEqual(7);
    expect(fresh.filter((page) => !isWide(page)).map((page) => relative(workspace, page))).toEqual([]);
    for (const file of ['page-loading.tsx', 'list-states.tsx']) expect(readFileSync(join(__dirname, '../../components/my-rees', file), 'utf8')).toContain('`${UI_ROOT} ui-page is-glow`');
  });

  it('are the shared one for the rest', () => {
    expect(mine.filter((page) => !isNew(page) && isWide(page)).map((page) => relative(workspace, page))).toEqual([]);
  });
});
