'use client';

import { useId, type ReactNode } from 'react';
import { useI18n } from '@/i18n/client';
import { Icon, type IconName } from '@/components/ui/icons';
import { useNativeDialog } from '@/components/ui/use-native-dialog';
import { Button, IconButton } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';

/**
 * A dialog: an icon, a title, the body (which scrolls), and its buttons in
 * `footer`. It is a `.ui` root of its own, so an old page may open one too.
 * Its content is there only while it is open. What is marked
 * `data-autofocus` takes the focus (React's `autoFocus` does not work in
 * here); otherwise the browser picks the first control, the close button.
 */
export function Dialog({ open, onClose, title, subtitle, icon, small = false, danger = false, dismissible = true, footer, children }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: IconName;
  small?: boolean;
  /** Its icon in the error colours: the dialog does something that cannot be undone. */
  danger?: boolean;
  /** False for something shown only once (a new API key): only its buttons close it. */
  dismissible?: boolean;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const dialog = useNativeDialog(open, onClose, dismissible);
  const titleId = useId();
  const { t } = useI18n();
  return (
    <dialog {...dialog} aria-labelledby={open ? titleId : undefined} className={`${UI_ROOT} ui-dialog${small ? ' is-sm' : ''}`}>
      {open && (
        <>
          <header className="ui-dialog-head">
            {icon && (
              <span className={danger ? 'ui-dialog-icon is-danger' : 'ui-dialog-icon'}>
                <Icon name={icon} className="" />
              </span>
            )}
            <div>
              <h2 id={titleId}>{title}</h2>
              {subtitle && <p>{subtitle}</p>}
            </div>
            <IconButton icon="close" flat label={t.common.actions.close} onClick={onClose} />
          </header>
          {children && <div className="ui-dialog-body">{children}</div>}
          {footer && <footer className="ui-dialog-foot">{footer}</footer>}
        </>
      )}
    </dialog>
  );
}

/** A yes or no. 取消 has the focus, so Enter never does something that cannot be undone. */
export function ConfirmDialog({ open, onClose, onConfirm, title, body, confirmLabel, icon, danger = false, solid = false, busy = false }: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  icon?: IconName;
  danger?: boolean;
  /** With `danger`: the solid red button (mock-up `.bt-err.solid`), for a delete. */
  solid?: boolean;
  busy?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      icon={icon}
      small
      danger={danger}
      footer={
        <>
          <Button look="secondary" data-autofocus="" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button look={danger ? 'danger' : 'primary'} className={danger && solid ? 'is-solid' : undefined} busy={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {body}
    </Dialog>
  );
}
