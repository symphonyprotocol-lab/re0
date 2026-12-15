'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useI18n } from '@/i18n/client';

/**
 * The logo, which leads home: in the site's header and on the pages outside
 * its frame. Its look is site-frame.css. The bubble's "0" is drawn by CSS,
 * not written: the link's visible text is then just "re0", which its label
 * ("re0 home" / "re0 首页") starts with (Lighthouse
 * label-content-name-mismatch counts even aria-hidden text).
 */
export function SiteBrand() {
  const { t } = useI18n();
  return (
    <Link href="/" className="site-brand" aria-label={t.ui.home}>
      <span className="site-brand-bubble" aria-hidden="true" />
      {t.ui.brand}
    </Link>
  );
}
