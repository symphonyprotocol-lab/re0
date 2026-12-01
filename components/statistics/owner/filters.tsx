'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import type { FormEvent } from 'react';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Button, buttonClass, Input, Select } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { LIST_PAGE_SIZES } from '@/lib/constants';

export interface OwnerSelect {
  name: string;
  label: string;
  value: string;
  options: [value: string, label: string][];
}

/** A detail list's search, choices and page size, written into the current address together. The period stays as it is, and the list starts at page 1. */
export function OwnerFilters({ search, selects, size, resetKeys = [] }: {
  search: { value: string; placeholder: string; label: string };
  selects: OwnerSelect[];
  size: number;
  /** What 重置 clears besides the search and the page. */
  resetKeys?: string[];
}) {
  const { t } = useI18n();
  const d = t.statistics.detail;
  const router = useNavigationRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const at = (query: URLSearchParams) => (query.toString() ? `${pathname}?${query}` : pathname);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const query = new URLSearchParams(params.toString());
    query.delete('page');
    const q = String(form.get('q') ?? '').trim();
    if (q) query.set('q', q);
    else query.delete('q');
    for (const select of selects) query.set(select.name, String(form.get(select.name) ?? select.value));
    query.set('size', String(form.get('size') ?? size));
    router.push(at(query), { scroll: false });
  }

  const reset = new URLSearchParams(params.toString());
  for (const key of ['q', 'page', ...resetKeys]) reset.delete(key);

  return (
    <form key={`${search.value}|${selects.map((select) => select.value).join('|')}|${size}`} role="search" onSubmit={submit} className="ostat-filters">
      <div className="ostat-search">
        <Icon name="search" className="" />
        <Input round type="search" name="q" aria-label={search.label} placeholder={search.placeholder} defaultValue={search.value} maxLength={200} />
      </div>
      {selects.map((select) => (
        <Select key={select.name} className="ostat-select" name={select.name} label={select.label} defaultValue={select.value}>
          {select.options.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      ))}
      <Select name="size" label={d.size} defaultValue={String(size)}>
        {LIST_PAGE_SIZES.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </Select>
      <Button type="submit" small look="dark">
        {d.apply}
      </Button>
      <Link href={at(reset)} scroll={false} className={buttonClass('secondary', { small: true })}>
        {d.reset}
      </Link>
    </form>
  );
}
