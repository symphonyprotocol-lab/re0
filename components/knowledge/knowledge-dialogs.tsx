'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { KNOWLEDGE_FOLDER_NAME_MAX, KNOWLEDGE_TITLE_MAX } from '@/lib/constants';
import { holdFor, type KnowledgeKind } from '@/lib/domain/knowledge';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';
import { Icon } from '@/components/ui/icons';
import { Dialog as Window } from '@/components/ui/kit/dialog';
import { Button, Field, Input, Note, Select } from '@/components/ui/kit/parts';
import { loaded } from '@/components/knowledge/loaded';
import { errorText, SOURCE_ICONS } from '@/components/knowledge/shared';

/** What an action needs to know about a source: enough to list it, check it, and price a reprocess. */
export interface ActionItem {
  id: string;
  title: string;
  kind: KnowledgeKind;
  status: string;
  enabled: boolean;
  folderId: string | null;
  fileSize: number | null;
  chars: number;
  deletedAt: string | Date | null;
}

export type BulkAction = 'pause' | 'resume' | 'trash' | 'reprocess' | 'restore';

export type Dialog =
  /** `one`: from the source's own page, which asks only for the folder (mock-up `preview-move`). */
  | { type: 'move'; items: ActionItem[]; one?: boolean }
  | { type: 'rename'; item: ActionItem }
  | { type: 'confirm'; action: BulkAction; items: ActionItem[] };

export const isBusy = (item: { status: string }) => item.status === 'pending' || item.status === 'processing';

/** What reprocessing one source reserves (8.2): its previous text size or an initial estimate. */
export function reprocessCost(item: Pick<ActionItem, 'kind' | 'chars' | 'fileSize'>): number {
  return holdFor(item.kind);
}

export function SelectionReview({ items }: { items: ActionItem[] }) {
  const { t } = useI18n();
  return (
    <>
      <ul className="rkn-names">
        {items.slice(0, 5).map((item) => (
          <li key={item.id}>{item.title}</li>
        ))}
      </ul>
      {items.length > 5 && <p className="rkn-fine">{fill(plural(items.length - 5, t.knowledge.selection.andMore), { n: items.length - 5, total: items.length })}</p>}
    </>
  );
}

/**
 * The dialogs the library and the preview share: moving,
 * renaming, and the confirmations before a batch. Each runs its request
 * and reports back with a message to toast.
 */
