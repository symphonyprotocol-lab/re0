'use client';

import { useId, type ReactNode } from 'react';
import { useI18n } from '@/i18n/client';
import { useNativeDialog } from '@/components/ui/use-native-dialog';
import { Button, IconButton } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { CI, type ConsoleIconName } from '@/components/admin/console-icon';

/**
 * The console's dialogs (the mockup's dlg sm): the kit's dialog, with the
 * console's own glyph in its corner (red for something that cannot be
 * undone), the console's density, and the buttons, cancel first: on the
 * right, or on the left (`footStart`) where the mockup draws them there.
 * A step that cannot be undone is solid red in a right-hand footer and
 * outlined red in a left-hand one, as the mockup draws them. A native `<dialog>`: focus moves in and stays, Escape closes, and
 * focus goes back to the button that opened it.
 */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  icon,
  danger = false,
  dismissible = true,
  children,
  footer,
  wide = false,
  footStart = false,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ConsoleIconName;
  danger?: boolean;
  /** False for something shown only once: only its buttons close it. */
  dismissible?: boolean;
  children?: ReactNode;
  footer?: ReactNode;
  variant?: 'center' | 'drawer';
  wide?: boolean;
  /** The buttons on the left, as in the mockup's dialogs with fields of their own. */
  footStart?: boolean;
}) {
  const dialog = useNativeDialog(open, onClose, dismissible);
  const titleId = useId();
  const { t } = useI18n();
  return (
    <dialog {...dialog} aria-labelledby={open ? titleId : undefined} className={`${UI_ROOT} ui-dense ui-dialog cn-dialog${wide ? '' : ' is-sm'}`}>
      {open && (
        <>
          <header className="ui-dialog-head">
            {icon && (
              <span className={`ui-dialog-icon${danger ? ' cn-danger' : ''}`}>
                <CI name={icon} />
              </span>
            )}
            <div>
              <h2 id={titleId}>{title}</h2>
              {subtitle && <p>{subtitle}</p>}
            </div>
            <IconButton icon="close" flat label={t.common.actions.close} onClick={onClose} />
          </header>
          {children && <div className="ui-dialog-body cn-dialog-body">{children}</div>}
          {footer && <footer className={`ui-dialog-foot cn-dialog-foot${footStart ? ' cn-start' : ''}`}>{footer}</footer>}
        </>
      )}
    </dialog>
  );
}

/** A yes or no: what it does, then 取消 and the action. 取消 has the focus. */
export function ConfirmModal({
  open,
  title,
  body,
  confirmLabel,
  icon,
  danger = false,
  busy = false,
  onConfirm,
  onClose,
  footStart = false,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  icon?: ConsoleIconName;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  footStart?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Modal
      footStart={footStart}
      open={open}
      onClose={onClose}
      title={title}
      icon={icon ?? (danger ? 'alert' : 'check')}
      danger={danger}
      footer={
        <>
          <Button data-autofocus="" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button look={danger ? 'danger' : 'primary'} className={danger && !footStart ? 'is-solid' : undefined} busy={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p>{body}</p>
    </Modal>
  );
}
