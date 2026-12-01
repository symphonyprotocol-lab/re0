'use client';

import type { ReactNode } from 'react';
import { SiteBrand } from '@/components/shell/site-brand';
import { SiteLanguage } from '@/components/shell/site-language';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';
import '@/components/shell/site-frame.css';
import './bare-top.css';

/**
 * The header of a page outside the site's frame (sign-in, a share page): the
 * logo, the way back (`back`), the language and then the page's own button
 * (`children`), with the frame header's look.
 */
export function BareTop({ signedIn = false, back = true, children }: { signedIn?: boolean; back?: boolean; children?: ReactNode }) {
  const { t } = useI18n();
  return (
    <header className={`${UI_ROOT} site-top bare-top`}>
      <SiteBrand />
      {back && (
        <Link href="/" className="site-place bare-back">
          <Icon name="arrowLeft" className="" />
          {t.login.back}
        </Link>
      )}
      <SiteLanguage signedIn={signedIn} />
      {children}
    </header>
  );
}
