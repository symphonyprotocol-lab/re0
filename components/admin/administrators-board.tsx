'use client';

import { useState } from 'react';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { ConfirmModal, Modal } from '@/components/admin/console-modal';
import { Clip, PageHead, Person, RecordsTable, SummaryCards, Tag } from '@/components/admin/list-kit';
import { CopyLine, shortDay } from '@/components/admin/govern-kit';
import { Badge, Button, Field, IconButton, Input, Note } from '@/components/ui/kit/parts';
import { Fine, Panel, TextAction } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import type { AdministratorRow } from '@/lib/services/admin-administrators';

/** `AdministratorRow` as it crosses to the browser: the date as an ISO string. */
export type AdministratorItem = Omit<AdministratorRow, 'createdAt'> & { createdAt: string };

const STATUS_TONES = { active: 'green', invited: 'orange', disabled: 'red' } as const;
const STATUSES = ['active', 'invited', 'disabled'] as const;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * The console's administrators page (the mockup's admins): every
 * administrator with role, status and who added them; disable another one
 * (never yourself or the owner), after a confirmation; copy a fresh
 * enrolment link for a pending invitee, which voids the previous one; add
 * one under the list, which answers a one-time enrolment link to hand over
 * -- nothing is emailed. Only the owner sees these actions and the add form
 * (the server refuses anyone else). The server renders the first list;
 * every change reloads it from `/api/admin/administrators`.
 */
