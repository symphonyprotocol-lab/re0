'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import type { FormEvent } from 'react';
import { useI18n } from '@/i18n/client';
import { FilterBar, FilterSelect, SearchField, textActionClass } from '@/components/ui/kit/records';
import '@/components/admin/cn-rees.css';

/**
 * A Ree's sources filter (the mockup's cl-f on 来源): the search applies on
 * Enter, the status as soon as it changes, then 重置. Either goes back to
 * the first page of sources; the tab and the way back stay in the URL.
 */
export function SourceFilters({ q, status, options, resetHref }: { q: string; status: string; options: [string, string][]; resetHref: string }) {
  const { t } = useI18n();
  const s = t.consoleRees.ree.sources;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const go = (key: 'sourceQ' | 'sourceStatus', value: string) => {
    const next = new URLSearchParams(params.toString());
    if (!value || value === 'all') next.delete(key);
    else next.set(key, value);
    next.delete('sourcePage');
    router.push(`${pathname}?${next.toString()}`);
  };
  return (
    <FilterBar
      as="form"
      role="search"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        go('sourceQ', String(new FormData(event.currentTarget).get('sourceQ') ?? '').trim());
      }}
    >
      <SearchField key={q} name="sourceQ" defaultValue={q} maxLength={400} placeholder={s.search} enterKeyHint="search" />
      <FilterSelect label={s.status} name="sourceStatus" value={status} aria-label={s.status} onChange={(event) => go('sourceStatus', event.target.value)}>
        {options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </FilterSelect>
      <Link className={textActionClass()} href={resetHref}>
        {t.console.list.reset}
      </Link>
    </FilterBar>
  );
}
