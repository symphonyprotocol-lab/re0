'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AddKnowledgeModal } from '@/components/knowledge/add-knowledge';
import { KnowledgeDialogs, isBusy, reprocessCost, type ActionItem, type BulkAction, type Dialog } from '@/components/knowledge/knowledge-dialogs';
import { KnowledgePreview } from '@/components/knowledge/knowledge-preview';
import { LIBRARY_SORTS, LIBRARY_TABS, libraryParams, libraryQuery, type LibraryQuery } from '@/components/knowledge/library-query';
import { clock, errorText, highlight, SOURCE_ICONS } from '@/components/knowledge/shared';
import { failureLabel, StatusBadge } from '@/components/knowledge/status-badge';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { Pagination } from '@/components/ui/kit/choices';
import { ConfirmDialog, Dialog as Window } from '@/components/ui/kit/dialog';
import { Menu } from '@/components/ui/kit/menu';
import { Button, buttonClass, Field, fieldNote, Input, Loading, Select, SkeletonCard, StateCard, Switch } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatDateTime, formatNumber } from '@/i18n/format';
import { latestRequest } from '@/lib/client/latest';
import { api } from '@/lib/client/upload';
import { KNOWLEDGE_BATCH_MAX, KNOWLEDGE_FOLDER_NAME_MAX, LIST_PAGE_SIZES } from '@/lib/constants';
import { KNOWLEDGE_KIND_LIST, type KnowledgeKind } from '@/lib/domain/knowledge';
import type { KnowledgeListItem, KnowledgeTab } from '@/lib/services/knowledge';
import './ree-knowledge.css';

type Item = Omit<KnowledgeListItem, 'updatedAt' | 'deletedAt'> & { updatedAt: string; deletedAt: string | null };

interface ListResponse {
  items: Item[];
  total: number;
  page: number;
  size: number;
  counts: Record<KnowledgeTab | 'trash', number>;
  folder: string;
  folders: { id: string; name: string; count: number }[];
  folderCounts: { all: number; unfiled: number };
}

/** What the owner handed over, and what is fetched from an address. */
const UPLOADED: readonly KnowledgeKind[] = ['document', 'audio', 'text'];
const iconButton = 'ui-icon-btn is-flat';

function actionItem(item: Item): ActionItem {
  return { id: item.id, title: item.title, kind: item.kind, status: item.status, enabled: item.enabled, folderId: item.folderId, fileSize: item.fileSize, chars: item.chars, deletedAt: item.deletedAt };
}

/**
 * `/rees/[id]/knowledge`: folders, status and the trash, search, kind and
 * sort, 参与回答, a selection that spans pages, and batch actions. Every
 * filter is in the address and done by the server; while a source on the
 * page is processing, the list is read again every 3 seconds.
 */
