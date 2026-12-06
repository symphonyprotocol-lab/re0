'use client';

import { Badge } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import { useI18n } from '@/i18n/client';

/** How far a source's processing has got. */
export function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const label = t.common.status[status as keyof typeof t.common.status] ?? status;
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
