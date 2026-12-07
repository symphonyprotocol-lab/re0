'use client';

import { SiteBrand } from '@/components/shell/site-brand';
import { SiteLanguage } from '@/components/shell/site-language';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';
import '@/components/shell/site-frame.css';
import './bare-top.css';

/** The header of a page outside the site's frame (sign-in): the logo, the way back and the language, with the frame header's look, frosted and kept at the top (`is-sticky`). */
export function BareTop({ signedIn = false }: { signedIn?: boolean }) {
  const { t } = useI18n();
  return (
    <header className={`${UI_ROOT} site-top is-sticky bare-top`}>
      <SiteBrand />
      <Link href="/" className="site-place bare-back">
        <Icon name="arrowLeft" className="" />
        {t.login.back}
      </Link>
      <SiteLanguage signedIn={signedIn} />
    </header>
  );
}