export function KnowledgeManager({ reeId }: { reeId: string }) {
  const { t, locale } = useI18n();
  const k = t.knowledge;
  const more = t.myRees.knowledge;
  const router = useNavigationRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const toast = useToast();
  const query = libraryQuery(search);
  const [data, setData] = useState<ListResponse | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState(query.q);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<Map<string, ActionItem>>(new Map());
  const [selectingAll, setSelectingAll] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [folderForm, setFolderForm] = useState<{ id: string | null; name: string } | null>(null);
  const [folderDelete, setFolderDelete] = useState<{ id: string; name: string } | null>(null);
  const [folderError, setFolderError] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);
  const [neighbors, setNeighbors] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchKey = search.toString();

  const go = useCallback(
    (changes: Partial<LibraryQuery>, options: { keepSelection?: boolean } = {}) => {
      const next = { ...libraryQuery(new URLSearchParams(searchKey)), ...changes };
      const value = libraryParams(next).toString();
      if (!options.keepSelection) setSelected(new Map());
      router.push(value ? `${pathname}?${value}` : pathname, { scroll: false });
    },
    [pathname, router, searchKey],
  );

  /* The poll, a filter change and a refresh after an action can overlap: only the newest answer lands. */
  const [listRequest] = useState(latestRequest);
  const load = useCallback(async () => {
    const current = listRequest();
    const params = new URLSearchParams(searchKey);
    params.delete('preview');
    const result = await api<ListResponse>(`/api/rees/${reeId}/knowledge?${params.toString()}`);
    if (!current()) return;
    setFailed(!result.ok);
    if (result.ok) {
      setData(result.data);
      setLoadedKey(searchKey);
    }
  }, [reeId, searchKey, listRequest]);

  /* An out-of-range page: the server answered the last one, the address follows it. */
  useEffect(() => {
    if (!data || loadedKey !== searchKey) return;
    const current = libraryQuery(new URLSearchParams(searchKey));
    if (current.page === data.page) return;
    const value = libraryParams({ ...current, page: data.page }).toString();
    router.replace(value ? `${pathname}?${value}` : pathname, { scroll: false });
  }, [data, loadedKey, searchKey, pathname, router]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => setQ(query.q), [query.q]);

  /* Search as you type, once it pauses. */
  useEffect(() => {
    if (q === query.q) return;
    const timer = setTimeout(() => go({ q: q.trim(), page: 1 }), 300);
    return () => clearTimeout(timer);
  }, [q, query.q, go]);

  /* ⌘K / Ctrl+K goes to the search. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const busy = data?.items.some(isBusy) ?? false;
  const [wasBusy, setWasBusy] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [busy, load]);
  /* Processing finished: the balance and the header's count changed with it. */
  useEffect(() => {
    if (wasBusy && !busy) router.refresh();
    setWasBusy(busy);
  }, [busy, wasBusy, router]);

  /* Previous and next in the preview walk the whole filtered list, not just this page. */
  useEffect(() => {
    if (!query.preview) return;
    const params = new URLSearchParams(searchKey);
    params.delete('preview');
    params.set('ids', '1');
    void api<{ ids: string[] }>(`/api/rees/${reeId}/knowledge?${params.toString()}`).then((result) => result.ok && setNeighbors(result.data.ids));
  }, [query.preview, reeId, searchKey]);

  const refreshAll = async () => {
    await load();
    router.refresh();
  };

  const toggle = async (item: Item) => {
    const result = await api<{ error?: string }>(`/api/rees/${reeId}/knowledge/${item.id}`, { method: 'PATCH', json: { enabled: !item.enabled } });
    if (!result.ok) return toast(errorText(t, result.data.error));
    toast(fill(k.done.scope, { n: 1 }));
    await load();
  };

  const n = (value: number) => formatNumber(value, locale);
  const page = data?.items ?? [];
  const onPage = page.filter((item) => selected.has(item.id)).length;
  const pageSelected = page.length > 0 && onPage === page.length;
  const selectedItems = useMemo(() => [...selected.values()], [selected]);
  const select = (items: Item[], checked: boolean) =>
    setSelected((current) => {
      const next = new Map(current);
      for (const item of items) {
        if (checked) next.set(item.id, actionItem(item));
        else next.delete(item.id);
      }
      return next;
    });

  async function selectAllMatching() {
    setSelectingAll(true);
    const params = new URLSearchParams(searchKey);
    params.delete('preview');
    params.set('ids', 'items');
    /* One request, with what the dialogs list and price; the server checks each again on the action. */
    const result = await api<{ items: ActionItem[] }>(`/api/rees/${reeId}/knowledge?${params.toString()}`);
    setSelectingAll(false);
    if (!result.ok) return toast(t.common.errors.generic);
    setSelected((current) => {
      const next = new Map(current);
      for (const item of result.data.items) next.set(item.id, item);
      return next;
    });
  }

  async function saveFolder() {
    if (!folderForm || folderBusy) return;
    setFolderError('');
    setFolderBusy(true);
    const created = !folderForm.id;
    const result = await api<{ folder?: { id: string }; error?: string }>(created ? `/api/rees/${reeId}/folders` : `/api/rees/${reeId}/folders/${folderForm.id}`, {
      method: created ? 'POST' : 'PATCH',
      json: { name: folderForm.name },
    });
    setFolderBusy(false);
    if (!result.ok) return setFolderError(errorText(t, result.data.error));
    setFolderForm(null);
    toast(k.folders.saved);
    if (created && result.data.folder) go({ folder: result.data.folder.id, page: 1, trash: false, status: 'all', q: '', kind: 'all' });
    else await load();
  }

  async function deleteFolder() {
    if (!folderDelete || folderBusy) return;
    setFolderBusy(true);
    const result = await api(`/api/rees/${reeId}/folders/${folderDelete.id}`, { method: 'DELETE' });
    setFolderBusy(false);
    setFolderDelete(null);
    if (!result.ok) return toast(t.common.errors.generic);
    toast(k.folders.deleted);
    if (currentFolder === folderDelete.id) go({ folder: 'unfiled', page: 1 });
    else await load();
  }

  const openFolder = (folder: { id: string | null; name: string }) => {
    setFolderError('');
    setFolderForm(folder);
  };

  const filtered = Boolean(query.q) || query.kind !== 'all' || query.status !== 'all';
  const currentFolder = data?.folder ?? query.folder;
  const folderName = (id: string) => (id === 'all' ? k.folders.all : id === 'unfiled' ? k.folders.unfiled : (data?.folders.find((folder) => folder.id === id)?.name ?? k.folders.all));
  const narrowed = filtered || currentFolder !== 'all';
  const position = query.preview ? neighbors.indexOf(query.preview) : -1;
  const previewItem = data?.items.find((item) => item.id === query.preview);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;

  const scale = (item: Item) =>
    item.kind === 'site'
      ? fill(k.scale.pages, { n: n(item.children) })
      : item.kind === 'github'
        ? fill(k.scale.files, { n: n(item.children) })
        : item.kind === 'audio' && item.duration
          ? clock(item.duration)
          : fill(k.scale.chars, { n: n(item.chars) });

  const menuItem = (icon: IconName, label: string, onClick: () => void, disabled = false) => (
    <button type="button" role="menuitem" className="ui-menu-item" disabled={disabled} onClick={onClick}>
      <Icon name={icon} className="" />
      <span>{label}</span>
    </button>
  );

  const row = (item: Item) => {
    const source = actionItem(item);
    return (
      <li key={item.id} className={`rkn-row${selected.has(item.id) ? ' is-selected' : ''}${item.enabled ? '' : ' is-paused'}${item.status === 'failed' ? ' is-failed' : ''}`}>
        <label className="ui-check rkn-pick">
          <input type="checkbox" aria-label={fill(k.selection.select, { title: item.title })} checked={selected.has(item.id)} onChange={(event) => select([item], event.target.checked)} />
        </label>
        <span className="rkn-kind">
          <Icon name={SOURCE_ICONS[item.kind]} className="" />
        </span>
        <div className="rkn-source">
          <button type="button" className="rkn-name" onClick={() => go({ preview: item.id }, { keepSelection: true })}>
            {highlight(item.title, query.q)}
          </button>
          <p className="rkn-sub">
            <span>{t.common.kinds[item.kind]}</span>
            <span className="rkn-address">{item.source ?? item.fileName ?? k.uploaded}</span>
            {item.folderId && (
              <span className="rkn-folder">
                <Icon name="folder" className="" />
                {folderName(item.folderId)}
              </span>
            )}
          </p>
          {item.status === 'failed' && (
            <p className="rkn-why">
              {failureLabel(t, item.error)}
              {!query.trash && (
                <button type="button" className="ui-link" onClick={() => setDialog({ type: 'confirm', action: 'reprocess', items: [source] })}>
                  {fill(k.retry, { credits: n(reprocessCost(source)) })}
                </button>
              )}
            </p>
          )}
        </div>
        <span className="rkn-state">
          <StatusBadge status={item.status} />
        </span>
        <span className="rkn-use">
          {!query.trash && (
            <Switch aria-label={fill(k.toggleLabel, { title: item.title })} checked={item.enabled} onChange={() => void toggle(item)}>
              {item.enabled ? (item.status === 'ready' ? k.enabledLabel.on : k.enabledLabel.waiting) : k.enabledLabel.off}
            </Switch>
          )}
        </span>
        <span className="rkn-size">
          {scale(item)} · {fill(k.scale.chunks, { n: n(item.chunks) })}
          <small>{formatDateTime(item.updatedAt, locale)}</small>
        </span>
        <Menu label={fill(k.more, { title: item.title })} trigger={<Icon name="dots" className="" />} triggerClassName={iconButton} className="rkn-menu">
          {menuItem('external', k.menu.preview, () => go({ preview: item.id }, { keepSelection: true }))}
          {query.trash ? (
            menuItem('refresh', k.menu.restore, () => setDialog({ type: 'confirm', action: 'restore', items: [source] }))
          ) : (
            <>
              {menuItem('folder', k.menu.move, () => setDialog({ type: 'move', items: [source] }))}
              {menuItem('settings', k.menu.rename, () => setDialog({ type: 'rename', item: source }))}
              {menuItem(item.enabled ? 'pause' : 'play', item.enabled ? k.menu.pause : k.menu.enable, () => void toggle(item))}
              {menuItem('refresh', fill(k.menu.reprocess, { credits: n(reprocessCost(source)) }), () => setDialog({ type: 'confirm', action: 'reprocess', items: [source] }), isBusy(source))}
              {menuItem('trash', k.menu.trash, () => setDialog({ type: 'confirm', action: 'trash', items: [source] }), isBusy(source))}
            </>
          )}
        </Menu>
      </li>
    );
  };

  const folderRow = (id: string, label: string, count: number | undefined, editable: boolean) => (
    <li key={id}>
      <button type="button" className="rkn-folder-button" aria-pressed={currentFolder === id} onClick={() => go({ folder: id, page: 1 })}>
        <Icon name={id === 'all' ? 'layers' : 'folder'} className="" />
        <span>{label}</span>
        <small>{count === undefined ? '–' : n(count)}</small>
      </button>
      {editable && (
        <Menu label={fill(k.folders.manage, { name: label })} trigger={<Icon name="dots" className="" />} triggerClassName={iconButton} className="rkn-folder-menu">
          {menuItem('settings', k.folders.rename, () => openFolder({ id, name: label }))}
          {menuItem('trash', k.folders.delete, () => setFolderDelete({ id, name: label }))}
        </Menu>
      )}
    </li>
  );

  const bulkButton = (icon: IconName, label: string, action: BulkAction | 'move') => (
    <Button small look="white" icon={icon} onClick={() => setDialog(action === 'move' ? { type: 'move', items: selectedItems } : { type: 'confirm', action, items: selectedItems })}>
      {label}
    </Button>
  );

  const groups = [
    { key: 'uploaded', title: more.uploaded, items: page.filter((item) => UPLOADED.includes(item.kind)) },
    { key: 'fetched', title: more.fetched, items: page.filter((item) => !UPLOADED.includes(item.kind)) },
  ].filter((group) => group.items.length);

  return (
    <>
      <header className="rkn-title">
        <div>
          <h1 className="ui-h1">{t.myRees.tabs.knowledge}</h1>
          <p>{k.lede}</p>
        </div>
        <Button look="primary" icon="plus" onClick={() => setAdding(true)}>
          {k.add}
        </Button>
      </header>

      <div className="rkn-layout">
        <nav className="rkn-folders" aria-label={k.folders.nav}>
          <p className="ui-micro">{k.folders.title}</p>
          <ul>
            {folderRow('all', k.folders.all, data?.folderCounts.all, false)}
            {folderRow('unfiled', k.folders.unfiled, data?.folderCounts.unfiled, false)}
            {data?.folders.map((folder) => folderRow(folder.id, folder.name, folder.count, true))}
          </ul>
          <button type="button" className="ui-link rkn-folder-new" onClick={() => openFolder({ id: null, name: '' })}>
            <Icon name="plus" className="" />
            {k.folders.create}
          </button>
          <p className="ui-small rkn-folder-hint">{data && !data.folders.length ? k.folders.empty : k.folders.hint}</p>
        </nav>

        <div className="rkn-main">
          <div className="rkn-chips" role="group" aria-label={k.columns.status}>
            {LIBRARY_TABS.map((tab) => (
              <button key={tab} type="button" className="ui-chip" aria-pressed={!query.trash && query.status === tab} onClick={() => go({ status: tab, trash: false, page: 1 })}>
                {k.tabs[tab]} {data ? n(data.counts[tab]) : '–'}
              </button>
            ))}
            <button type="button" className="ui-chip" aria-pressed={query.trash} onClick={() => go({ trash: !query.trash, status: 'all', page: 1 })}>
              <Icon name="trash" className="" />
              {k.trash} {data ? n(data.counts.trash) : '–'}
            </button>
          </div>

          <form
            className="rkn-filters"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              go({ q: q.trim(), page: 1 });
            }}
          >
            <div className="rkn-search">
              <Icon name="search" className="" />
              <Input round ref={searchRef} name="q" type="search" aria-label={k.searchLabel} aria-keyshortcuts="Meta+K Control+K" value={q} placeholder={k.search} autoComplete="off" onChange={(event) => setQ(event.target.value)} />
            </div>
            <Select aria-label={k.kindLabel} value={query.kind} onChange={(event) => go({ kind: event.target.value, page: 1 })}>
              <option value="all">{k.kindAll}</option>
              {KNOWLEDGE_KIND_LIST.map((kind) => (
                <option key={kind} value={kind}>
                  {t.common.kinds[kind]}
                </option>
              ))}
            </Select>
            <Select aria-label={k.sortLabel} value={query.sort} onChange={(event) => go({ sort: event.target.value, page: 1 })}>
              {LIBRARY_SORTS.map((sort) => (
                <option key={sort} value={sort}>
                  {k.sorts[sort]}
                </option>
              ))}
            </Select>
          </form>

          {data && page.length > 0 && (
            <div className={`rkn-selection${selected.size ? ' is-on' : ''}`}>
              <label className="ui-check">
                <input
                  type="checkbox"
                  checked={pageSelected}
                  ref={(input) => {
                    if (input) input.indeterminate = onPage > 0 && !pageSelected;
                  }}
                  onChange={(event) => select(page, event.target.checked)}
                />
                <span>{k.selection.selectPage}</span>
              </label>
              <span role="status">{selected.size ? fill(k.selection.count, { n: n(selected.size) }) : k.selection.hint}</span>
              {selected.size > 0 && (
                <>
                  <button type="button" className="ui-link" onClick={() => setSelected(new Map())}>
                    {k.selection.clear}
                  </button>
                  <span className="rkn-bulk">
                    {query.trash ? (
                      bulkButton('refresh', k.selection.restore, 'restore')
                    ) : (
                      <>
                        {bulkButton('folder', k.selection.move, 'move')}
                        {bulkButton('refresh', k.selection.reprocess, 'reprocess')}
                        {bulkButton('pause', k.selection.pause, 'pause')}
                        {bulkButton('play', k.selection.enable, 'resume')}
                        {bulkButton('trash', k.selection.trash, 'trash')}
                      </>
                    )}
                  </span>
                </>
              )}
            </div>
          )}
          {data && pageSelected && selected.size < Math.min(data.total, KNOWLEDGE_BATCH_MAX) && (
            <p className="ui-small">
              {k.selection.page}{' '}
              <button type="button" className="ui-link" onClick={() => void selectAllMatching()} disabled={selectingAll}>
                {/* One batch takes at most KNOWLEDGE_BATCH_MAX sources; past that the offer says so. */}
                {data.total > KNOWLEDGE_BATCH_MAX ? fill(k.selection.allCapped, { n: n(KNOWLEDGE_BATCH_MAX), total: n(data.total) }) : fill(k.selection.all, { n: n(data.total) })}
              </button>
            </p>
          )}

          {failed && (
            <StateCard
              error
              icon="info"
              title={more.loadFailed}
              body={data ? more.staleBody : t.common.errors.generic}
              actions={
                <Button icon="refresh" onClick={() => void load()}>
                  {t.common.actions.retry}
                </Button>
              }
            />
          )}
          {!data && !failed && (
            <div className="rkn-loading" aria-busy="true">
              <Loading>{t.common.actions.loading}</Loading>
              <SkeletonCard />
              <SkeletonCard />
            </div>
          )}
          {groups.map((group) => (
            <section key={group.key} className="rkn-group" aria-labelledby={`rkn-${group.key}`}>
              <h2 id={`rkn-${group.key}`} className="ui-h3">
                {group.title}
              </h2>
              <ul>{group.items.map(row)}</ul>
            </section>
          ))}
          {data && page.length === 0 && !failed && (
            <StateCard
              icon={query.trash ? 'trash' : narrowed ? 'search' : 'upload'}
              title={query.trash ? k.trashEmpty : narrowed ? k.emptyTitle : k.firstTitle}
              body={query.trash ? undefined : narrowed ? k.emptyBody : k.firstBody}
              actions={
                query.trash ? (
                  <Button onClick={() => go({ trash: false, page: 1 })}>{k.folders.all}</Button>
                ) : filtered ? (
                  <Button onClick={() => go({ q: '', kind: 'all', status: 'all', page: 1 })}>{k.clearFiltersLong}</Button>
                ) : (
                  <Button look="dark" icon="plus" onClick={() => setAdding(true)}>
                    {k.add}
                  </Button>
                )
              }
            />
          )}

          {data && data.total > 0 && (
            <div className="rkn-foot">
              <span className="ui-small">{fill(t.common.pager.range, { from: n((data.page - 1) * data.size + 1), to: n(Math.min(data.page * data.size, data.total)), total: n(data.total) })}</span>
              <Pagination page={data.page} pages={pages} onPage={(to) => go({ page: to }, { keepSelection: true })} />
              <Select label={t.common.pager.perPage} aria-label={k.rowsLabel} value={query.size} onChange={(event) => go({ size: Number(event.target.value), page: 1 })}>
                {LIST_PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <p className="ui-small">
            {k.note} {k.noteChildren}
          </p>
        </div>
      </div>

      <AddKnowledgeModal
        open={adding}
        reeId={reeId}
        folder={currentFolder !== 'all' && currentFolder !== 'unfiled' ? { id: currentFolder, name: folderName(currentFolder) } : null}
        onClose={() => setAdding(false)}
        onAdded={async () => {
          setAdding(false);
          toast(k.addModal.added);
          await refreshAll();
        }}
        onUnsure={() => void refreshAll()}
      />

      <KnowledgeDialogs
        reeId={reeId}
        dialog={dialog}
        folders={data?.folders}
        onClose={() => setDialog(null)}
        onDone={async (message) => {
          setDialog(null);
          setSelected(new Map());
          toast(message);
          await refreshAll();
        }}
      />

      <Window
        open={Boolean(query.preview)}
        onClose={() => go({ preview: null }, { keepSelection: true })}
        icon={previewItem ? SOURCE_ICONS[previewItem.kind] : 'file'}
        title={previewItem?.title ?? k.preview}
        subtitle={previewItem ? `${t.common.kinds[previewItem.kind]} · ${k.ownerOnly}` : k.ownerOnly}
        footer={
          <>
            <span className="ui-small rkn-position">{position >= 0 && fill(k.page.position, { n: n(position + 1), total: n(neighbors.length) })}</span>
            <Button small look="white" icon="arrowLeft" disabled={position <= 0} onClick={() => go({ preview: neighbors[position - 1] }, { keepSelection: true })}>
              {k.page.previous}
            </Button>
            <Button small look="white" icon="arrow" disabled={position < 0 || position >= neighbors.length - 1} onClick={() => go({ preview: neighbors[position + 1] }, { keepSelection: true })}>
              {k.page.next}
            </Button>
            <Link href={`/rees/${reeId}/knowledge/${query.preview}?${libraryParams({ ...query, preview: null }).toString()}`} className={buttonClass('secondary', { small: true })}>
              {k.openPage}
            </Link>
          </>
        }
      >
        {query.preview && <KnowledgePreview key={query.preview} reeId={reeId} knowledgeId={query.preview} onChanged={() => void refreshAll()} />}
      </Window>

      <Window
        open={Boolean(folderForm)}
        onClose={() => !folderBusy && setFolderForm(null)}
        small
        icon="folder"
        title={folderForm?.id ? k.folders.rename : k.folders.create}
        footer={
          <>
            <Button look="white" disabled={folderBusy} onClick={() => setFolderForm(null)}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" form="rkn-folder-form" look="primary" busy={folderBusy}>
              {k.folders.save}
            </Button>
          </>
        }
      >
        <form
          id="rkn-folder-form"
          onSubmit={(event) => {
            event.preventDefault();
            void saveFolder();
          }}
        >
          <Field id="rkn-folder-name" label={k.folders.nameLabel} error={folderError || undefined}>
            <Input
              id="rkn-folder-name"
              value={folderForm?.name ?? ''}
              maxLength={KNOWLEDGE_FOLDER_NAME_MAX}
              placeholder={k.folders.namePlaceholder}
              required
              autoFocus
              aria-invalid={Boolean(folderError)}
              aria-describedby={folderError ? fieldNote('rkn-folder-name') : undefined}
              onChange={(event) => setFolderForm((current) => (current ? { ...current, name: event.target.value } : current))}
            />
          </Field>
        </form>
      </Window>

      <ConfirmDialog
        open={Boolean(folderDelete)}
        icon="trash"
        danger
        title={fill(k.folders.deleteTitle, { name: folderDelete?.name ?? '' })}
        body={<p>{k.folders.deleteBody}</p>}
        confirmLabel={k.folders.delete}
        busy={folderBusy}
        onClose={() => !folderBusy && setFolderDelete(null)}
        onConfirm={() => void deleteFolder()}
      />
    </>
  );
}
