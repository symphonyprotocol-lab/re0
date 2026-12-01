'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { PREVIEW_CHILDREN_PAGE_SIZE, TRASH_RETENTION_DAYS } from '@/lib/constants';
import { locatorLabel, type Locator } from '@/lib/domain/answer';
import type { KnowledgeActivity, KnowledgeChild, KnowledgeKind } from '@/lib/domain/knowledge';
import { api } from '@/lib/client/upload';
import { latestRequest } from '@/lib/client/latest';
import { useI18n } from '@/i18n/client';
import { fill, formatBytes, formatDateTime, formatNumber } from '@/i18n/format';
import { Icon, type IconName } from '@/components/ui/icons';
import { Tabs } from '@/components/ui/kit/choices';
import { Button, buttonClass, IconButton, Input, Loading, Note, StateCard, Switch } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { SourceAudio, SourcePdf } from '@/components/knowledge/source-file';
import { StatusBadge, failureLabel } from '@/components/knowledge/status-badge';
import { KnowledgeDialogs, reprocessCost, type ActionItem, type Dialog } from '@/components/knowledge/knowledge-dialogs';
import { activityLabel, clock, errorText, highlight } from '@/components/knowledge/shared';

export interface KnowledgeDetail {
  id: string;
  title: string;
  originalTitle: string;
  kind: KnowledgeKind;
  status: string;
  error: string | null;
  enabled: boolean;
  folderId: string | null;
  folderName: string | null;
  source: string | null;
  fileName: string | null;
  fileSize: number | null;
  chars: number;
  content: string | null;
  children: KnowledgeChild[];
  activity: KnowledgeActivity[];
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  chunks: { id: string; ordinal: number; content: string; locator: Locator }[];
  chunkTotal: number;
}

type Tab = 'content' | 'chunks' | 'activity' | 'original';

/** Markdown-ish text as headings and paragraphs, with matches marked (prototype `plain`, `.kp-document`). */
function Document({ title, text, find }: { title?: string; text: string; find: string }) {
  return (
    <article className="rkn-doc">
      {title && <h2>{title}</h2>}
      {text.split('\n').map((line, index) => {
        if (line.startsWith('### ')) return <h4 key={index}>{highlight(line.slice(4), find)}</h4>;
        if (line.startsWith('## ')) return <h3 key={index}>{highlight(line.slice(3), find)}</h3>;
        if (line.startsWith('# ')) return <h2 key={index}>{highlight(line.slice(2), find)}</h2>;
        if (!line.trim()) return <div key={index} className="rkn-gap" />;
        return <p key={index}>{highlight(line, find)}</p>;
      })}
    </article>
  );
}

/** A repository file with line numbers (prototype `.kp-code`). */
function Code({ text, find }: { text: string; find: string }) {
  return (
    <div className="rkn-code">
      {text.split('\n').map((line, index) => (
        <div key={index}>
          <span>{index + 1}</span>
          <code>{highlight(line, find)}</code>
        </div>
      ))}
    </div>
  );
}

/**
 * One source, owner only: "内容预览 / 检索片段 / 处理记录" (and the original
 * PDF or audio), find-in-content with highlighted matches, a website's pages
 * and a repository's files with their own search and 30-per-page directory,
 * an audio transcript whose timestamps seek the player, and the source's
 * details and actions. Polls while the source processes.
 */
