'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useEffect } from 'react';
import { useI18n } from '@/i18n/client';
import { useRouteLoading } from '@/components/shell/navigation-provider';
import { Button, Loading, SkeletonCard, StateCard } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import './account.css';

/** While one of the account's pages loads: as wide as the page that replaces it. */
export function AccountLoading({ width }: { width?: 'narrow' | 'list' }) {
  useRouteLoading();
  const { t } = useI18n();
  return (
    <main className={`${UI_ROOT} ui-page`} aria-busy="true">
      <div className={`ui-page-in acct-page${width ? ` is-${width}` : ''}`}>
        <Loading>{t.common.actions.loading}</Loading>
        <SkeletonCard />
        <SkeletonCard />
      </div>
    </main>
  );
}

/** One of the account's pages failed: 重试 asks the server again. */
export function AccountError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  useEffect(() => console.error(error), [error]);
  return (
    <main className={`${UI_ROOT} ui-page`}>
      <div className="ui-page-in acct-page is-narrow">
        <h1 className="ui-sr">{t.account.title}</h1>
        <StateCard
          error
          icon="info"
          title={t.account.failed.title}
          body={t.account.failed.body}
          actions={
            <Button
              look="primary"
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
      </div>
    </main>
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
