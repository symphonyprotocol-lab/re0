'use client';

import { useEffect, useState } from 'react';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useConfirmStep } from '@/components/admin/confirm-step';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import './pricing-board.css';

interface Availability {
  open: boolean;
  revision: string | null;
}

/**
 * The identity submission switch on the KYC page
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
    <section className="card kyc-availability-card" aria-labelledby="kyc-availability">
      <div className="min-w-0">
        <h2 id="kyc-availability">
          {a.title}{' '}
          <span className={`tag ${current.open ? 'green' : ''}`} role="status">
            <i className="dot" />
            {current.open ? a.open : a.closed}
          </span>
        </h2>
        <p className="muted">{unreadable ? a.unreadable : current.open ? a.openBody : a.closedBody}</p>
        {!unreadable && (current.open || !owner) && <p className="muted">{current.open ? a.closeHint : a.ownerOnly}</p>}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      {!unreadable && current.open && (
        <button type="button" className="btn danger" disabled={busy} onClick={() => void save(false)}>
          {a.closeAction}
        </button>
      )}
      {!unreadable && !current.open && owner && (
        <button type="button" className="btn" disabled={busy} onClick={() => ask({ title: a.confirmTitle, body: a.confirmBody, label: a.confirm, run: () => save(true) })}>
          {a.openAction}
        </button>
      )}
      {dialog}
    </section>
  );
}
