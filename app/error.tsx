'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useEffect } from 'react';
import { useI18n } from '@/i18n/client';
import { Page } from '@/components/ui/kit/page';
import { Button, buttonClass, StateCard } from '@/components/ui/kit/parts';

/**
 * Any page that failed to render and has no error state of its own: what
 * happened, 重试, which asks the server for the page again, and the way
 * home, a full load in case what failed is the frame. Its messages come
 * from the root layout (app/layout.tsx), the only one sure to be there.
 */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  useEffect(() => console.error(error), [error]);
  const f = t.common.failed;
  return (
    <Page width="narrow">
      <StateCard
        error
        icon="alert"
        title={f.title}
        body={f.body}
        actions={
          <>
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
              {f.retry}
            </Button>
            <a href="/" className={buttonClass('secondary', { small: true })}>
              {f.home}
            </a>
          </>
        }
      />
    </Page>
  );
}
