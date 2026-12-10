'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AddKnowledgePanel } from '@/components/knowledge/add-knowledge-panel';
import { KnowledgeDialogs, isBusy, reprocessCost, type ActionItem, type BulkAction, type Dialog } from '@/components/knowledge/knowledge-dialogs';
import { LIBRARY_SORTS, LIBRARY_TABS, libraryParams, libraryQuery, type LibraryQuery } from '@/components/knowledge/library-query';
import { clock, errorText, highlight, shortWhen, SOURCE_ICONS } from '@/components/knowledge/shared';
import { failureLabel, StatusBadge } from '@/components/knowledge/status-badge';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { ListPager } from '@/components/ui/kit/list-pager';
import { ConfirmDialog, Dialog as Window } from '@/components/ui/kit/dialog';
import { Menu } from '@/components/ui/kit/menu';
import { PageHead } from '@/components/ui/kit/page';
import { Badge, Button, buttonClass, Field, fieldNote, Input, Note, Select, StateCard, Switch } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatBytes, formatNumber, plural } from '@/i18n/format';
import { latestRequest } from '@/lib/client/latest';
import { api } from '@/lib/client/upload';
import { KNOWLEDGE_BATCH_MAX, KNOWLEDGE_FOLDER_NAME_MAX, LIST_PAGE_SIZES, TRASH_RETENTION_DAYS } from '@/lib/constants';
import { ADD_KNOWLEDGE_KINDS, KNOWLEDGE_KIND_LIST, type AddKnowledgeKind, type KnowledgeKind } from '@/lib/domain/knowledge';
import type { KnowledgeListItem, KnowledgeTab } from '@/lib/services/knowledge';
import type { BountyText } from '@/lib/domain/bounty';
import { textIn } from '@/components/bounties/words';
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

function actionItem(item: Item): ActionItem {
  return { id: item.id, title: item.title, kind: item.kind, status: item.status, enabled: item.enabled, folderId: item.folderId, fileSize: item.fileSize, chars: item.chars, deletedAt: item.deletedAt };
}

