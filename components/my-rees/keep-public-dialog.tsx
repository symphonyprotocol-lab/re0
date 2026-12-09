'use client';

import { useState } from 'react';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatShortDate } from '@/i18n/format';
import { Button, Note } from '@/components/ui/kit/parts';
import { Dialog } from '@/components/ui/kit/dialog';
import { KeyValues } from '@/components/ui/kit/records';

/** What a `409 bounty_keep_public` carries (lib/http/keep-public.ts). */
export interface KeepPublicHold {
  ree: string;
  titleZh: string;
  titleEn: string;
  reward: number;
  awardedAt: string;
  until: string;
  keepPublicDays: number;
  daysLeft: number;
}

export type KeepPublicStep = 'private' | 'unpublish' | 'delete' | 'many';

/**
 * The warning before a bounty winner leaves the public inside its
 * keep-public period (the mockup's keepPubDlg; docs/design/bounties.md §11):
 * the reward is not taken back, but the account can no longer enter
 * bounties. `check` reads an answer from the server; when it is the
 * warning, the dialog opens and 仍然… sends the step again with
 * `confirmKeepPublic: true`.
 */
export function useKeepPublic(step: KeepPublicStep) {
  const [pending, setPending] = useState<{ hold: KeepPublicHold; go: () => Promise<unknown> } | null>(null);
  const [busy, setBusy] = useState(false);

  function check(result: { ok: boolean; data: unknown }, go: () => Promise<unknown>): boolean {
    const data = result.data as { error?: string } & Partial<KeepPublicHold>;
    if (result.ok || data?.error !== 'bounty_keep_public' || typeof data.until !== 'string') return false;
    setPending({ hold: data as KeepPublicHold, go });
    return true;
  }

  const dialog = (
    <KeepPublicDialog
      step={step}
      hold={pending?.hold ?? null}
      busy={busy}
      onKeep={() => setPending(null)}
      onGo={async () => {
        if (!pending) return;
        setBusy(true);
        await pending.go();
        setBusy(false);
        setPending(null);
      }}
    />
  );
  return { check, dialog };
}

function KeepPublicDialog({ step, hold, busy, onKeep, onGo }: { step: KeepPublicStep; hold: KeepPublicHold | null; busy: boolean; onKeep: () => void; onGo: () => void }) {
  const { t, locale } = useI18n();
  const k = t.keepPublic;
  const now = Date.now();
  const n = (value: number) => formatNumber(value, locale);
  const date = (value: string) => formatShortDate(value, now, locale);
  const fullDate = (value: string) => formatShortDate(value, 0, locale);
  const title = hold ? fill(step === 'delete' ? k.titleDelete : step === 'unpublish' ? k.titleUnpublish : step === 'many' ? k.titleMany : k.title, { ree: hold.ree }) : '';
  const bounty = hold ? (locale === 'zh' ? hold.titleZh || hold.titleEn : hold.titleEn || hold.titleZh) : '';
  return (
    <Dialog
      open={hold !== null}
      onClose={onKeep}
      small
      icon="alert"
      title={title}
      subtitle={hold ? fill(k.won, { date: date(hold.awardedAt), bounty }) : undefined}
      footer={
        <>
          <Button look="primary" icon="globe" data-autofocus="" onClick={onKeep}>
            {k.keep}
          </Button>
          <Button look="danger" busy={busy} onClick={onGo}>
            {step === 'delete' ? k.goDelete : step === 'unpublish' ? k.goUnpublish : k.goPrivate}
          </Button>
        </>
      }
    >
      {hold && (
        <>
          <Note tone="warn" icon="alert">
            {fill(k.body, { until: fullDate(hold.until), days: n(hold.keepPublicDays), reward: n(hold.reward) })}
          </Note>
          <KeyValues
            items={[
              [k.left, fill(k.leftValue, { days: n(hold.keepPublicDays), left: n(hold.daysLeft) })],
              [k.deleting, k.deletingValue],
            ]}
          />
        </>
      )}
    </Dialog>
  );
}
