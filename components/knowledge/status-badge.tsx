'use client';

import { Badge } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';
import type { CrawlProgress } from '@/lib/domain/knowledge';

/** How far a source's processing has got; a website being read says how many pages (「处理中 · 32 / 46 页」). */
export function StatusBadge({ status, progress }: { status: string; progress?: CrawlProgress | null }) {
  const { t, locale } = useI18n();
  const named = t.common.status[status as keyof typeof t.common.status] ?? status;
  const label =
    status === 'processing' && progress
      ? fill(plural(progress.found, t.knowledge.pv.crawlBadge), { status: named, done: formatNumber(progress.done, locale), found: formatNumber(progress.found, locale) })
      : named;
  if (status === 'ready') {
    return (
      <Badge tone="ok" icon="check">
        {label}
      </Badge>
    );
  }
  if (status === 'failed') {
    return (
      <Badge tone="err" icon="close">
        {label}
      </Badge>
    );
  }
  return (
    <Badge tone="info">
      <i className="ui-spinner rkn-spin" aria-hidden="true" />
      {label}
    </Badge>
  );
}

export function failureLabel(t: Messages, code: string | null): string {
  const failures = t.knowledge.failures;
  return code && code in failures ? failures[code as keyof typeof failures] : failures.unknown;
}
