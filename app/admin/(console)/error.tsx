'use client';

import { usePathname } from 'next/navigation';
import { useI18n } from '@/i18n/client';
import { ConsolePage } from '@/components/admin/console-topbar';
import { ConsoleState, consolePageName } from '@/components/admin/govern-kit';
import { PageHead } from '@/components/ui/kit/records';
import { Button } from '@/components/ui/kit/parts';

/**
 * A console page that failed to render (the mockup's cn-err): the page's
 * name from the navigation, what happened, and 重试, which renders the page
 * again. The console's frame and navigation stay.
 */
export default function ConsoleError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const title = consolePageName(t, pathname);
  const f = t.console.failed;
  return (
    <ConsolePage>
      {title && <PageHead title={title} />}
      <ConsoleState
        icon="alert"
        error
        title={f.title}
        body={f.body}
        actions={
          <Button look="primary" small icon="refresh" onClick={reset}>
            {f.retry}
          </Button>
        }
      />
    </ConsolePage>
  );
}