export function KnowledgeDialogs({
  reeId,
  dialog,
  folders,
  inBounty = false,
  onClose,
  onDone,
}: {
  reeId: string;
  dialog: Dialog | null;
  /** Known folders; fetched when moving if not given. */
  folders?: { id: string; name: string }[];
  /** The Ree is in a bounty: moving sources to trash says what that means for its runs (v47). */
  inBounty?: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t, locale } = useI18n();
  const k = t.knowledge;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; code?: string } | null>(null);
  const [title, setTitle] = useState('');
  const [target, setTarget] = useState('unfiled');
  const [newName, setNewName] = useState('');
  const [known, setKnown] = useState<{ id: string; name: string }[]>(folders ?? []);

  /*
   * The fields are set when a dialog opens, not when `folders` changes: the
   * library polls every 3 s while a source processes, and each poll hands a
   * new `folders` array (review C10). A newer list only refreshes the choices.
   */
  /* Read, but not known: the choices are not all of them, so nothing is moved. */
  const [foldersFailed, setFoldersFailed] = useState(false);
  const foldersRequest = useRef(0);
  const loadFolders = useCallback(async () => {
    const request = ++foldersRequest.current;
    setFoldersFailed(false);
    const result = loaded(await api<{ items?: { id: string; name: string }[] }>(`/api/rees/${reeId}/folders`));
    if (request !== foldersRequest.current) return;
    if (result === 'failed') setFoldersFailed(true);
    else setKnown(result);
  }, [reeId]);
  const latestFolders = useRef(folders);
  latestFolders.current = folders;
  useEffect(() => {
    setError(null);
    setBusy(false);
    foldersRequest.current += 1;
    setFoldersFailed(false);
    if (dialog?.type === 'rename') setTitle(dialog.item.title);
    if (dialog?.type === 'move') {
      const current = [...new Set(dialog.items.map((item) => item.folderId ?? 'unfiled'))];
      setTarget(current.length === 1 ? current[0]! : 'unfiled');
      setNewName('');
      if (latestFolders.current) setKnown(latestFolders.current);
      else void loadFolders();
    }
  }, [dialog, loadFolders]);
  useEffect(() => {
    if (folders) setKnown(folders);
  }, [folders]);

  const fail = (code: string | undefined, status: number) => setError({ text: status === 402 ? k.errors.insufficient_credits : errorText(t, code), code: status === 402 ? 'insufficient_credits' : code });

  const batch = async (action: string, items: ActionItem[], extra: Record<string, unknown> = {}) => {
    setBusy(true);
    const result = await api<{ changed?: number; folder?: { name: string } | null; error?: string }>(`/api/rees/${reeId}/knowledge/batch`, {
      method: 'POST',
      json: { action, ids: items.map((item) => item.id), ...extra },
    });
    setBusy(false);
    if (!result.ok) {
      fail(result.data.error, result.status);
      return null;
    }
    return result.data;
  };

  const confirm = async (action: BulkAction, items: ActionItem[]) => {
    const result = await batch(action, items);
    if (!result) return;
    const n = items.length;
    onDone(
      action === 'trash' ? k.done.trashed : action === 'restore' ? fill(plural(n, k.done.restored), { n }) : action === 'reprocess' ? fill(plural(n, k.done.reprocess), { n }) : fill(plural(n, k.done.scope), { n }),
    );
  };

  const folderName = (id: string | null) => (id ? (known.find((folder) => folder.id === id)?.name ?? k.folders.unfiled) : k.folders.unfiled);
  const errorBox = error && (
    <Note tone="err" role="alert">
      {error.text}{' '}
      {error.code === 'insufficient_credits' && (
        <Link href="/settings?tab=balance">
          {t.chat.insufficient.topUp}
        </Link>
      )}
      {(error.code === 'github_not_connected' || error.code === 'domain_unverified') && (
        <Link href="/settings?tab=connections">
          {error.code === 'github_not_connected' ? k.addModal.connect : k.addModal.verify}
        </Link>
      )}
    </Note>
  );
  const cancel = (
    <Button look="secondary" onClick={onClose}>
      {t.common.actions.cancel}
    </Button>
  );

  if (!dialog) return null;

  if (dialog.type === 'rename') {
    return (
      <Window
        open
        onClose={onClose}
        small
        icon="pen"
        title={k.rename.title}
        footer={
          <>
            {cancel}
            <Button type="submit" form="knowledge-rename-form" look="primary" busy={busy}>
              {k.rename.submit}
            </Button>
          </>
        }
      >
        <form
          id="knowledge-rename-form"
          className="rkn-dlg-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!title.trim()) return setError({ text: k.errors.invalid_title });
            setBusy(true);
            const result = await api<{ error?: string }>(`/api/rees/${reeId}/knowledge/${dialog.item.id}`, { method: 'PATCH', json: { title } });
            setBusy(false);
            if (!result.ok) return fail(result.data.error, result.status);
            onDone(k.done.renamed);
          }}
        >
          <p>{k.rename.subtitle}</p>
          <Field id="knowledge-name" label={<>{k.rename.label} <small>≤ {KNOWLEDGE_TITLE_MAX}</small></>}>
            <Input id="knowledge-name" value={title} maxLength={KNOWLEDGE_TITLE_MAX} required data-autofocus="" onChange={(event) => setTitle(event.target.value)} />
          </Field>
          {errorBox}
        </form>
      </Window>
    );
  }

  if (dialog.type === 'move') {
    const items = dialog.items;
    const current = [...new Set(items.map((item) => item.folderId ?? null))];
    const one = dialog.one ? k.move.one : null;
    return (
      <Window
        open
        onClose={onClose}
        small
        icon="book"
        title={one ? one.title : fill(plural(items.length, k.move.title), { n: items.length })}
        footer={
          <>
            {cancel}
            <Button type="submit" form="knowledge-move-form" look="primary" busy={busy} disabled={foldersFailed}>
              {one ? one.submit : k.move.submit}
            </Button>
          </>
        }
      >
        <form
          id="knowledge-move-form"
          className="rkn-dlg-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (foldersFailed) return;
            const extra = target === 'new' ? { newFolderName: newName } : { folderId: target === 'unfiled' ? null : target };
            const result = await batch('move', items, extra);
            if (!result) return;
            const name = result.folder?.name ?? k.folders.unfiled;
            onDone(result.changed ? fill(plural(result.changed, k.done.moved), { n: result.changed, folder: name }) : k.done.alreadyThere);
          }}
        >
          {foldersFailed && (
            <Note tone="err" role="alert">
              {t.myRees.knowledge.foldersFailed}{' '}
              <button type="button" className="ui-link" onClick={() => void loadFolders()}>
                {t.common.actions.retry}
              </button>
            </Note>
          )}
          {!one && (
            <>
              <p>{k.move.subtitle}</p>
              <SelectionReview items={items} />
              <p className="rkn-fine">{fill(k.move.current, { folders: current.map(folderName).join(locale === 'zh' ? '、' : ', ') })}</p>
            </>
          )}
          <Field id="rkn-move-target" label={one ? one.target : k.move.target}>
            <select id="rkn-move-target" className="ui-input" value={target} onChange={(event) => setTarget(event.target.value)}>
              <option value="unfiled">{k.folders.unfiled}</option>
              {known.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
              <option value="new">{k.move.newFolder}</option>
            </select>
          </Field>
          {target === 'new' && (
            <Field id="rkn-move-name" label={<>{k.move.newName} <small>≤ {KNOWLEDGE_FOLDER_NAME_MAX}</small></>}>
              <Input id="rkn-move-name" value={newName} maxLength={KNOWLEDGE_FOLDER_NAME_MAX} required onChange={(event) => setNewName(event.target.value)} />
            </Field>
          )}
          {errorBox}
        </form>
      </Window>
    );
  }

  const { action, items } = dialog;
  const titles: Record<BulkAction, string> = {
    pause: k.confirm.pauseTitle,
    resume: k.confirm.enableTitle,
    trash: fill(plural(items.length, k.confirm.trashTitle), { n: items.length }),
    reprocess: fill(plural(items.length, k.confirm.reprocessTitle), { n: items.length }),
    restore: fill(plural(items.length, k.confirm.restoreTitle), { n: items.length }),
  };
  const labels: Record<BulkAction, string> = {
    pause: k.confirm.confirm,
    resume: k.confirm.confirm,
    trash: k.confirm.trashConfirm,
    reprocess: k.confirm.reprocessConfirm,
    restore: k.menu.restore,
  };
  const blocked = (action === 'trash' || action === 'reprocess') && items.some(isBusy);
  const total = items.reduce((sum, item) => sum + reprocessCost(item), 0);
  return (
    <Window
      open
      onClose={onClose}
      small
      danger={action === 'trash'}
      icon={action === 'trash' ? 'trash' : action === 'restore' ? 'undo' : action === 'pause' ? 'stop' : action === 'resume' ? 'play' : 'refresh'}
      title={titles[action]}
      footer={
        <>
          {cancel}
          <Button look={action === 'trash' ? 'danger' : 'primary'} className={action === 'trash' ? 'is-solid' : undefined} icon={action === 'trash' ? 'trash' : action === 'reprocess' ? 'refresh' : undefined} busy={busy} disabled={busy || blocked} onClick={() => void confirm(action, items)}>
            {labels[action]}
          </Button>
        </>
      }
    >
      <div className="rkn-dlg-form">
        <SelectionReview items={items} />
        {blocked ? (
          <p>{k.confirm.busy}</p>
        ) : action === 'reprocess' ? (
          <div className="rkn-cost">
            <Icon name="coins" className="" />
            <span>{fill(k.confirm.reprocessHold, { credits: formatNumber(total, locale), each: formatNumber(reprocessCost(items[0]!), locale) })}</span>
          </div>
        ) : (
          <p>{action === 'pause' ? k.confirm.pauseBody : action === 'resume' ? k.confirm.enableBody : action === 'trash' ? k.confirm.trashBody : k.confirm.restoreBody}</p>
        )}
        {action === 'trash' && inBounty && (
          <Note tone="info" icon="trophy">
            {t.myBounties.ree.trash}
          </Note>
        )}
        {errorBox}
      </div>
    </Window>
  );
}
