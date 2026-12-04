'use client';

import { useEffect, useState } from 'react';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useConfirmStep } from '@/components/admin/confirm-step';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { Badge, Button } from '@/components/ui/kit/parts';
import { Panel } from '@/components/ui/kit/records';
import './cn-money.css';

interface Availability {
  open: boolean;
  revision: string | null;
}

/**
 * The identity submission switch on the KYC page, a section under its head
 * (lib/services/kyc-availability.ts `saveKycAvailability`, which makes the
 * decision). The owner opens it, after a confirmation; either role closes
 * it at once. After a conflict the card shows the latest state.
 */
export function KycAvailabilityCard({ initial, owner }: { initial: Availability; owner: boolean }) {
  const { t } = useI18n();
  const a = t.consolePayouts.availability;
  const router = useRouter();
  const toast = useToast();
  const { ask, dialog } = useConfirmStep();
  const [current, setCurrent] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { open, revision } = initial;
  useEffect(() => setCurrent({ open, revision }), [open, revision]);

  async function save(next: boolean) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/admin/kyc-settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ open: next, revision: current.revision }),
      });
      const result = (await response.json()) as { availability?: Availability; error?: string };
      if (response.ok && result.availability) {
        setCurrent(result.availability);
        toast(result.availability.open ? a.opened : a.closedDone);
        router.refresh();
        return;
      }
      setError((a.errors as Record<string, string>)[result.error ?? ''] ?? t.common.errors.generic);
      if (result.error === 'pricing_conflict') {
        const latest = (await (await fetch('/api/admin/kyc-settings', { cache: 'no-store' })).json()) as { availability?: Availability };
        if (latest.availability) setCurrent(latest.availability);
      }
    } catch {
      setError(t.common.errors.network);
    } finally {
      setBusy(false);
    }
  }

  const unreadable = current.revision === null;
  return (
    <Panel
      title={
        <>
          {a.title}
          <span role="status">
            <Badge tone={current.open ? 'ok' : undefined}>{current.open ? a.open : a.closed}</Badge>
          </span>
        </>
      }
      actions={
        <>
          {!unreadable && current.open && (
            <Button look="danger" small disabled={busy} onClick={() => void save(false)}>
              {a.closeAction}
            </Button>
          )}
          {!unreadable && !current.open && owner && (
            <Button small disabled={busy} onClick={() => ask({ title: a.confirmTitle, body: a.confirmBody, label: a.confirm, run: () => save(true) })}>
              {a.openAction}
            </Button>
          )}
        </>
      }
    >
      <p className="ui-fine">
        {unreadable ? a.unreadable : current.open ? a.openBody : a.closedBody}
        {!unreadable && (current.open || !owner) && ` ${current.open ? a.closeHint : a.ownerOnly}`}
      </p>
      {error && (
        <p className="cn-money-err" role="alert">
          {error}
        </p>
      )}
      {dialog}
    </Panel>
  );
}
