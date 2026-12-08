'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useEffect } from 'react';
import { useRouteLoading } from '@/components/shell/navigation-provider';
import { Page } from '@/components/ui/kit/page';
import { Button, SkeletonCard, StateCard } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { WorkspaceHead } from './head';

export type WorkspaceList = 'answers' | 'sources';

function useHead(list: WorkspaceList) {
  const { t } = useI18n();
  const o = t.statistics.workspace[list];
  return { t, title: o.title, lede: o.lede };
}

/** v47 `ws` loading: the way back and the title stay, two skeletons under them. */
export function WorkspaceLoading({ list }: { list: WorkspaceList }) {
  useRouteLoading();
  const { t, title, lede } = useHead(list);
  return (
    <Page glow busy>
      <div className="wsl">
        <WorkspaceHead t={t} title={title} lede={lede} />
        <SkeletonCard />
        <SkeletonCard />
      </div>
    </Page>
  );
}

/** v47 `ws` error: the way back and the title, then 这一页没能打开 with 重试, which asks the server again. */
export function WorkspaceError({ list, error, reset }: { list: WorkspaceList; error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const { t, title, lede } = useHead(list);
  useEffect(() => console.error(error), [error]);
  return (
    <Page glow>
      <div className="wsl">
        <WorkspaceHead t={t} title={title} lede={lede} />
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
      </div>
    </Page>
  );
}
