'use client';

import { useState, type ReactNode } from 'react';
import { Icon, type IconName } from '@/components/ui/icons';
import { Badge, buttonClass } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import './bits.css';

/*
 * Small pieces the cards and answers share. Like everything in
 * components/content, they only have a look inside a `.ui` root.
 */

/** The classes of a small text action (有帮助, 举报, 继续问…), for a link that looks like one. */
export const actionClass = (className = '') => `content-act ${className}`.trim();

/**
 * A small text action. `pressed` makes it a toggle. `disabled` (it is still
 * being saved) ignores presses but keeps the focus, which a disabled button
 * would lose.
 */
export function Action({ icon, pressed, disabled, title, label, onClick, children }: {
  /** Most have none: the words say it. */
  icon?: IconName;
  pressed?: boolean;
  disabled?: boolean;
  title?: string;
  /** Its name, when the text alone does not say it. */
  label?: string;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button type="button" className={actionClass()} aria-pressed={pressed} aria-disabled={disabled || undefined} title={title} aria-label={label} onClick={() => !disabled && onClick()}>
      {icon && <Icon name={icon} className="" />}
      {children}
    </button>
  );
}

/**
 * An action that asks once before it happens, in place (举报, 删除, 隐藏):
 * the first press shows `question` with the action's name and 取消, focus
 * on 取消. Confirming, cancelling or Escape gives the focus back to the
 * action, which stays focusable while it happens (`disabled`).
 * `primary`: no question on screen (it still names the group) and the
 * confirming step is a small primary button (v48 ree-own-hide's 确认隐藏).
 */
export function ConfirmAction({ icon, label, question, confirmLabel = label, disabled, primary = false, onConfirm }: {
  icon?: IconName;
  label: string;
  question: string;
  confirmLabel?: string;
  disabled?: boolean;
  primary?: boolean;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const [back, setBack] = useState(false);
  const cancel = () => {
    setAsking(false);
    setBack(true);
  };
  if (!asking) {
    return (
      <button
        type="button"
        className={actionClass()}
        aria-disabled={disabled || undefined}
        ref={(element) => {
          if (!element || !back) return;
          element.focus();
          setBack(false);
        }}
        onClick={() => !disabled && setAsking(true)}
      >
        {icon && <Icon name={icon} className="" />}
        {label}
      </button>
    );
  }
  return (
    <ConfirmPrompt
      question={question}
      confirmLabel={confirmLabel}
      disabled={disabled}
      primary={primary}
      onCancel={cancel}
      onConfirm={() => {
        /* Disabled while it was open (a save under way): the press does nothing. */
        if (disabled) return;
        setAsking(false);
        setBack(true);
        onConfirm();
      }}
    />
  );
}

/**
 * ConfirmAction once pressed: the question and a danger confirm, or with `primary`
 * (v48 ree-own-hide) no question and a small primary confirm; 取消 beside it.
 */
export function ConfirmPrompt({ question, confirmLabel, disabled, primary = false, onConfirm, onCancel }: {
  question: string;
  confirmLabel: string;
  disabled?: boolean;
  primary?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  return (
    <span
      className="content-confirm"
      role="group"
      aria-label={question}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onCancel();
      }}
    >
      {!primary && <span>{question}</span>}
      <button
        type="button"
        className={primary ? buttonClass('primary', { small: true }) : actionClass('is-danger')}
        aria-disabled={disabled || undefined}
        onClick={() => !disabled && onConfirm()}
      >
        {confirmLabel}
      </button>
      <button type="button" className={actionClass()} autoFocus onClick={onCancel}>
        {t.common.actions.cancel}
      </button>
    </span>
  );
}

/** What is still being written, as one line: three dots and the words. A screen reader hears it once; with reduced motion the dots stay still. */
export function Pending({ children }: { children: ReactNode }) {
  return (
    <span className="content-pending" role="status">
      <span className="content-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span>{children}</span>
    </span>
  );
}

/** 认证 or 官方 beside a Ree's owner, from the owner's current role; nothing for anyone else. */
export function RoleTag({ role }: { role: string | null | undefined }) {
  const { t } = useI18n();
  if (role !== 'verified' && role !== 'official') return null;
  const label = t.discover.roles[role];
  return (
    <span title={fill(t.discover.roles.title, { role: label })} className="content-role">
      <Badge tone={role === 'official' ? 'ok' : 'info'} icon={role === 'official' ? undefined : 'check'}>
        {label}
      </Badge>
    </span>
  );
}
