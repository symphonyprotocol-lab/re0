'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useEffect } from 'react';
import { useI18n } from '@/i18n/client';
import { useRouteLoading } from '@/components/shell/navigation-provider';
import { Button, SkeletonCard, StateCard } from '@/components/ui/kit/parts';
import { Page, PageHead, type PageWidth } from '@/components/ui/kit/page';
import './account.css';

/** Which page is loading or failed, for its heading (v47: the page's title stays over its skeletons and its error card). */
export type AccountPageKey = 'activities' | 'notifications' | 'account';

function useTitle(page: AccountPageKey | undefined) {
  const { t } = useI18n();
  return page === 'activities' ? t.invites.activities.title : page === 'notifications' ? t.common.nav.notifications : t.account.title;
}

/** While one of the account's pages loads: its title, and skeletons as wide as the page that replaces them. */
export function AccountLoading({ width, page }: { width?: PageWidth; page?: AccountPageKey }) {
  useRouteLoading();
  const title = useTitle(page);
  return (
    <Page glow width={width} className="acct-page is-tight" busy>
      {page ? <PageHead title={title} /> : <h1 className="ui-sr">{title}</h1>}
      <SkeletonCard />
      <SkeletonCard />
    </Page>
  );
}

/** One of the account's pages failed: its title, and the 加载失败 card, whose 重试 asks the server again. */
export function AccountError({ error, reset, width = 'narrow', page }: { error: Error & { digest?: string }; reset: () => void; width?: PageWidth; page?: AccountPageKey }) {
  const { t } = useI18n();
  const router = useRouter();
  const title = useTitle(page);
  useEffect(() => console.error(error), [error]);
  return (
    <Page glow width={width} className="acct-page is-tight">
      {page ? <PageHead title={title} /> : <h1 className="ui-sr">{title}</h1>}
      <StateCard
        error
        icon="alert"
        title={t.account.failed.title}
        body={t.account.failed.body}
        actions={
          <Button
            look="primary"
            small
            icon="refresh"
            onClick={() =>
              startTransition(() => {
                router.refresh();
                reset();
              })
            }
          >
            {t.common.actions.retry}
          </Button>
        }
      />
    </Page>
  );
}

/** A part of a page could not be loaded, in its place: 重试 asks the server again. v47's 加载失败 card. */
export function RetryCard() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <StateCard
      error
      icon="alert"
      title={t.account.failed.title}
      body={t.account.failed.body}
      actions={
        <Button look="primary" small icon="refresh" onClick={() => startTransition(() => router.refresh())}>
          {t.common.actions.retry}
        </Button>
      }
    />
  );
}