export function AdministratorsBoard({ initial, self, owner }: { initial: AdministratorItem[]; self: string; owner: boolean }) {
  const { t, locale } = useI18n();
  const a = t.consoleRees.administrators;
  const toast = useToast();
  const [items, setItems] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [addError, setAddError] = useState('');
  const [disabling, setDisabling] = useState<AdministratorItem | null>(null);
  const [created, setCreated] = useState<{ email: string; link: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const message = (code: string | undefined) => (code && code in a.errors ? a.errors[code as keyof typeof a.errors] : t.common.errors.generic);

  const load = async () => {
    const result = await api<{ items: AdministratorItem[]; self: string }>('/api/admin/administrators', { cache: 'no-store' }).catch(() => null);
    if (!result?.ok) return setError(a.loadFailed);
    setItems(result.data.items);
  };

  const showLink = (email: string, link: string) => {
    setCopied(false);
    setCreated({ email, link });
  };

  /* A thrown request (network down) answers null, so `busy` is always released and the generic error shows. */
  const disable = async (item: AdministratorItem) => {
    setBusy(item.id);
    setError('');
    const result = await api<{ error?: string }>(`/api/admin/administrators/${item.id}`, { method: 'POST', json: { action: 'disable' } }).catch(() => null);
    setBusy('');
    setDisabling(null);
    if (!result?.ok) setError(message(result?.data.error));
    await load();
  };

  const copyLink = async (item: AdministratorItem) => {
    setBusy(item.id);
    setError('');
    const result = await api<{ link?: string; error?: string }>(`/api/admin/administrators/${item.id}`, { method: 'POST', json: { action: 'link' } }).catch(() => null);
    setBusy('');
    if (!result?.ok || !result.data.link) {
      setError(message(result?.data.error));
      return load();
    }
    if (await copyText(result.data.link)) toast(a.linkCopied);
    else showLink(item.email, result.data.link);
  };

  const add = async (formElement: HTMLFormElement) => {
    const form = new FormData(formElement);
    const email = String(form.get('email') ?? '').trim();
    setBusy('add');
    setError('');
    setAddError('');
    const result = await api<{ link?: string; error?: string }>('/api/admin/administrators', {
      method: 'POST',
      json: { name: String(form.get('name') ?? '').trim(), email },
    }).catch(() => null);
    setBusy('');
    if (!result?.ok || !result.data.link) return setAddError(message(result?.data.error));
    formElement.reset();
    showLink(email, result.data.link);
    void load();
  };

  const alert = (text: string) => (
    <Note tone="err" role="alert" avatar={<CI name="alert" />}>
      {text}
    </Note>
  );

  const rows = items.map((item) => [
    <Person key="person" name={item.name} email={item.id === self ? `${item.email} · ${t.console.administrators.you}` : item.email} />,
    item.role === 'owner' ? (
      <Badge key="role" tone="info">
        {a.roles.owner}
      </Badge>
    ) : (
      a.roles[item.role]
    ),
    <Tag key="status" tone={STATUS_TONES[item.status]}>
      {a.status[item.status]}
    </Tag>,
    <span key="created" title={item.createdAt}>
      {shortDay(item.createdAt, locale)}
    </span>,
    <Clip key="by" value={item.createdBy} />,
    <span key="actions">
      {owner && item.status === 'invited' && (
        <TextAction onClick={() => void copyLink(item)} disabled={busy === item.id}>
          <CI name="copy" />
          {a.copyLink}
        </TextAction>
      )}
      {owner && item.status !== 'disabled' && item.role !== 'owner' && item.id !== self && (
        <TextAction
          onClick={() => {
            setError('');
            setDisabling(item);
          }}
          disabled={busy === item.id}
        >
          {a.disable}
        </TextAction>
      )}
    </span>,
  ]);

  return (
    <>
      <PageHead title={a.title} lede={a.lede} />
      {error && alert(error)}
      <SummaryCards
        label={a.title}
        items={[
          { label: a.cards.all, value: formatNumber(items.length, locale) },
          ...STATUSES.map((status) => ({ label: a.status[status], value: formatNumber(items.filter((item) => item.status === status).length, locale) })),
        ]}
      />
      <RecordsTable
        t={t}
        actions
        label={a.tableLabel}
        empty={a.empty}
        widths={[1.6, 0.8, 0.6, 0.7, 0.6, 1.2]}
        head={[a.columns.administrator, a.columns.role, a.columns.status, a.columns.createdAt, a.columns.createdBy, a.columns.actions]}
        rows={rows}
      />
      {owner && (
        <Panel title={a.add}>
          <form
            id="add-admin-form"
            className="cn-stack"
            /* The server's answer is the note under the fields (v48 adm-bad), not the browser's bubble. */
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void add(event.currentTarget);
            }}
          >
            <div className="cn-govern-add">
              <Field id="new-admin-name" label={a.name}>
                <Input id="new-admin-name" name="name" required maxLength={40} autoComplete="off" />
              </Field>
              <Field id="new-admin-email" label={a.email}>
                <Input id="new-admin-email" name="email" type="email" required maxLength={254} autoComplete="off" />
              </Field>
            </div>
            <div className="cn-govern-add-acts">
              {addError && alert(addError)}
              <Button type="submit" look="primary" small icon="plus" busy={busy === 'add'}>
                {a.submit}
              </Button>
            </div>
            <Fine>{t.console.administrators.inviteNote}</Fine>
          </form>
        </Panel>
      )}
      <Modal
        open={Boolean(created)}
        onClose={() => setCreated(null)}
        title={a.linkTitle}
        icon="link"
        footer={
          <>
            <Button onClick={() => setCreated(null)}>{t.common.actions.cancel}</Button>
            <Button look="primary" onClick={() => setCreated(null)}>
              {a.done}
            </Button>
          </>
        }
      >
        {created && (
          <>
            <p>{fill(a.linkNote, { email: created.email })}</p>
            <CopyLine value={created.link}>
              <IconButton
                flat
                className="cn-govern-copy-btn"
                icon={copied ? 'check' : 'copy'}
                label={copied ? a.copied : a.copy}
                onClick={async () => {
                  if (await copyText(created.link)) setCopied(true);
                }}
              />
            </CopyLine>
          </>
        )}
      </Modal>
      <ConfirmModal
        open={Boolean(disabling)}
        title={fill(a.disableTitle, { name: disabling?.name ?? '' })}
        body={a.disableBody}
        confirmLabel={a.disable}
        danger
        busy={Boolean(disabling && busy === disabling.id)}
        onClose={() => setDisabling(null)}
        onConfirm={() => disabling && void disable(disabling)}
      />
    </>
  );
}
