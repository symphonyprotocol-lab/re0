'use client';

import { useToast } from '@/components/ui/toast';
import { IconButton } from '@/components/ui/kit/parts';

/**
 * A value to copy, as the design shows a link or an address (v47 `.ep`):
 * its label, the value in a mono face, and a copy button at its end. The
 * toast says whether it was copied, or to copy it by hand -- unless
 * `onResult` takes the outcome, to say it in place (the share window's
 * amber line, v47 dlg-copy); a copy still says so in the toast.
 */
export function CopyField({ label, value, copyLabel, copied, failed, onResult }: { label: string; value: string; copyLabel: string; copied: string; failed: string; onResult?: (copied: boolean) => void }) {
  const toast = useToast();
  return (
    <div className="ui-copy-field">
      <span>{label}</span>
      <code>{value}</code>
      <IconButton
        icon="copy"
        label={copyLabel}
        className="is-copy"
        onClick={() =>
          void navigator.clipboard.writeText(value).then(
            () => {
              toast(copied);
              onResult?.(true);
            },
            () => (onResult ? onResult(false) : toast(failed)),
          )
        }
      />
    </div>
  );
}
