'use client';

import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/icons';
import { Select } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { MY_REE_FILTERS, REE_SORT_PARAMS, type MyReesQuery } from '@/lib/domain/my-rees';
import type { ReeSort } from '@/lib/services/rees';

/**
 * 我的 Ree's filter bar (mock-up `mrTools`): visibility chips, search, sort and the two views.
 * The list draws it, and so do its loading and error states, which keep it as the mock-up does.
 */
export function ReesTools({ query, go }: { query: MyReesQuery; go: (changes: Partial<MyReesQuery>) => void }) {
  const { t } = useI18n();
  const r = t.rees;
  const my = t.myRees;
  const [q, setQ] = useState(query.q);
  useEffect(() => setQ(query.q), [query.q]);
  return (
    <div className="myr-tools">
      {/* TODO: Explore's ChipBar and SortPill when they land. */}
      <div className="myr-chips" role="group" aria-label={r.filters.label}>
        {MY_REE_FILTERS.map((value) => (
          <button key={value} type="button" className="ui-chip" aria-pressed={query.visibility === value} onClick={() => go({ visibility: value, page: 1 })}>
            {r.filters[value]}
          </button>
        ))}
      </div>
      <form
        className="myr-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          go({ q: q.trim(), page: 1 });
        }}
      >
        <Icon name="search" className="" />
        <input type="search" name="q" value={q} maxLength={200} aria-label={my.searchLabel} placeholder={my.search} enterKeyHint="search" onChange={(event) => setQ(event.target.value)} />
      </form>
      <Select className="myr-hide-stuck" aria-label={r.sortAria} label={r.sortLabel} value={query.sort} onChange={(event) => go({ sort: event.target.value as ReeSort, page: 1 })}>
        {(Object.keys(REE_SORT_PARAMS) as ReeSort[]).map((value) => (
          <option key={value} value={value}>
            {r.sorts[value]}
          </option>
        ))}
      </Select>
      <div className="myr-views myr-hide-stuck" role="group" aria-label={r.views.label}>
        {(['cards', 'list'] as const).map((view) => {
          const label = view === 'cards' ? r.views.cardsLabel : r.views.listLabel;
          return (
            <button key={view} type="button" aria-pressed={query.view === view} aria-label={label} title={label} onClick={() => go({ view })}>
              <Icon name={view === 'cards' ? 'grid' : 'list'} className="" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
