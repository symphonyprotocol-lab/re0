'use client';

import { useId, useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n/client';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Button, Checkbox, Field, Input } from '@/components/ui/kit/parts';
import { MINE_FILTER_DAYS } from '@/components/posts/my-posts-tabs';

/**
 * 我的帖子's tab row (v47 我的帖子): the four tabs, and on 私密 a 筛选
 * button at its end ("筛选 · 2" while it narrows the list) that opens a card
 * of choices under the row. The choices are a plain GET form, so a filtered
 * list keeps its address and pages; the card starts open while a filter is on.
 */
export function MyPostsBar({ tabs, filter }: {
  tabs: ReactNode;
  filter?: { query: Record<string, string>; rees: { id: string; name: string }[] };
}) {
  const { t } = useI18n();
  const id = useId();
  const count = filter ? Object.keys(filter.query).length : 0;
  const [open, setOpen] = useState(count > 0);
  return (
    <>
      <div className="acct-tabs-row">
        {tabs}
        {filter && (
          <Button small icon="search" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((value) => !value)}>
            {t.posts.mine.filter}
            {count > 0 && ` · ${count}`}
            <Icon name="chevronDown" className="" />
          </Button>
        )}
      </div>
      {filter && open && <MyPostsFilterCard id={id} query={filter.query} rees={filter.rees} />}
    </>
  );
}

function MyPostsFilterCard({ id, query, rees }: { id: string; query: Record<string, string>; rees: { id: string; name: string }[] }) {
  const { t } = useI18n();
  const m = t.posts.mine;
  const field = useId();
  return (
    <form id={id} className="ui-card acct-filter" action="/me/posts" method="get">
      <input type="hidden" name="tab" value="private" />
      <Field id={`${field}-q`} label={m.filterSearch}>
        <Input id={`${field}-q`} type="search" name="q" placeholder={m.filterQ} defaultValue={query.q ?? ''} maxLength={200} />
      </Field>
      <Field id={`${field}-ree`} label={m.filterRee}>
        <select id={`${field}-ree`} className="ui-input" name="ree" defaultValue={query.ree ?? ''}>
          <option value="">{m.filterAnyRee}</option>
          {rees.map((ree) => (
            <option key={ree.id} value={ree.id}>
              {ree.name}
            </option>
          ))}
        </select>
      </Field>
      <Field id={`${field}-days`} label={m.filterSince}>
        <select id={`${field}-days`} className="ui-input" name="days" defaultValue={query.days ?? ''}>
          <option value="">{m.filterDays.all}</option>
          {MINE_FILTER_DAYS.map((days) => (
            <option key={days} value={String(days)}>
              {m.filterDays[`d${days}`]}
            </option>
          ))}
        </select>
      </Field>
      <div className="acct-filter-foot">
        <Checkbox name="pinned" value="1" defaultChecked={query.pinned === '1'}>
          {m.filterPinned}
        </Checkbox>
        <Checkbox name="archived" value="1" defaultChecked={query.archived === '1'}>
          {m.filterArchived}
        </Checkbox>
        <span className="acct-filter-gap" />
        <Link href="/me/posts?tab=private" className="ui-page-step">
          {m.filterClear}
        </Link>
        <Button type="submit" look="primary" small>
          {m.filterApply}
        </Button>
      </div>
    </form>
  );
}
