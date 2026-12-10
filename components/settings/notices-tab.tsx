'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { formatDateTime, formatRelative } from '@/i18n/format';
import { NOTICE_PAGE_SIZES } from '@/lib/constants';
import { groupOfNotice, NOTICE_GROUPS, noticesHref, type NoticeGroup } from '@/lib/domain/notice-groups';
import { Icon } from '@/components/ui/icons';
import { describeNotice as describe, type NoticeItem } from '@/components/settings/notice-lines';
import { ListPager } from '@/components/ui/kit/list-pager';
import { Button, StateCard } from '@/components/ui/kit/parts';

export type { NoticeItem };

/** The icon's tint by group (v47 `.g-money .ni`, `.g-bounty .ni`); the rest stay grey. */
const TINT: Partial<Record<NoticeGroup, string>> = { money: ' is-done', bounty: ' is-warn' };

/**
 * `/notifications` (8.2 "通知"; a settings tab until v5): newest first, 20 a page. Opening the
 * page marks everything read, whichever group is shown, and refreshes it so the bell's count
 * clears; the dots of this visit stay on the rows that were new.
 * `identityClosed`: the reader would have to submit identity details but
 * submissions are closed, so those notices do not ask them to.
 */
export function NoticesTab({ items, total, page, size, unread, group = 'all', identityClosed = false, now }: { items: NoticeItem[]; total: number; page: number; size: number; unread: number; group?: NoticeGroup; identityClosed?: boolean; now: number }) {
  const { t, locale } = useI18n();
  const nt = t.notices;
  const words = t.account.notices;
  const router = useRouter();
  const [fresh, setFresh] = useState(() => new Set(items.filter((item) => !item.readAt).map((item) => item.id)));
  const [busy, setBusy] = useState(false);
  const marked = useRef(false);

  const markAll = async () => {
    setBusy(true);
    const result = await api('/api/account/notices', { method: 'POST', json: { all: true } }).catch(() => null);
    setBusy(false);
    if (result?.ok) router.refresh();
  };

  useEffect(() => {
    /* Once per visit: the refresh that follows brings `unread` down to 0. */
    if (marked.current || unread === 0) return;
    marked.current = true;
    api('/api/account/notices', { method: 'POST', json: { all: true } })
      .then((result) => result.ok && router.refresh())
      .catch(() => undefined);
  }, [unread, router]);

  useEffect(() => {
    /* A new page of the list: its unread rows are this visit's new ones. */
    setFresh((current) => {
      const next = new Set(current);
      for (const item of items) if (!item.readAt) next.add(item.id);
      return next;
    });
  }, [items]);

  return (
    <>
      <div className="acct-notice-bar">
        <nav className="acct-chips" aria-label={words.filter}>
          {NOTICE_GROUPS.map((key) => (
            <Link key={key} href={noticesHref(key, 1, size)} className="ui-chip" aria-current={key === group ? 'page' : undefined} scroll={false}>
              {words.groups[key]}
            </Link>
          ))}
        </nav>
        <Button
          small
          icon="check"
          busy={busy}
          disabled={unread === 0 && fresh.size === 0}
          onClick={() => {
            setFresh(new Set());
            void markAll();
          }}
        >
          {nt.markAll}
        </Button>
      </div>
      {items.length === 0 ? (
        group === 'all' ? (
          <StateCard icon="bell" title={nt.empty} body={nt.emptyBody} />
        ) : (
          <StateCard icon="bell" title={words.emptyGroup} body={words.emptyGroupBody} />
        )
      ) : (
        <ul className="acct-notices">
          {items.map((item) => {
            const notice = describe(t, locale, item, identityClosed, now);
            const isNew = fresh.has(item.id);
            return (
              <li key={item.id} className={isNew ? 'is-new' : undefined}>
                <span className={`acct-row-icon${TINT[groupOfNotice(item) ?? 'all'] ?? ''}`}>
                  <Icon name={notice.icon} className="" />
                </span>
                <div className="acct-row-text">
                  <p className="acct-notice-line">
                    {isNew && <span className="ui-sr">{nt.unread} </span>}
                    {notice.line}
                  </p>
                  {notice.reason && (
                    <p className="acct-notice-note acct-pre">
                      <b>{nt.noteLabel}</b> {notice.reason}
                    </p>
                  )}
                  <div className="acct-notice-meta">
                    <time dateTime={item.createdAt} title={formatDateTime(item.createdAt, locale)}>
                      {formatRelative(item.createdAt, now, locale, t.discover.public.qa.justNow)}
                    </time>
                    {notice.href && notice.action && (
                      <Link href={notice.href} className="ui-link">
                        {notice.action}
                      </Link>
                    )}
                    {notice.more && (
                      <Link href={notice.more.href} className="ui-link">
                        {notice.more.action}
                      </Link>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > 0 && (
        <ListPager
          page={page}
          size={size}
          total={total}
          sizes={NOTICE_PAGE_SIZES}
          sizeLabel={`${t.common.nav.notifications} · ${t.common.pager.perPage}`}
          pageHref={(value) => noticesHref(group, value, size)}
          onSize={(value) => router.push(noticesHref(group, 1, value), { scroll: false })}
        />
      )}
    </>
  );
}
