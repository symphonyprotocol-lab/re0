'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { Dialog } from '@/components/ui/kit/dialog';
import { Button } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';

/**
 * "管理订阅" / "恢复续费" (prototype `manage-plan`): turning renewal off asks
 * first and says until when the period's credits stay; turning it back on
 * is immediate. Paddle is changed through `/api/billing/subscription`.
 */
export function RenewalControl({ cancelAtPeriodEnd, periodEndLabel }: { cancelAtPeriodEnd: boolean; periodEndLabel: string }) {
  const { t } = useI18n();
  const b = t.billing;
  const router = useRouter();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const change = async (action: 'cancel' | 'resume') => {
    setBusy(true);
    try {
      const response = await fetch('/api/billing/subscription', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: keyof typeof b.errors };
      if (!response.ok) {
        toast((body.error && b.errors[body.error]) || t.common.errors.generic);
        return;
      }
      toast(action === 'cancel' ? b.manage.cancelled : b.manage.resumed);
      setConfirming(false);
      router.refresh();
    } catch {
      toast(t.common.errors.network);
    } finally {
      setBusy(false);
    }
  };

  if (cancelAtPeriodEnd) {
    return (
      <Button small busy={busy} onClick={() => change('resume')}>
        {b.plan.resume}
      </Button>
    );
  }
  return (
    <>
      <Button small onClick={() => setConfirming(true)}>{b.plan.manage}</Button>
      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={b.manage.title}
        icon="layers"
        small
        footer={
          <>
            <Button look="white" data-autofocus="" onClick={() => setConfirming(false)}>
              {b.manage.keep}
            </Button>
            <Button look="danger" busy={busy} onClick={() => change('cancel')}>
              {b.manage.confirm}
            </Button>
          </>
        }
      >
        <p>{fill(b.manage.body, { date: periodEndLabel })}</p>
      </Dialog>
    </>
  );
}