/** The address a source shows under its title: the URL without its scheme, or the file and its size. */
function sourceLine(item: Item): string | null {
  if (item.source) return item.source.replace(/^https?:\/\//, '');
  if (item.fileName) return item.fileSize ? `${item.fileName} · ${formatBytes(item.fileSize)}` : item.fileName;
  return null;
}

/**
 * `/rees/[id]/knowledge` (mock-up v47 `know`): folders, status tabs and the
 * trash, search, kind and sort, 参与回答, a selection that spans pages, and
 * batch actions. Every filter is in the address and done by the server;
 * while a source on the page is processing, the list is read again every 3
 * seconds. 加资料 opens the add card above the list (`?add=<kind>` opens it
 * at that kind). A title opens the source's own page.
 */
export function KnowledgeManager({ reeId, initialFolders, bounty = null }: {
  reeId: string;
  initialFolders?: Pick<ListResponse, 'folders' | 'folderCounts'>;
  /** The bounty the Ree is in (§7.2): a banner says how its runs snapshot the knowledge. */
  bounty?: { slug: string; title: BountyText } | null;
}) {
  const { t, locale } = useI18n();
  const k = t.knowledge;
  const L = k.lib;
  const router = useNavigationRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const toast = useToast();
  const query = libraryQuery(search);
  const [data, setData] = useState<ListResponse | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState(query.q);
  const addParam = search.get('add');
  const [adding, setAdding] = useState<AddKnowledgeKind | null>(() => ((ADD_KNOWLEDGE_KINDS as readonly string[]).includes(addParam ?? '') ? (addParam as AddKnowledgeKind) : addParam !== null ? 'document' : null));
  const [selected, setSelected] = useState<Map<string, ActionItem>>(new Map());
  const [selectingAll, setSelectingAll] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [folderForm, setFolderForm] = useState<{ id: string | null; name: string } | null>(null);
  const [folderDelete, setFolderDelete] = useState<{ id: string; name: string } | null>(null);
  const [folderError, setFolderError] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);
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

  /* An old link's `?preview=`: the preview is its own page now. */
  useEffect(() => {
    if (!query.preview) return;
    const rest = libraryParams({ ...libraryQuery(new URLSearchParams(searchKey)), preview: null }).toString();
    router.replace(`/rees/${reeId}/knowledge/${query.preview}${rest ? `?${rest}` : ''}`);
  }, [query.preview, reeId, router, searchKey]);

  /* The poll, a filter change and a refresh after an action can overlap: only the newest answer lands. */
  const [listRequest] = useState(latestRequest);
  const load = useCallback(async () => {
    const current = listRequest();
    const params = new URLSearchParams(searchKey);
    params.delete('preview');
    params.delete('add');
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

  const refreshAll = async () => {
    await load();
    router.refresh();
  };

  const toggle = async (item: Item) => {
    const result = await api<{ error?: string }>(`/api/rees/${reeId}/knowledge/${item.id}`, { method: 'PATCH', json: { enabled: !item.enabled } });
    if (!result.ok) return toast(errorText(t, result.data.error));
    toast(fill(plural(1, k.done.scope), { n: 1 }));
    await load();
  };

  /* 暂停回答 / 恢复回答 act at once, as the mock-up's do; the rest confirm first. */
  const [scoping, setScoping] = useState(false);
  const scope = async (action: 'pause' | 'resume', items: ActionItem[]) => {
    setScoping(true);
    const result = await api<{ error?: string }>(`/api/rees/${reeId}/knowledge/batch`, { method: 'POST', json: { action, ids: items.map((item) => item.id) } });
    setScoping(false);
    if (!result.ok) return toast(errorText(t, result.data.error));
    setSelected(new Map());
    toast(fill(plural(items.length, k.done.scope), { n: formatNumber(items.length, locale) }));
    await refreshAll();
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
    params.delete('add');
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
    if (currentFolder === folderDelete.id) go({ folder: 'all', page: 1 });
    else await load();
  }

  const openFolder = (folder: { id: string | null; name: string }) => {
    setFolderError('');
    setFolderForm(folder);
  };

  /* Until the list answers (or when it fails), the page's own folder counts keep the heading and the folders (mock-up `kn-load`, `kn-err`). */
  const shelf = data ?? initialFolders ?? null;
  const filtered = Boolean(query.q) || query.kind !== 'all' || query.status !== 'all';
  const currentFolder = data?.folder ?? query.folder;
  const folderName = (id: string) => (id === 'all' ? k.folders.all : id === 'unfiled' ? k.folders.unfiled : (shelf?.folders.find((folder) => folder.id === id)?.name ?? k.folders.all));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;
  /* Nothing at all yet, and nothing in the trash: the page is only the first-source card. */
  const firstRun = Boolean(data && data.folderCounts.all === 0 && data.counts.trash === 0 && !query.trash);
  const previewHref = (item: Item) => {
    const rest = libraryParams({ ...query, preview: null }).toString();
    return `/rees/${reeId}/knowledge/${item.id}${rest ? `?${rest}` : ''}`;
  };

  const scale = (item: Item) => {
    if (item.status === 'failed') return '—';
    const size = item.progress ? fill(plural(item.progress.found, L.crawl), { done: n(item.progress.done), found: n(item.progress.found) }) : item.kind === 'site' ? fill(plural(item.children, L.pages), { n: n(item.children) }) : item.kind === 'github' ? fill(plural(item.children, L.files), { n: n(item.children) }) : item.kind === 'audio' && item.duration ? clock(item.duration) : item.pages ? fill(plural(item.pages, L.pages), { n: n(item.pages) }) : fill(plural(item.chars, L.chars), { n: n(item.chars) });
    /* A website still fetching has pages but no passages yet. */
    return item.chunks > 0 || item.kind !== 'site' ? `${size} · ${fill(plural(item.chunks, L.chunks), { n: n(item.chunks) })}` : size;
  };
  const daysLeft = (deletedAt: string) => Math.max(0, TRASH_RETENTION_DAYS - Math.floor((Date.now() - new Date(deletedAt).getTime()) / 86_400_000));

  const menuItem = (label: string, onClick: () => void, disabled = false, danger = false) => (
    <button type="button" role="menuitem" className={`ui-menu-item${danger ? ' rkn-menu-danger' : ''}`} disabled={disabled} onClick={onClick}>
      <span>{label}</span>
    </button>
  );

  const row = (item: Item) => {
    const source = actionItem(item);
    const line = sourceLine(item);
    const trash = query.trash;
    return (
      <li key={item.id} className={`rkn-row${selected.has(item.id) ? ' is-selected' : ''}${item.enabled ? '' : ' is-paused'}${item.status === 'failed' ? ' is-failed' : ''}`}>
        <input type="checkbox" className="rkn-pick" aria-label={fill(k.selection.select, { title: item.title })} checked={selected.has(item.id)} onChange={(event) => select([item], event.target.checked)} />
        <span className="rkn-kind">
          <Icon name={SOURCE_ICONS[item.kind]} className="" />
        </span>
        <div className="rkn-source">
          <Link href={previewHref(item)} className="rkn-name">
            {highlight(item.title, query.q)}
          </Link>
          <p className="rkn-sub">
            <span>{t.common.kinds[item.kind]}</span>
            {line && <span className="rkn-address">{line}</span>}
            {item.folderId && (
              <span className="rkn-fchip">
                <Icon name="book" className="" />
                {folderName(item.folderId)}
              </span>
            )}
          </p>
          {item.status === 'failed' && !trash && (
            <p className="rkn-why">
              {failureLabel(t, item.error)}{' '}
              <button type="button" className="ui-link" onClick={() => setDialog({ type: 'confirm', action: 'reprocess', items: [source] })}>
                <Icon name="refresh" className="" />
                {fill(L.retry, { credits: n(reprocessCost(source)) })}
              </button>
            </p>
          )}
        </div>
        <span className="rkn-state">
          {trash && item.deletedAt ? (
            <Badge icon="trash">{fill(plural(daysLeft(item.deletedAt), L.purge), { days: n(daysLeft(item.deletedAt)) })}</Badge>
          ) : (
            <StatusBadge status={item.status} />
          )}
        </span>
        {trash ? (
          <span className="rkn-use rkn-use-off">—</span>
        ) : (
          <Switch className="rkn-use" title={L.use.label} aria-label={fill(k.toggleLabel, { title: item.title })} checked={item.enabled} onChange={() => void toggle(item)}>
            {item.enabled ? (item.status === 'ready' ? L.use.on : L.use.waiting) : L.use.off}
          </Switch>
        )}
        <span className="rkn-size">
          {scale(item)}
          <small>{shortWhen(item.updatedAt, L)}</small>
        </span>
        <span className="rkn-m">
          {trash ? (
            <button type="button" className="rkn-ict" onClick={() => setDialog({ type: 'confirm', action: 'restore', items: [source] })}>
              <Icon name="refresh" className="" />
              {L.restore}
            </button>
          ) : (
            <Menu label={fill(k.more, { title: item.title })} trigger={<Icon name="dots" className="" />} triggerClassName="ui-icon-btn is-flat" className="rkn-menu">
              {menuItem(k.menu.preview, () => router.push(previewHref(item)))}
              {menuItem(k.menu.move, () => setDialog({ type: 'move', items: [source] }))}
              {menuItem(k.menu.rename, () => setDialog({ type: 'rename', item: source }))}
              {menuItem(item.enabled ? k.menu.pause : k.menu.enable, () => void toggle(item))}
              {menuItem(fill(k.menu.reprocess, { credits: n(reprocessCost(source)) }), () => setDialog({ type: 'confirm', action: 'reprocess', items: [source] }), isBusy(source))}
              {menuItem(k.menu.trash, () => setDialog({ type: 'confirm', action: 'trash', items: [source] }), isBusy(source), true)}
            </Menu>
          )}
        </span>
      </li>
    );
  };

  const folderRow = (id: string, label: string, count: number | undefined, editable: boolean) => (
    <div key={id} className="rkn-fo-r">
      <button type="button" className="rkn-fo" aria-pressed={currentFolder === id} onClick={() => go({ folder: id, page: 1, trash: false })}>
        <Icon name={id === 'all' ? 'grid' : 'book'} className="" />
        <span>{label}</span>
        <small>{count === undefined ? '–' : n(count)}</small>
      </button>
      {editable && (
        <Menu label={fill(k.folders.manage, { name: label })} trigger={<Icon name="dots" className="" />} triggerClassName="rkn-fo-more" className="rkn-folder-menu">
          {menuItem(k.folders.rename, () => openFolder({ id, name: label }))}
          {menuItem(k.folders.delete, () => setFolderDelete({ id, name: label }), false, true)}
        </Menu>
      )}
    </div>
  );

  const bulkButton = (icon: 'book' | 'refresh' | 'undo' | 'stop' | 'play' | 'trash', label: string, action: BulkAction | 'move', danger = false) => (
    <button
      type="button"
      className={`rkn-ict${danger ? ' is-err' : ''}`}
      disabled={scoping}
      onClick={() => (action === 'pause' || action === 'resume' ? void scope(action, selectedItems) : setDialog(action === 'move' ? { type: 'move', items: selectedItems } : { type: 'confirm', action, items: selectedItems }))}
    >
      <Icon name={icon} className="" />
      {label}
    </button>
  );

  // The bin is one plain list (mock-up `trash`): no 你上传的 / 网上抓的 headings.
  const groups = query.trash ? [{ key: 'trash', icon: 'trash' as const, title: '', note: '', items: page }].filter((group) => group.items.length) : [
    { key: 'uploaded', icon: 'upload' as const, title: L.groups.uploaded, note: L.groups.uploadedNote, items: page.filter((item) => UPLOADED.includes(item.kind)) },
    { key: 'fetched', icon: 'globe' as const, title: L.groups.fetched, note: L.groups.fetchedNote, items: page.filter((item) => !UPLOADED.includes(item.kind)) },
  ].filter((group) => group.items.length);

  const emptyCard = (icon: 'search' | 'trash', title: string, body: string | undefined, action: React.ReactNode) => <StateCard icon={icon} title={title} body={body} actions={action} />;

  return (
    <>
      <PageHead
        title={
          <>
            {t.myRees.tabs.knowledge} <span className="rkn-cnt">{shelf ? n(shelf.folderCounts.all) : ''}</span>
          </>
        }
        lede={k.lede}
        aside={
          <Button small look="primary" icon="plus" onClick={() => setAdding((current) => current ?? 'document')}>
            {k.add}
          </Button>
        }
      />

      {bounty && (
        <Note tone="info" icon="trophy">
          {fill(t.myBounties.ree.knowledge, { bounty: textIn(bounty.title, locale) })}{' '}
          <Link className="ui-link" href={`/bounties/${bounty.slug}`}>
            {t.myBounties.ree.view}
            <Icon name="arrow" className="" />
          </Link>
        </Note>
      )}

      {adding && (
        <AddKnowledgePanel
          key={adding}
          reeId={reeId}
          initialKind={adding}
          folder={currentFolder !== 'all' && currentFolder !== 'unfiled' ? { id: currentFolder, name: folderName(currentFolder) } : null}
          onClose={() => setAdding(null)}
          onAdded={async (count) => {
            toast(count > 1 ? fill(k.addModal.addedMany, { n: n(count) }) : k.addModal.added);
            await refreshAll();
          }}
          onUnsure={() => void refreshAll()}
        />
      )}

      {firstRun ? (
        <div className="rkn-first">
          <span className="rkn-first-art" aria-hidden="true">
            <Icon name="upload" className="" />
          </span>
          <h2>{L.firstTitle}</h2>
          <p>{L.firstBody}</p>
          <div className="rkn-row-wrap">
            <Button look="primary" icon="plus" onClick={() => setAdding('document')}>
              {k.add}
            </Button>
            <Link href="/settings?tab=api" className={buttonClass('secondary')}>
              <Icon name="term" className="" />
              {L.mcpAdd}
            </Link>
          </div>
        </div>
      ) : (
        <div className="rkn-g">
          <nav className="rkn-fold" aria-label={k.folders.nav}>
            <p className="rkn-sub-h">{k.folders.title}</p>
            {folderRow('all', k.folders.all, shelf?.folderCounts.all, false)}
            {folderRow('unfiled', k.folders.unfiled, shelf?.folderCounts.unfiled, false)}
            {shelf?.folders.map((folder) => folderRow(folder.id, folder.name, folder.count, true))}
            {shelf && !shelf.folders.length && <p className="rkn-fine">{k.folders.empty}</p>}
            <button type="button" className="rkn-fo rkn-newf" onClick={() => openFolder({ id: null, name: '' })}>
              <Icon name="plus" className="" />
              <span>{k.folders.create}</span>
            </button>
            <p className="rkn-fine rkn-fold-hint">{k.folders.hint}</p>
          </nav>

          <div className="rkn-c">
            {/* Loading or failed: only the skeleton or the error card beside the folders (mock-up `kn-load`, `kn-err`). */}
            {!data ? null : query.trash ? (
              <div className="rkn-tabs2">
                <button type="button" className="ui-chip" onClick={() => go({ trash: false, page: 1 })}>
                  <Icon name="arrowLeft" className="" />
                  {L.trashBack}
                </button>
                <button type="button" className="ui-chip" aria-pressed="true">
                  <Icon name="trash" className="" />
                  {k.trash} <span className="rkn-n">{data ? n(data.counts.trash) : ''}</span>
                </button>
              </div>
            ) : (
              <div className="rkn-tabs2">
                <div className="rkn-cats" role="tablist" aria-label={k.columns.status}>
                  {LIBRARY_TABS.map((tab) => (
                    <button key={tab} type="button" role="tab" className="ui-chip" aria-selected={query.status === tab} onClick={() => go({ status: tab, page: 1 })}>
                      {k.tabs[tab]} <span className="rkn-n">{data ? n(data.counts[tab]) : ''}</span>
                    </button>
                  ))}
                </div>
                <button type="button" className="ui-chip" onClick={() => go({ trash: true, status: 'all', page: 1 })}>
                  <Icon name="trash" className="" />
                  {k.trash} <span className="rkn-n">{data ? n(data.counts.trash) : ''}</span>
                </button>
              </div>
            )}

            {!query.trash && data && (
              <form
                className="rkn-fil"
                role="search"
                onSubmit={(event) => {
                  event.preventDefault();
                  go({ q: q.trim(), page: 1 });
                }}
              >
                <label className="rkn-srch">
                  <Icon name="search" className="" />
                  <span className="ui-sr">{k.searchLabel}</span>
                  <input ref={searchRef} name="q" type="search" aria-keyshortcuts="Meta+K Control+K" value={q} placeholder={k.search} autoComplete="off" onChange={(event) => setQ(event.target.value)} />
                </label>
                <Select label={L.kind} aria-label={k.kindLabel} value={query.kind} onChange={(event) => go({ kind: event.target.value, page: 1 })}>
                  <option value="all">{L.all}</option>
                  {KNOWLEDGE_KIND_LIST.map((kind) => (
                    <option key={kind} value={kind}>
                      {t.common.kinds[kind]}
                    </option>
                  ))}
                </Select>
                <Select label={L.sort} aria-label={k.sortLabel} value={query.sort} onChange={(event) => go({ sort: event.target.value, page: 1 })}>
                  {LIBRARY_SORTS.map((sort) => (
                    <option key={sort} value={sort}>
                      {k.sorts[sort]}
                    </option>
                  ))}
                </Select>
              </form>
            )}

            {!data ? null : query.trash && !selected.size ? (
              <div className="rkn-sel">
                <span>{L.trashNote}</span>
              </div>
            ) : (
              <div className={`rkn-sel${selected.size ? ' is-on' : ''}`}>
                <label className="ui-check">
                  <input
                    type="checkbox"
                    checked={pageSelected}
                    disabled={!page.length}
                    ref={(input) => {
                      if (input) input.indeterminate = onPage > 0 && !pageSelected;
                    }}
                    onChange={(event) => select(page, event.target.checked)}
                  />
                  <span>{k.selection.selectPage}</span>
                </label>
                {selected.size ? (
                  <>
                    <b role="status">{fill(plural(selected.size, k.selection.count), { n: n(selected.size) })}</b>
                    <button type="button" className="ui-link" onClick={() => setSelected(new Map())}>
                      {k.selection.clear}
                    </button>
                    <span className="rkn-grow" />
                    {query.trash ? (
                      bulkButton('undo', k.selection.restore, 'restore')
                    ) : (
                      <>
                        {bulkButton('book', k.selection.move, 'move')}
                        {bulkButton('refresh', k.selection.reprocess, 'reprocess')}
                        {bulkButton('stop', k.selection.pause, 'pause')}
                        {bulkButton('play', k.selection.enable, 'resume')}
                        {bulkButton('trash', k.selection.trash, 'trash', true)}
                      </>
                    )}
                  </>
                ) : (
                  <span>{k.selection.hint}</span>
                )}
              </div>
            )}
            {data && pageSelected && selected.size < Math.min(data.total, KNOWLEDGE_BATCH_MAX) && (
              <p className="rkn-fine">
                {k.selection.page}{' '}
                <button type="button" className="ui-link" onClick={() => void selectAllMatching()} disabled={selectingAll}>
                  {/* One batch takes at most KNOWLEDGE_BATCH_MAX sources; past that the offer says so. */}
                  {data.total > KNOWLEDGE_BATCH_MAX ? fill(k.selection.allCapped, { n: n(KNOWLEDGE_BATCH_MAX), total: n(data.total) }) : fill(k.selection.all, { n: n(data.total) })}
                </button>
              </p>
            )}

            {failed && !data && (
              <StateCard
                error
                icon="alert"
                title={L.loadError}
                body={t.common.errors.generic}
                actions={
                  <Button small look="primary" icon="refresh" onClick={() => void load()}>
                    {t.common.actions.retry}
                  </Button>
                }
              />
            )}
            {failed && data && (
              <Note tone="err" role="alert">
                {t.myRees.knowledge.staleBody}{' '}
                <button type="button" className="ui-link" onClick={() => void load()}>
                  {t.common.actions.retry}
                </button>
              </Note>
            )}
            {!data && !failed && (
              <div className="rkn-loading" aria-busy="true">
                {[0, 1].map((key) => (
                  <div key={key} className="rkn-skc" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </div>
                ))}
                <span className="ui-sr">{t.common.actions.loading}</span>
              </div>
            )}
            {groups.map((group) => (
              <section key={group.key} className="rkn-grp" aria-labelledby={group.title ? `rkn-${group.key}` : undefined} aria-label={group.title ? undefined : k.trash}>
                {group.title && (
                  <h2 id={`rkn-${group.key}`} className={`rkn-sg${group.key === 'uploaded' ? ' is-upl' : ''}`}>
                    <Icon name={group.icon} className="" />
                    <b>
                      {group.title} · {n(group.items.length)}
                    </b>
                    <span>{group.note}</span>
                  </h2>
                )}
                <ul>{group.items.map(row)}</ul>
              </section>
            ))}
            {data && page.length === 0 && !failed &&
              (query.trash
                ? emptyCard('trash', k.trashEmpty, undefined, (
                    <Button small onClick={() => go({ trash: false, page: 1 })}>
                      {L.trashBack}
                    </Button>
                  ))
                : emptyCard('search', L.noMatch, filtered ? L.noMatchBody : k.firstBody, filtered ? (
                    <Button onClick={() => go({ q: '', kind: 'all', status: 'all', page: 1 })}>{k.clearFiltersLong}</Button>
                  ) : (
                    <Button look="primary" icon="plus" onClick={() => setAdding('document')}>
                      {k.add}
                    </Button>
                  )))}

            {/* The bin shows no pager while everything in it fits on one page (mock-up `trash`). */}
            {data && !(query.trash && data.total <= data.size) && (
              <ListPager className="rkn-pg" page={data.page} size={data.size} total={data.total} sizes={LIST_PAGE_SIZES} sizeLabel={k.rowsLabel} onPage={(to) => go({ page: to }, { keepSelection: true })} onSize={(size) => go({ size, page: 1 })} />
            )}
          </div>
        </div>
      )}
      <p className="rkn-fine rkn-foot">{L.foot}</p>

      <KnowledgeDialogs
        reeId={reeId}
        dialog={dialog}
        folders={data?.folders}
        inBounty={Boolean(bounty)}
        onClose={() => setDialog(null)}
        onDone={async (message) => {
          setDialog(null);
          setSelected(new Map());
          toast(message);
          await refreshAll();
        }}
      />

      <Window
        open={Boolean(folderForm)}
        onClose={() => !folderBusy && setFolderForm(null)}
        small
        icon="book"
        title={folderForm?.id ? k.folders.rename : k.folders.create}
        footer={
          <>
            <Button look="secondary" disabled={folderBusy} onClick={() => setFolderForm(null)}>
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
          className="rkn-dlg-form"
          onSubmit={(event) => {
            event.preventDefault();
            void saveFolder();
          }}
        >
          <Field id="rkn-folder-name" label={<>{k.folders.nameLabel} <small>≤ {KNOWLEDGE_FOLDER_NAME_MAX}</small></>}>
            <Input
              id="rkn-folder-name"
              value={folderForm?.name ?? ''}
              maxLength={KNOWLEDGE_FOLDER_NAME_MAX}
              placeholder={k.folders.namePlaceholder}
              required
              data-autofocus=""
              aria-invalid={Boolean(folderError)}
              aria-describedby={folderError ? fieldNote('rkn-folder-name') : undefined}
              onChange={(event) => setFolderForm((current) => (current ? { ...current, name: event.target.value } : current))}
            />
          </Field>
          {folderError && (
            <Note tone="err" icon="alert" role="alert">
              <span id={fieldNote('rkn-folder-name')}>{folderError}</span>
            </Note>
          )}
        </form>
      </Window>

      <ConfirmDialog
        open={Boolean(folderDelete)}
        icon="trash"
        danger
        solid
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