export function KnowledgePreview({
  reeId,
  knowledgeId,
  initialTime,
  initialChild,
  onChanged,
  onChildChange,
}: {
  reeId: string;
  knowledgeId: string;
  /** Seconds to start the audio at (a citation's `?t=`). */
  initialTime?: number | null;
  initialChild?: number;
  /** Something about the source changed (renamed, moved, paused, trashed…). */
  onChanged?: () => void;
  onChildChange?: (index: number) => void;
}) {
  const { t, locale } = useI18n();
  const k = t.knowledge;
  const more = t.myRees.knowledge;
  const tabsId = useId();
  const toast = useToast();
  const [detail, setDetail] = useState<KnowledgeDetail | null>(null);
  const [missing, setMissing] = useState(false);
  /* Its last read failed: with nothing to show there is a retry; what is already shown stays. */
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('content');
  const [find, setFind] = useState('');
  const [hit, setHit] = useState(0);
  const [matches, setMatches] = useState(0);
  const [childQ, setChildQ] = useState('');
  const [childPage, setChildPage] = useState(1);
  const [child, setChild] = useState(initialChild ?? 0);
  const [childText, setChildText] = useState<string | null>(null);
  const [childFailed, setChildFailed] = useState(false);
  const [childTry, setChildTry] = useState(0);
  const [activeTime, setActiveTime] = useState<number | null>(initialTime ?? null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const seeded = useRef(false);
  /* A seek asked for before the audio's metadata arrived; applied when it does. */
  const pendingSeek = useRef<number | null>(null);

  /* The 3-second poll and a reload after an action can overlap: only the newest answer lands (review C11). */
  const [detailRequest] = useState(latestRequest);
  const load = useCallback(async () => {
    const current = detailRequest();
    const result = await api<{ knowledge: KnowledgeDetail }>(`/api/rees/${reeId}/knowledge/${knowledgeId}`);
    if (!current()) return;
    setFailed(!result.ok && result.status !== 404);
    if (result.ok) setDetail(result.data.knowledge);
    else if (result.status === 404) setMissing(true);
  }, [reeId, knowledgeId, detailRequest]);

  useEffect(() => {
    setDetail(null);
    setMissing(false);
    setFailed(false);
    setTab('content');
    setFind('');
    setChildQ('');
    setChildPage(1);
    setChild(initialChild ?? 0);
    setChildText(null);
    seeded.current = false;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the source changes
  }, [load]);

  const busy = detail?.status === 'pending' || detail?.status === 'processing';
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [busy, load]);

  const perChild = detail?.kind === 'site' || detail?.kind === 'github';
  useEffect(() => {
    if (!detail || !perChild || detail.status !== 'ready' || detail.children.length === 0) return;
    const index = Math.min(child, detail.children.length - 1);
    setChildText(null);
    setChildFailed(false);
    let live = true;
    void api<{ content: string }>(`/api/rees/${reeId}/knowledge/${knowledgeId}?child=${index}`).then((result) => {
      if (!live) return;
      if (result.ok) setChildText(result.data.content);
      else setChildFailed(true);
    });
    return () => {
      live = false;
    };
  }, [detail, perChild, child, childTry, reeId, knowledgeId]);

  /* Count the marks after each render of the content, and keep the current one in view. */
  useEffect(() => {
    const marks = contentRef.current?.querySelectorAll('mark[data-match]') ?? [];
    setMatches(find ? marks.length : 0);
    marks.forEach((mark, index) => mark.classList.toggle('is-current', index === hit));
  });

  /* A citation's timestamp: once the transcript is there, seek and show the segment. */
  useEffect(() => {
    if (seeded.current || !detail || detail.kind !== 'audio' || initialTime == null) return;
    seeded.current = true;
    const audio = audioRef.current;
    if (audio && audio.readyState >= 1) audio.currentTime = initialTime;
    else pendingSeek.current = initialTime;
    contentRef.current?.querySelector(`[data-time="${segmentAt(detail.children, initialTime)}"]`)?.scrollIntoView({ block: 'center' });
  }, [detail, initialTime]);

  const item: ActionItem | null = detail
    ? { id: detail.id, title: detail.title, kind: detail.kind, status: detail.status, enabled: detail.enabled, folderId: detail.folderId, fileSize: detail.fileSize, chars: detail.chars, deletedAt: detail.deletedAt }
    : null;

  const toggle = async () => {
    if (!detail) return;
    const result = await api<{ knowledge: KnowledgeDetail; error?: string }>(`/api/rees/${reeId}/knowledge/${detail.id}`, { method: 'PATCH', json: { enabled: !detail.enabled } });
    if (!result.ok) return toast(errorText(t, result.data.error));
    setDetail(result.data.knowledge);
    toast(fill(k.done.scope, { n: 1 }));
    onChanged?.();
  };

  const filteredChildren = useMemo(() => {
    if (!detail) return [];
    const needle = childQ.toLowerCase();
    return detail.children.map((entry, index) => ({ ...entry, index })).filter((entry) => !needle || `${entry.label} ${entry.url ?? ''} ${entry.path ?? ''}`.toLowerCase().includes(needle));
  }, [detail, childQ]);

  const n = (value: number) => formatNumber(value, locale);
  const fileUrl = `/api/rees/${reeId}/knowledge/${knowledgeId}/file`;
  const isPdf = detail?.kind === 'document' && /\.pdf$/i.test(detail.fileName ?? '');
  const tabs: Tab[] = ['content', 'chunks', 'activity', ...(isPdf || detail?.kind === 'audio' ? (['original'] as const) : [])];

  if (missing) return <StateCard icon="file" title={k.page.missingTitle} body={k.page.missingBody} />;
  if (!detail && failed) {
    return (
      <StateCard
        error
        icon="info"
        title={more.previewFailed}
        body={t.common.errors.generic}
        actions={
          <Button icon="refresh" onClick={() => void load()}>
            {t.common.actions.retry}
          </Button>
        }
      />
    );
  }
  if (!detail) return <Loading>{t.common.actions.loading}</Loading>;

  let body: ReactNode;
  if (busy && tab !== 'activity') {
    body = <StateCard icon="refresh" title={k.busyTitle} body={k.busyBody} actions={<Loading>{k.busySteps.working}</Loading>} />;
  } else if (detail.status === 'failed' && tab !== 'activity') {
    body = (
      <StateCard
        icon="info"
        title={k.failedTitle}
        body={
          <>
            {failureLabel(t, detail.error)}
            <br />
            {k.failedBody}
          </>
        }
        actions={
          !detail.deletedAt && (
            <Button icon="refresh" onClick={() => item && setDialog({ type: 'confirm', action: 'reprocess', items: [item] })}>
              {fill(k.retry, { credits: n(reprocessCost(item!)) })}
            </Button>
          )
        }
      />
    );
  } else if (tab === 'original') {
    body =
      detail.kind === 'audio' ? (
        <SourceAudio key={fileUrl} src={fileUrl} aria-label={k.audio.player} />
      ) : (
        <SourcePdf src={fileUrl} title={detail.title} />
      );
  } else if (tab === 'chunks') {
    body = (
      <div className="rkn-passages">
        <div className="rkn-intro">
          <h3>{k.chunksTitle}</h3>
          <p>{k.chunksBody}</p>
        </div>
        {detail.chunks.map((chunk) => (
          <article key={chunk.id}>
            <div>
              <span>{fill(k.chunk, { n: String(chunk.ordinal + 1).padStart(3, '0') })}</span>
              <span>{[locatorLabel(chunk.locator, locale), `${n(chunk.content.length)} ${t.common.units.chars}`].filter(Boolean).join(' · ')}</span>
            </div>
            <p>{highlight(chunk.content, find)}</p>
          </article>
        ))}
        {detail.chunkTotal > detail.chunks.length && <p className="ui-small">{fill(k.chunksMore, { shown: n(detail.chunks.length), total: n(detail.chunkTotal) })}</p>}
      </div>
    );
  } else if (tab === 'activity') {
    body = (
      <div className="rkn-activity">
        <h3>{k.activityTitle}</h3>
        {[...detail.activity].reverse().map((entry, index) => (
          <div key={`${entry.at}-${index}`} className={entry.code === 'failed' ? 'is-err' : undefined}>
            <Icon name={entry.code === 'failed' ? 'close' : 'check'} />
            <span>
              <strong>{activityLabel(t, locale, entry)}</strong>
              <small>{formatDateTime(entry.at, locale)}</small>
            </span>
          </div>
        ))}
      </div>
    );
  } else if (perChild) {
    const pages = Math.max(1, Math.ceil(filteredChildren.length / PREVIEW_CHILDREN_PAGE_SIZE));
    const page = Math.min(childPage, pages);
    const selected = detail.children[Math.min(child, detail.children.length - 1)];
    body = (
      <div className="rkn-children">
        <aside>
          <div className="rkn-child-count">
            <Icon name={detail.kind === 'site' ? 'globe' : 'github'} />
            <strong>{fill(detail.kind === 'site' ? k.children.pages : k.children.files, { n: n(detail.children.length) })}</strong>
          </div>
          <div className="rkn-search">
            <Icon name="search" />
            <Input
              type="search"
              round
              aria-label={k.children.findLabel}
              value={childQ}
              placeholder={k.children.find}
              onChange={(event) => {
                setChildQ(event.target.value);
                setChildPage(1);
              }}
            />
          </div>
          <div className="rkn-child-list">
            {filteredChildren.slice((page - 1) * PREVIEW_CHILDREN_PAGE_SIZE, page * PREVIEW_CHILDREN_PAGE_SIZE).map((entry) => (
              <button
                key={entry.index}
                type="button"
                className="rkn-child"
                title={entry.path ?? entry.url ?? entry.label}
                aria-pressed={entry.index === child}
                onClick={() => {
                  setChild(entry.index);
                  setHit(0);
                  onChildChange?.(entry.index);
                }}
              >
                <Icon name={detail.kind === 'site' ? 'file' : 'code'} />
                <span>{highlight(entry.path ?? entry.label, childQ)}</span>
              </button>
            ))}
            {filteredChildren.length === 0 && <p className="ui-small">{k.children.empty}</p>}
          </div>
          {filteredChildren.length > PREVIEW_CHILDREN_PAGE_SIZE && (
            <div className="rkn-child-pages" role="group" aria-label={fill(more.pager, { page: n(page), pages: n(pages) })}>
              <IconButton flat icon="arrowLeft" label={k.children.previous} disabled={page <= 1} onClick={() => setChildPage(page - 1)} />
              <span>
                {n(page)} / {n(pages)}
              </span>
              <IconButton flat icon="arrow" label={k.children.next} disabled={page >= pages} onClick={() => setChildPage(page + 1)} />
            </div>
          )}
        </aside>
        <div className="rkn-child-text">
          {selected && (
            <div className="rkn-address">
              <Icon name={detail.kind === 'site' ? 'globe' : 'code'} />
              {selected.url ? (
                <a href={selected.url} target="_blank" rel="noreferrer noopener">
                  {selected.url}
                </a>
              ) : (
                <span>{selected.path}</span>
              )}
            </div>
          )}
          {childFailed ? (
            <StateCard
              error
              icon="info"
              title={detail.kind === 'site' ? more.childFailed.page : more.childFailed.file}
              body={more.childFailedBody}
              actions={
                <Button icon="refresh" onClick={() => setChildTry((value) => value + 1)}>
                  {t.common.actions.retry}
                </Button>
              }
            />
          ) : childText === null ? (
            <Loading>{t.common.actions.loading}</Loading>
          ) : detail.kind === 'github' ? (
            <Code text={childText} find={find} />
          ) : (
            <Document title={selected?.label} text={childText} find={find} />
          )}
        </div>
      </div>
    );
  } else if (detail.kind === 'audio') {
    const content = detail.content ?? '';
    const current = activeTime === null ? null : segmentAt(detail.children, activeTime);
    body = (
      <div className="rkn-audio">
        <div className="rkn-audio-title">
          <Icon name="audio" />
          <div>
            <strong>{detail.title}</strong>
            <small>
              {clock(detail.children.at(-1)?.end ?? 0)} · {k.audio.transcript}
            </small>
          </div>
        </div>
        <SourceAudio
          key={fileUrl}
          ref={audioRef}
          preload="metadata"
          src={fileUrl}
          aria-label={k.audio.player}
          onTimeUpdate={(event) => setActiveTime(event.currentTarget.currentTime)}
          onLoadedMetadata={(event) => {
            if (pendingSeek.current === null) return;
            event.currentTarget.currentTime = pendingSeek.current;
            pendingSeek.current = null;
          }}
        />
        <div className="rkn-transcript">
          {detail.children.map((segment) => (
            <div key={segment.offset} data-time={segment.time} className={current === segment.time ? 'is-current' : undefined}>
              <button
                type="button"
                className="ui-link"
                aria-label={fill(k.audio.seek, { time: clock(segment.time ?? 0) })}
                onClick={() => {
                  const audio = audioRef.current;
                  if (audio && audio.readyState >= 1) audio.currentTime = segment.time ?? 0;
                  else pendingSeek.current = segment.time ?? 0;
                  void audio?.play().catch(() => undefined);
                  setActiveTime(segment.time ?? 0);
                }}
              >
                {clock(segment.time ?? 0)}
              </button>
              <p>{highlight(content.slice(segment.offset, segment.offset + segment.length), find)}</p>
            </div>
          ))}
        </div>
      </div>
    );
  } else {
    body = (
      <div className="rkn-text">
        {isPdf && (
          <div className="ui-small">
            <Icon name="file" />
            {k.extracted}
          </div>
        )}
        {detail.content ? <Document text={detail.content} find={find} /> : <p className="ui-small">{k.contentEmpty}</p>}
      </div>
    );
  }

  const actionButton = (icon: IconName, label: string, onClick: () => void, disabled = false) => (
    <Button small icon={icon} disabled={disabled} onClick={onClick}>
      {label}
    </Button>
  );
  const facts: [string, ReactNode][] = [
    [k.details.folder, detail.folderName ?? k.folders.unfiled],
    [k.details.type, t.common.kinds[detail.kind]],
    ...(detail.fileName ? [[k.details.fileName, detail.fileName] as [string, ReactNode]] : []),
    ...(detail.fileSize !== null ? [[k.details.fileSize, formatBytes(detail.fileSize)] as [string, ReactNode]] : []),
    [
      k.details.source,
      detail.source ? (
        <a href={detail.source} target="_blank" rel="noreferrer noopener">
          {detail.source}
        </a>
      ) : (
        k.details.sourceUpload
      ),
    ],
    [k.details.saved, `${n(detail.chars)} ${t.common.units.chars}`],
    [k.details.chunks, n(detail.chunkTotal)],
    [k.details.created, formatDateTime(detail.createdAt, locale)],
    [k.details.updated, formatDateTime(detail.updatedAt, locale)],
  ];

  async function copyLink(id: string) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/rees/${reeId}/knowledge/${id}`);
      toast(k.done.linkCopied);
    } catch {
      toast(more.copyFailed);
    }
  }

  return (
    <div className="rkn-preview">
      <div className="rkn-preview-in">
        <section className="rkn-content">
          <div className="rkn-preview-tabs">
            <Tabs id={tabsId} label={k.preview} items={tabs.map((key) => ({ key, label: k.previewTabs[key] }))} value={tab} onChange={setTab} />
          </div>
          <div className="rkn-find">
            <div className="rkn-search">
              <Icon name="search" className="" />
              <Input
                round
                type="search"
                aria-label={k.findLabel}
                value={find}
                placeholder={k.find}
                onChange={(event) => {
                  setFind(event.target.value);
                  setHit(0);
                }}
              />
            </div>
            <span className="ui-small" role="status">
              {find ? fill(k.matches, { count: matches }) : ''}
            </span>
            <IconButton
              flat
              icon="chevronDown"
              label={k.nextMatch}
              disabled={!matches}
              onClick={() => {
                const next = (hit + 1) % matches;
                setHit(next);
                contentRef.current?.querySelectorAll('mark[data-match]')[next]?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
              }}
            />
          </div>
          <div ref={contentRef} id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-${tab}`} className="rkn-panel">
            {body}
          </div>
        </section>
        <aside className="rkn-details" aria-label={k.details.title}>
          <div className="rkn-details-head">
            <h2 className="ui-h3">{k.details.title}</h2>
            <StatusBadge status={detail.status} />
          </div>
          {detail.deletedAt ? (
            <Note tone="warn" icon="trash">
              {fill(k.details.inTrash, { days: Math.max(0, TRASH_RETENTION_DAYS - Math.floor((Date.now() - new Date(detail.deletedAt).getTime()) / 86_400_000)) })}
            </Note>
          ) : (
            <div>
              <Switch aria-label={k.details.scopeToggle} checked={detail.enabled} onChange={() => void toggle()}>
                {k.details.scope}
              </Switch>
              <p className="ui-small">{detail.enabled ? k.details.scopeOn : k.details.scopeOff}</p>
            </div>
          )}
          <dl>
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <div className="rkn-actions">
            {actionButton('copy', k.details.copyLink, () => void copyLink(detail.id))}
            {(detail.kind === 'document' || detail.kind === 'audio') && (
              <a className={buttonClass('secondary', { small: true })} href={`${fileUrl}?download=1`}>
                <Icon name="download" className="" />
                {k.details.downloadOriginal}
              </a>
            )}
            {detail.status === 'ready' && (
              <a className={buttonClass('secondary', { small: true })} href={`/api/rees/${reeId}/knowledge/${detail.id}/text`}>
                <Icon name="text" className="" />
                {k.details.downloadText}
              </a>
            )}
            {detail.deletedAt ? (
              actionButton('refresh', k.menu.restore, () => setDialog({ type: 'confirm', action: 'restore', items: [item!] }))
            ) : (
              <>
                {actionButton('folder', k.menu.move, () => setDialog({ type: 'move', items: [item!] }))}
                {actionButton('settings', k.menu.rename, () => setDialog({ type: 'rename', item: item! }))}
                {actionButton('refresh', k.refresh, () => setDialog({ type: 'confirm', action: 'reprocess', items: [item!] }), busy)}
                {actionButton('trash', k.menu.trash, () => setDialog({ type: 'confirm', action: 'trash', items: [item!] }), busy)}
              </>
            )}
          </div>
          <p className="ui-small">{k.ownerOnly}</p>
        </aside>
      </div>
      <KnowledgeDialogs
        reeId={reeId}
        dialog={dialog}
        onClose={() => setDialog(null)}
        onDone={(message) => {
          setDialog(null);
          toast(message);
          void load();
          onChanged?.();
        }}
      />
    </div>
  );
}

/** The start of the transcript segment playing at `seconds`. */
function segmentAt(children: readonly KnowledgeChild[], seconds: number): number | undefined {
  let found: number | undefined = children[0]?.time;
  for (const segment of children) {
    if ((segment.time ?? 0) <= seconds + 0.25) found = segment.time;
    else break;
  }
  return found;
}

