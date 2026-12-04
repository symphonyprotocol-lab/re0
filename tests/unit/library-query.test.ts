/** The knowledge list's address (components/knowledge/library-query.ts): old links still work, and it reads what it writes. */
import { describe, expect, it } from 'vitest';
import { libraryParams, libraryQuery } from '@/components/knowledge/library-query';

const read = (search: string) => libraryQuery(new URLSearchParams(search));

describe('the knowledge list’s address', () => {
  it('reads what it writes', () => {
    for (const search of ['', 'q=tide&kind=site&folder=unfiled&status=failed&sort=old&size=50&page=3', 'view=trash', 'sort=title&preview=abc']) {
      expect(libraryParams(read(search)).toString()).toBe(search);
    }
  });

  it('keeps the older names of the sorts', () => {
    expect(read('sort=recent').sort).toBe('new');
    expect(read('sort=oldest').sort).toBe('old');
    expect(read('sort=name').sort).toBe('title');
  });

  it('falls back to the defaults', () => {
    expect(read('status=lost&kind=video&sort=random&size=7&page=-4')).toEqual({ q: '', status: 'all', kind: 'all', sort: 'new', size: 20, page: 1, folder: 'all', trash: false, preview: null });
  });

  it('has no status in the trash, which shows every one', () => {
    expect(libraryParams({ ...read('status=failed'), trash: true }).toString()).toBe('view=trash');
  });
});
