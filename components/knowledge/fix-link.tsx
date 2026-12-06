'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useI18n } from '@/i18n/client';

/** The error a link can fix, with where to fix it. */
export function FixLink({ code }: { code: string | undefined }) {
  const { t } = useI18n();
  if (code === 'insufficient_credits') {
    return (
      <Link href="/settings?tab=balance">
        {t.chat.insufficient.topUp}
      </Link>
    );
  }
  if (code === 'github_not_connected' || code === 'domain_unverified') {
    return (
      <Link href="/settings?tab=connections">
        {code === 'github_not_connected' ? t.knowledge.addModal.connect : t.knowledge.addModal.verify}
      </Link>
    );
  }
  return null;
}
