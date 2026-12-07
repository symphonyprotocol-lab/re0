'use client';

import { usePathname } from 'next/navigation';
import { useI18n } from '@/i18n/client';
import { useRouteLoading } from '@/components/shell/navigation-provider';
import { ConsolePage } from '@/components/admin/console-topbar';
import { PageHead } from '@/components/ui/kit/records';
import { consolePageName } from '@/components/admin/govern-kit';

/**
 * A console page while it loads (the mockup's cn-load): the page's name from
 * the navigation, then two placeholder cards. Said once, for the whole page.
 */
export default function ConsoleLoading() {
  useRouteLoading();
  const { t } = useI18n();
  const pathname = usePathname();
  const title = consolePageName(t, pathname);
  return (
    <ConsolePage>
      {title && <PageHead title={title} />}
      <div className="cn-govern-loading" aria-busy="true" aria-label={t.common.actions.loading} role="status">
        {[0, 1].map((index) => (
          <div key={index} className="ui-card ui-skeleton cn-govern-skeleton" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        ))}
      </div>
    </ConsolePage>
  );
}
