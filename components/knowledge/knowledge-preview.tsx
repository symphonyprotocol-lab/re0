'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { PREVIEW_CHILDREN_PAGE_SIZE, PREVIEW_CHUNKS_MAX, TRASH_RETENTION_DAYS } from '@/lib/constants';
import { locatorLabel, type Locator } from '@/lib/domain/answer';
import { crawlProgress, documentPages, type KnowledgeActivity, type KnowledgeChild, type KnowledgeKind } from '@/lib/domain/knowledge';
import { api } from '@/lib/client/upload';
import { latestRequest } from '@/lib/client/latest';
import { useI18n } from '@/i18n/client';
import { fill, formatBytes, formatNumber, plural } from '@/i18n/format';
import { Icon, type IconName } from '@/components/ui/icons';
import { Tabs } from '@/components/ui/kit/choices';
import { Button, Note, StateCard, Switch } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { SourceAudio, SourcePdf } from '@/components/knowledge/source-file';
import { StatusBadge, failureLabel } from '@/components/knowledge/status-badge';
import { KnowledgeDialogs, reprocessCost, type ActionItem, type Dialog } from '@/components/knowledge/knowledge-dialogs';
import { activityLabel, clock, emptyChildrenTitle, errorText, highlight, shortWhen } from '@/components/knowledge/shared';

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
function Document({ title, label, text, find }: { title?: string; label?: string; text: string; find: string }) {
  return (
    <article className="rkn-doc">
      {label && <p className="rkn-u">{label}</p>}
      {title && <h3>{title}</h3>}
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
  inBounty = false,
  onChanged,
  onChildChange,
}: {
  reeId: string;
  knowledgeId: string;
  /** Seconds to start the audio at (a citation's `?t=`). */
  initialTime?: number | null;
  initialChild?: number;
  /** The Ree is in a bounty (the trash dialog says so). */
  inBounty?: boolean;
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
    toast(fill(plural(1, k.done.scope), { n: 1 }));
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

  const V = k.pv;
  const skeleton = (
    <div className="rkn-skc rkn-skc-flat" aria-busy="true">
      <i />
      <i />
      <i />
      <span className="ui-sr">{t.common.actions.loading}</span>
    </div>
  );
  if (missing) return <StateCard icon="file" title={k.page.missingTitle} body={k.page.missingBody} />;
  if (!detail) {
    return (
      <div className="rkn-pv-g">
        <section className="rkn-main">
          {failed ? (
            <StateCard
              error
              icon="alert"
              title={more.previewFailed}
              body={t.common.errors.generic}
              actions={
                <Button small look="primary" icon="refresh" onClick={() => void load()}>
                  {t.common.actions.retry}
                </Button>
              }
            />
          ) : (
            skeleton
          )}
        </section>
      </div>
    );
  }

  const uploaded = detail.kind === 'document' || detail.kind === 'audio' || detail.kind === 'text';
  /* Find-in-content is for one text (mock-up: the parsed document's 内容预览 only); a site, a repository and a transcript have their own lists. */
  const findable = tab === 'content' && !perChild && detail.kind !== 'audio' && !busy && detail.status !== 'failed';
  const ext = detail.fileName?.match(/\.([a-z0-9]+)$/i)?.[1]?.toUpperCase();
  /* A document's page count, as the list gives it, over its file (mock-up: 「Russell-1967-notes.pdf · 1 / 18」; a frame cannot say which page is showing). */
  const pages = detail.kind === 'document' ? documentPages(detail.activity) : null;
  /* A website being read: 「处理中 · 32 / 46 页」 and 页面 「32 / 46」. */
  const crawl = detail.kind === 'site' && detail.status === 'processing' ? crawlProgress(detail.activity) : null;

  let body: ReactNode;
  if (detail.deletedAt && tab === 'content' && detail.kind !== 'document' && detail.kind !== 'text') {
    body = (
      <article className="rkn-doc">
        <p className="rkn-u">{detail.source ?? detail.fileName}</p>
        <h3>{detail.title}</h3>
        <p>{V.trashedBody}</p>
      </article>
    );
  } else if (busy && tab !== 'activity') {
    body = <StateCard icon="loader" title={k.busyTitle} body={V.busyBody} />;
  } else if (detail.status === 'failed' && tab !== 'activity') {
    body = (
      <StateCard
        error
        icon="alert"
        title={k.failedTitle}
        body={`${fill(V.reason, { reason: failureLabel(t, detail.error).replace(/[。.]$/, '') })}${locale === 'zh' ? '。' : '. '}${V.returned}`}
        actions={
          !detail.deletedAt && (
            <Button small look="primary" icon="refresh" onClick={() => item && setDialog({ type: 'confirm', action: 'reprocess', items: [item] })}>
              {fill(V.retry, { credits: n(reprocessCost(item!)) })}
            </Button>
          )
        }
      />
    );
  } else if (tab === 'original') {
    body =
      detail.kind === 'audio' ? (
        <SourceAudio key={fileUrl} preload="metadata" src={fileUrl} label={k.audio.player} />
      ) : (
        <div className="rkn-pdfw">
          <div className="rkn-pdf-bar">
            <Icon name="file" className="" />
            <span>
              {detail.fileName}
              {pages !== null && ` · ${fill(plural(pages, k.lib.pages), { n: n(pages) })}`}
            </span>
            <span className="rkn-grow" />
            <a className="ui-link" href={`${fileUrl}?download=1`}>
              <Icon name="arrow" className="" /> {V.acts.downloadOriginal}
            </a>
          </div>
          <SourcePdf src={fileUrl} title={detail.title} />
        </div>
      );
  } else if (tab === 'chunks') {
    body = (
      <>
        <p className="rkn-fine">{k.chunksTitle}</p>
        {detail.chunks.map((chunk) => (
          <article key={chunk.id} className="rkn-doc">
            <p className="rkn-u">{[fill(k.chunk, { n: String(chunk.ordinal + 1).padStart(3, '0') }), locatorLabel(chunk.locator, locale), fill(V.chunkChars, { n: n(chunk.content.length) })].filter(Boolean).join(' · ')}</p>
            <p className="rkn-pre">{chunk.content}</p>
          </article>
        ))}
        <p className="rkn-fine">{fill(V.chunksMax, { n: n(PREVIEW_CHUNKS_MAX) })}</p>
      </>
    );
  } else if (tab === 'activity') {
    body = (
      <div className="rkn-acrows">
        {[...detail.activity].reverse().map((entry, index) => (
          <div key={`${entry.at}-${index}`} className={`rkn-dz${entry.code === 'failed' ? ' is-err' : ''}`}>
            <div>
              <b>{activityLabel(t, locale, entry)}</b>
            </div>
            <span className="rkn-fine">{shortWhen(entry.at, k.lib)}</span>
          </div>
        ))}
      </div>
    );
  } else if (perChild) {
    const pages = Math.max(1, Math.ceil(filteredChildren.length / PREVIEW_CHILDREN_PAGE_SIZE));
    const page = Math.min(childPage, pages);
    const selected = detail.children[Math.min(child, detail.children.length - 1)];
    body = (
      <div className="rkn-site">
        <div className="rkn-dir">
          <label className="rkn-srch">
            <Icon name="search" className="" />
            <span className="ui-sr">{k.children.findLabel}</span>
            <input
              type="search"
              value={childQ}
              placeholder={k.children.find}
              onChange={(event) => {
                setChildQ(event.target.value);
                setChildPage(1);
              }}
            />
          </label>
          <p className="rkn-fine">{fill(plural(detail.children.length, detail.kind === 'site' ? k.children.pages : k.children.files), { n: n(detail.children.length) })}</p>
          {filteredChildren.slice((page - 1) * PREVIEW_CHILDREN_PAGE_SIZE, page * PREVIEW_CHILDREN_PAGE_SIZE).map((entry) => (
            <button
              key={entry.index}
              type="button"
              title={entry.path ?? entry.url ?? entry.label}
              aria-pressed={entry.index === child}
              onClick={() => {
                setChild(entry.index);
                setHit(0);
                onChildChange?.(entry.index);
              }}
            >
              {highlight(childPath(entry), childQ)}
            </button>
          ))}
          {filteredChildren.length === 0 && <p className="rkn-fine">{k.children.empty}</p>}
          {filteredChildren.length > PREVIEW_CHILDREN_PAGE_SIZE && (
            <div className="rkn-pgr" role="group" aria-label={fill(more.pager, { page: n(page), pages: n(pages) })}>
              <button type="button" className="rkn-ib" aria-label={k.children.previous} disabled={page <= 1} onClick={() => setChildPage(page - 1)}>
                <Icon name="arrowLeft" className="" />
              </button>
              <span>
                {n(page)} / {n(pages)}
              </span>
              <button type="button" className="rkn-ib" aria-label={k.children.next} disabled={page >= pages} onClick={() => setChildPage(page + 1)}>
                <Icon name="arrow" className="" />
              </button>
            </div>
          )}
        </div>
        <article className="rkn-doc">
          {childFailed ? (
            <StateCard
              error
              icon="alert"
              title={detail.kind === 'site' ? more.childFailed.page : more.childFailed.file}
              body={more.childFailedBody}
              actions={
                <Button small icon="refresh" onClick={() => setChildTry((value) => value + 1)}>
                  {t.common.actions.retry}
                </Button>
              }
            />
          ) : detail.children.length === 0 ? (
            /* A ready site or repository with nothing in it: nothing is coming, so no skeleton. */
            <StateCard icon="file" title={emptyChildrenTitle(t, detail.kind)} />
          ) : childText === null ? (
            skeleton
          ) : (
            <>
              {selected && (
                <p className="rkn-u">
                  {selected.url ? (
                    <a href={selected.url} target="_blank" rel="noreferrer noopener">
                      {selected.url.replace(/^https?:\/\//, '')}
                    </a>
                  ) : (
                    `${(detail.source ?? '').replace(/^https?:\/\//, '').replace(/\/?$/, '/')}${selected.path ?? ''}`
                  )}
                </p>
              )}
              {detail.kind === 'github' ? <Code text={childText} find={find} /> : <Document title={selected?.label} text={childText} find={find} />}
            </>
          )}
        </article>
      </div>
    );
  } else if (detail.kind === 'audio') {
    const content = detail.content ?? '';
    const current = activeTime === null ? null : segmentAt(detail.children, activeTime);
    body = (
      <div className="rkn-audio">
        <SourceAudio
          key={fileUrl}
          ref={audioRef}
          preload="metadata"
          src={fileUrl}
          label={k.audio.player}
          onTimeUpdate={(event) => setActiveTime(event.currentTarget.currentTime)}
          onLoadedMetadata={(event) => {
            if (pendingSeek.current === null) return;
            event.currentTarget.currentTime = pendingSeek.current;
            pendingSeek.current = null;
          }}
        />
        <p className="rkn-fine">{V.transcriptHint}</p>
        {detail.children.map((segment) => (
          <p key={segment.offset} data-time={segment.time} className={`rkn-seg${current === segment.time ? ' is-on' : ''}`}>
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
            <span>{highlight(content.slice(segment.offset, segment.offset + segment.length), find)}</span>
          </p>
        ))}
      </div>
    );
  } else {
    body = detail.content ? (
      <Document label={fill(V.parsed, { kind: ext ?? t.common.kinds[detail.kind] })} text={detail.content} find={find} />
    ) : (
      <p className="rkn-fine">{k.contentEmpty}</p>
    );
  }

  const site = detail.kind === 'site' || detail.kind === 'github';
  const added = shortWhen(detail.createdAt, k.lib);
  const facts: [string, ReactNode][] =
    detail.kind === 'github' || detail.kind === 'site'
      ? [
          [V.facts.kind, t.common.kinds[detail.kind]],
          [V.facts.source, detail.source ? sourceLink(detail.source) : '—'],
          [detail.kind === 'site' ? V.facts.pages : V.facts.files, crawl ? `${n(crawl.done)} / ${n(crawl.found)}` : n(detail.children.length)],
          ...(detail.kind === 'github' ? [[V.facts.chunks, n(detail.chunkTotal)] as [string, ReactNode]] : []),
          [V.facts.added, added],
        ]
      : detail.kind === 'audio'
        ? [
            [V.facts.kind, t.common.kinds.audio],
            [V.facts.file, detail.fileName ?? '—'],
            [V.facts.size, [detail.fileSize !== null ? formatBytes(detail.fileSize) : '', detail.children.length ? clock(detail.children.at(-1)?.end ?? 0) : ''].filter(Boolean).join(' · ') || '—'],
            [V.facts.added, added],
          ]
        : [
            [V.facts.folder, detail.folderName ?? k.folders.unfiled],
            [V.facts.kind, t.common.kinds[detail.kind]],
            ...(detail.fileName ? [[V.facts.file, detail.fileName] as [string, ReactNode]] : []),
            ...(detail.source ? [[V.facts.source, sourceLink(detail.source)] as [string, ReactNode]] : []),
            ...(detail.fileSize !== null ? [[V.facts.size, formatBytes(detail.fileSize)] as [string, ReactNode]] : []),
            [V.facts.text, fill(V.textChars, { n: n(detail.chars) })],
            [V.facts.chunks, n(detail.chunkTotal)],
            [V.facts.added, uploaded ? fill(V.addedByYou, { date: added }) : added],
            [V.facts.updated, shortWhen(detail.updatedAt, k.lib)],
          ];

  async function copyLink(id: string) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/rees/${reeId}/knowledge/${id}`);
      toast(k.done.linkCopied);
    } catch {
      toast(more.copyFailed);
    }
  }

  const act = (icon: IconName, label: string, onClick?: () => void, disabled = false) => (
    <button type="button" className="rkn-ict" disabled={disabled} onClick={onClick}>
      <Icon name={icon} className="" />
      {label}
    </button>
  );
  const actLink = (icon: IconName, label: string, href: string) => (
    <a className="rkn-ict" href={href}>
      <Icon name={icon} className="" />
      {label}
    </a>
  );

  return (
    <div className="rkn-pv-g">
      <section className="rkn-main">
        <div className="rkn-pv-tabs">
          <Tabs id={tabsId} label={k.preview} items={tabs.map((key) => ({ key, label: k.previewTabs[key] }))} value={tab} onChange={(next) => { setTab(next); setFind(''); setHit(0); }} />
        </div>
        {findable && (
          <div className="rkn-kfind">
            <label className="rkn-srch">
              <Icon name="search" className="" />
              <span className="ui-sr">{k.findLabel}</span>
              <input
                type="search"
                value={find}
                placeholder={k.find}
                onChange={(event) => {
                  setFind(event.target.value);
                  setHit(0);
                }}
              />
            </label>
            <span className="rkn-fine" role="status">
              {find ? fill(plural(matches, k.matches), { count: matches }) : ''}
            </span>
            <button
              type="button"
              className="rkn-ib"
              aria-label={k.nextMatch}
              disabled={!matches}
              onClick={() => {
                const next = (hit + 1) % matches;
                setHit(next);
                contentRef.current?.querySelectorAll('mark[data-match]')[next]?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
              }}
            >
              <Icon name="arrow" className="" />
            </button>
          </div>
        )}
        <div ref={contentRef} id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-${tab}`} className="rkn-panel">
          {body}
        </div>
      </section>
      <aside className="rkn-det" aria-label={k.details.title}>
        <h3>{k.details.title}</h3>
        <StatusBadge status={detail.status} progress={crawl} />
        {detail.deletedAt ? (
          <Note tone="warn" icon="trash">
            {(() => {
              const days = Math.max(0, TRASH_RETENTION_DAYS - Math.floor((Date.now() - new Date(detail.deletedAt).getTime()) / 86_400_000));
              return fill(plural(days, k.details.inTrash), { days });
            })()}
          </Note>
        ) : (
          <Switch className="rkn-use" aria-label={k.details.scopeToggle} checked={detail.enabled} onChange={() => void toggle()}>
            {detail.enabled ? V.useOn : V.useOff}
          </Switch>
        )}
        <dl className="rkn-kv">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="rkn-acts">
          {act('share', V.acts.copyLink, () => void copyLink(detail.id))}
          {(detail.kind === 'document' || detail.kind === 'audio') && actLink('arrow', V.acts.downloadOriginal, `${fileUrl}?download=1`)}
          {detail.status === 'ready' && actLink('file', V.acts.downloadText, `/api/rees/${reeId}/knowledge/${detail.id}/text`)}
          {detail.deletedAt ? (
            act('undo', V.acts.restore, () => setDialog({ type: 'confirm', action: 'restore', items: [item!] }))
          ) : (
            <>
              {act('book', V.acts.move, () => setDialog({ type: 'move', items: [item!], one: true }))}
              {act('pen', V.acts.rename, () => setDialog({ type: 'rename', item: item! }))}
              {act('refresh', fill(V.acts.reprocess, { credits: n(reprocessCost(item!)) }), () => setDialog({ type: 'confirm', action: 'reprocess', items: [item!] }), busy)}
              {act('trash', V.acts.trash, () => setDialog({ type: 'confirm', action: 'trash', items: [item!] }), busy)}
            </>
          )}
        </div>
        <p className="rkn-fine">{V.ownerOnly}</p>
      </aside>
      <KnowledgeDialogs
        reeId={reeId}
        dialog={dialog}
        inBounty={inBounty}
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

/** A child's place in its source: a site page's path, a repository file's path. */
function childPath(entry: KnowledgeChild): string {
  if (entry.path) return entry.path;
  if (entry.url) {
    try {
      return new URL(entry.url).pathname;
    } catch {
      return entry.url;
    }
  }
  return entry.label;
}

function sourceLink(url: string): ReactNode {
  return (
    <a href={url} target="_blank" rel="noreferrer noopener">
      {url.replace(/^https?:\/\//, '')}
    </a>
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

