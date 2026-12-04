'use client';

import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Button } from '@/components/ui/kit/parts';
import './filter-bar.css';

/**
 * A list's filter card (v47 `.up-f`): the fields in a row that wraps at
 * 200px, then a foot with `foot` (check boxes) at its start and 重置 and
 * 应用筛选 at its end. It is a plain GET form, so a filtered list keeps its
 * address and the page goes back to 1. `keep` carries what the form does
 * not show (the period, the view, rows per page). Without `apply` the list
 * follows each change: a select applies on change, the search on Enter.
 */
export function FilterBar({
  action,
  keep,
  reset,
  apply,
  foot,
  label,
  children,
}: {
  action: string;
  keep?: Record<string, string | number | null | undefined>;
  reset: { href: string; label: string };
  apply?: string;
  foot?: ReactNode;
  label?: string;
  children: ReactNode;
}) {
  return (
    <form
      className="ui-card ui-filter"
      action={action}
      method="get"
      role="search"
      aria-label={label}
      onChange={apply ? undefined : (event) => {
        if (event.target instanceof HTMLSelectElement) event.currentTarget.requestSubmit();
      }}
    >
      {Object.entries(keep ?? {}).map(([name, value]) => (value === null || value === undefined || value === '' ? null : <input key={name} type="hidden" name={name} value={String(value)} />))}
      {children}
      <div className="ui-filter-foot">
        {foot}
        <span className="ui-filter-gap" />
        <Link href={reset.href} className="ui-page-step">
          {reset.label}
        </Link>
        {apply && (
          <Button type="submit" look="primary" small>
            {apply}
          </Button>
        )}
      </div>
    </form>
  );
}
