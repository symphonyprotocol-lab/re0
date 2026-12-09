'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useEffect } from 'react';
import { useI18n } from '@/i18n/client';
import { Button, StateCard } from '@/components/ui/kit/parts';
import { ShareFrame } from '@/components/share/share-frame';

/** The share page could not be made: its frame, what happened, and 重试. */
export default function ShareError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  useEffect(() => console.error(error), [error]);
  const f = t.share.page.failed;
  return (
    <ShareFrame powered={t.share.page.powered} signedIn={false}>
      <StateCard
        error
        icon="alert"
        title={f.title}
        body={f.body}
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
    </ShareFrame>
  );
}
