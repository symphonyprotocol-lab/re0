'use client';

import { ListFoot } from '@/components/content/post-list';
import { useMore } from '@/components/content/use-more';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { StateCard } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatRelative } from '@/i18n/format';
import { channelHref } from '@/lib/domain/hashtags';
import { postsHref } from '@/lib/domain/posts-view';
import type { ChannelPage } from '@/lib/services/channels';
import './explore.css';

/** The channels with a public post, busiest first, loading more as it scrolls. `q` searches their names; a new search needs a new `key`. */
export function Channels({ q, initial, now }: { q: string | null; initial: ChannelPage; now: number }) {
  const { t, locale } = useI18n();
  const c = t.posts.channels;
  const { page, foot } = useMore(
    initial,
    async (cursor) => {
      const response = await fetch(`/api/channels?${new URLSearchParams({ cursor, ...(q && { q }) })}`, { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(String(response.status));
      return (await response.json()) as ChannelPage;
    },
    (channel) => channel.name,
  );
  if (page.items.length === 0) {
    return (
      <StateCard
        title={q ? fill(c.noResults, { q }) : c.empty}
        body={q ? undefined : c.hint}
        actions={
          <Link href={q ? postsHref('channels') : postsHref('latest')} className="ui-link">
            {q ? c.searchClear : t.posts.tabs.latest}
          </Link>
        }
      />
    );
  }
  return (
    <div className="xpl-list">
      {!q && <p className="ui-small">{c.hint}</p>}
      <ul className="xpl-channels">
        {page.items.map((item) => (
          <li key={item.name}>
            <Link href={channelHref(item.name)} className="ui-card is-link xpl-channel">
              <span className="xpl-channel-mark" aria-hidden="true">
                #
              </span>
              <span>
                <b>{item.name}</b>
                <small>
                  {fill(c.posts, { n: formatNumber(item.posts, locale) })}
                  {item.lastPostAt && ` · ${fill(c.active, { time: formatRelative(item.lastPostAt, now, locale, t.discover.public.qa.justNow) })}`}
                </small>
              </span>
              <Icon name="arrow" className="" />
            </Link>
          </li>
        ))}
      </ul>
      <ListFoot {...foot} labels={{ more: c.more, loading: c.loading, failed: c.loadError, end: foot.grew ? c.end : null }} />
    </div>
  );
}
