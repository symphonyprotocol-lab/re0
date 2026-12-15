'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useI18n } from '@/i18n/client';

/** The logo, which leads home: in the site's header and on the pages outside its frame. Its look is site-frame.css. */
export function SiteBrand() {
  const { t } = useI18n();
  return (
    <Link href="/" className="site-brand" aria-label={t.ui.home}>
      <span className="site-brand-bubble" aria-hidden="true">0</span>
      {t.ui.brand}
    </Link>
  );
}
