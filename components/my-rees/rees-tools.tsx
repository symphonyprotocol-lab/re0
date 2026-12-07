'use client';

import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/icons';
import { ChipBar, SortPill } from '@/components/ui/kit/discover';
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
      <ChipBar group label={r.filters.label}>
        {MY_REE_FILTERS.map((value) => (
          <button key={value} type="button" className="ui-chip" aria-pressed={query.visibility === value} onClick={() => go({ visibility: value, page: 1 })}>
            {r.filters[value]}
          </button>
        ))}
      </ChipBar>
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
      <SortPill
        className="myr-hide-stuck"
        label={r.sortLabel}
        value={query.sort}
        options={(Object.keys(REE_SORT_PARAMS) as ReeSort[]).map((value) => ({ key: value, label: r.sorts[value] }))}
        onChange={(sort) => go({ sort, page: 1 })}
      />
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
