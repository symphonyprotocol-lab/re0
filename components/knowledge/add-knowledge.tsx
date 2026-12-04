'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useEffect, useRef, useState } from 'react';
import { AUDIO_MAX_SECONDS, KNOWLEDGE_URL_MAX, M4A_MAX_SECONDS, TEXT_SOURCE_LIMITS } from '@/lib/constants';
import { holdFor, ADD_KNOWLEDGE_KINDS, audioFormat, audioProblem, validDocument, validText, type AddKnowledgeKind } from '@/lib/domain/knowledge';
import { parseGithubRepo, parseWebUrl } from '@/lib/domain/sources';
import { oneAtATime } from '@/components/content/one-at-a-time';
import { api, uploadToBlob } from '@/lib/client/upload';
import { audioFileSeconds } from '@/lib/client/audio';
import { useI18n } from '@/i18n/client';
import { fill, formatBytes, formatDateTime, formatNumber } from '@/i18n/format';
import { Icon } from '@/components/ui/icons';
import { Dialog } from '@/components/ui/kit/dialog';
import { Segmented } from '@/components/ui/kit/choices';
import { Button, Checkbox, Field, fieldNote, Input, Note, Textarea } from '@/components/ui/kit/parts';
import { addOutcomeOf } from '@/components/ree-create/create';
import { StatusBadge } from '@/components/knowledge/status-badge';
import { loaded, verifiedDomains, type Loaded } from '@/components/knowledge/loaded';
import { pastedLengths } from '@/components/knowledge/pasted-text';
import { GithubRepositoryPicker } from '@/components/knowledge/github-repository-picker';
import { errorText, SOURCE_ICONS } from '@/components/knowledge/shared';

export { AddKnowledgePanel } from '@/components/knowledge/add-knowledge-panel';
export { FixLink } from '@/components/knowledge/fix-link';
import { FixLink } from '@/components/knowledge/fix-link';

type Recent = { id: string; title: string; kind: AddKnowledgeKind; status: string; updatedAt: string };

/** What a new source would reserve, from what the form holds so far (8.2). */
export function estimateFor(kind: AddKnowledgeKind, input: { bytes?: number }): number {
  if (kind === 'audio') return holdFor('audio', input.bytes ?? 0);
  return holdFor(kind);
}

/**
 * "给 Ree 一些知识。" -- the six source choices: documents and audio go
 * straight to Blob and are then submitted, repositories, pages and websites
 * by URL, and pasted text as it is. The estimate is the initial reservation; the real price is
 * settled after processing. Opened inside a folder, the source lands there.
 *
 * No answer does not mean nothing was added, and adding is charged. So after
 * a result that is not known nothing is sent again by itself: what is in the
 * Ree now is read and shown here, and only a button that says what it may do
 * adds it again. Closing the dialog keeps that state.
 */
export function AddKnowledgeModal({
  open,
  reeId,
  folder,
  onClose,
  onAdded,
  onUnsure,
  initialKind,
  initialFiles,
}: {
  open: boolean;
  /** The kind it opens at, whenever it opens. */
  initialKind?: AddKnowledgeKind;
  /** Files dropped or picked elsewhere (新建 Ree step 1): the first is checked and taken as if picked here. */
  initialFiles?: File[];
  reeId: string;
  folder?: { id: string; name: string } | null;
  onClose: () => void;
  onAdded: () => void;
  /** It may have been added: the page reads its list again. */
  onUnsure: () => void;
}) {
  const { t, locale } = useI18n();
  const m = t.knowledge.addModal;
  const u = t.myRees.unsure;
  const [kind, setKind] = useState<AddKnowledgeKind>('document');
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [error, setError] = useState<{ text: string; code?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /* Adding is charged: two presses in the same moment send one request. */
  const [run] = useState(() => oneAtATime());
  /* The knowledge POST is on the wire: it cannot be taken back, so the dialog stays open until it answers. */
  const [registering, setRegistering] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  /* The last add may have worked. `recent`: what the Ree has now, newest first, once it has been read. */
  const [unsure, setUnsure] = useState<{ folder: string | null; recent: Recent[] | null; reading: boolean } | null>(null);
  /* The submission in flight: Cancel, Escape and reset abort it, so nothing is uploaded or registered after. */
  const submission = useRef<AbortController | null>(null);
  useEffect(() => () => submission.current?.abort(), []);
  const [dragging, setDragging] = useState(false);
  /* Bumped by every pick, reset and kind change: an audio length read late is dropped. */
  const picking = useRef(0);
  /* The error sits below the cost note; bring it into view in the scrolling dialog. */
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [error]);
  const unsureRef = useRef<HTMLElement>(null);
  const isUnsure = unsure !== null;
  useEffect(() => {
    if (isUnsure) unsureRef.current?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }, [isUnsure]);
  /* `stale`: connected, but GitHub no longer honours the token (an add came back `github_not_connected`). */
  const [githubStatus, setGithubStatus] = useState<'checking' | 'connected' | 'stale' | 'disconnected' | 'unavailable'>('checking');
  const [githubAccessUrl, setGithubAccessUrl] = useState('');
  useEffect(() => {
    if (!open || kind !== 'github' || githubStatus !== 'checking') return;
    let live = true;
    void api<{ connection?: { login: string } | null; repositoryAccess?: { url: string } }>('/api/auth/github/connect').then(
      (result) => {
        if (!live) return;
        if (!result.ok || result.data.connection === undefined) setGithubStatus('unavailable');
        else {
          setGithubStatus(result.data.connection ? 'connected' : 'disconnected');
          setGithubAccessUrl(result.data.repositoryAccess?.url ?? '/settings?tab=connections');
        }
      },
      () => {
        if (live) setGithubStatus('unavailable');
      },
    );
    return () => {
      live = false;
    };
  }, [open, kind, githubStatus]);

  /* A website needs a verified domain: the owner sees which before submitting (prototype app.js "已验证："). */
  const [domains, setDomains] = useState<Loaded<string> | null>(null);
  useEffect(() => {
    if (!open || kind !== 'site' || domains !== null) return;
    let live = true;
    void api<{ items?: { domain: string; status: string }[] }>('/api/domains').then((result) => {
      if (live) setDomains(verifiedDomains(loaded(result)));
    });
    return () => {
      live = false;
    };
  }, [open, kind, domains]);

  const reset = () => {
    submission.current?.abort();
    submission.current = null;
    picking.current += 1;
    setFile(null);
    setConsent(false);
    setUrl('');
    setTitle('');
    setContent('');
    setError(null);
    setBusy(false);
    setRegistering(false);
    setProgress(null);
    setUnsure(null);
    setGithubStatus('checking');
  };
  const readRecent = async (into: string | null) => {
    setUnsure({ folder: into, recent: null, reading: true });
    const result = await api<{ items?: Recent[] }>(`/api/rees/${reeId}/knowledge?sort=new&size=20`);
    setUnsure({ folder: into, recent: result.ok && result.data.items ? result.data.items.slice(0, 5) : null, reading: false });
    if (result.ok) onUnsure();
  };
  const close = () => {
    if (registering) return;
    /* Kept, with what was entered: opened again, it still says the last add may have worked. */
    if (unsure) {
      submission.current?.abort();
      submission.current = null;
      setBusy(false);
      setProgress(null);
      return onClose();
    }
    reset();
    setDomains(null);
    onClose();
  };
  const choose = (next: AddKnowledgeKind) => {
    if (next !== kind) setGithubStatus('checking');
    picking.current += 1;
    setKind(next);
    setFile(null);
    setError(null);
  };

  /* Opened: at the kind asked for, with a file handed over. */
  useEffect(() => {
    if (!open) return;
    const first = initialFiles?.[0];
    const start = first ? (audioFormat(first.name) ? 'audio' : 'document') : initialKind;
    if (start) {
      setGithubStatus('checking');
      setKind(start);
    }
    if (first) pickAs(start as 'document' | 'audio', first);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it opens
  }, [open]);

  const fileKind = kind === 'document' || kind === 'audio';
  const urlKind = kind === 'github' || kind === 'page' || kind === 'site';
  /* A public repository needs only its URL; the connection adds the picker and private repositories. */
  const githubConnected = kind === 'github' && githubStatus === 'connected';
  const pick = (picked: File | undefined) => (picked ? pickAs(kind as 'document' | 'audio', picked) : undefined);
  async function pickAs(kind: 'document' | 'audio', picked: File) {
    const ticket = ++picking.current;
    let problem: 'invalid_document' | 'invalid_audio' | 'm4a_too_long' | 'audio_too_long' | null =
      kind === 'audio' ? audioProblem(picked.name, picked.size) : validDocument(picked.name, picked.size) ? null : 'invalid_document';
    /* Length limits are refused here rather than after the upload: M4A is one call, any audio at most three hours. */
    if (!problem && kind === 'audio') {
      setFile(null);
      const seconds = await audioFileSeconds(picked);
      if (ticket !== picking.current) return;
      if (seconds !== null && audioFormat(picked.name) === 'm4a' && seconds > M4A_MAX_SECONDS) problem = 'm4a_too_long';
      else if (seconds !== null && seconds > AUDIO_MAX_SECONDS) problem = 'audio_too_long';
    }
    setError(problem ? { text: t.knowledge.errors[problem], code: problem } : null);
    setFile(problem ? null : picked);
  }

  /* Into the folder it was first meant for. A file is uploaded again: two sources must not share one. */
  const send = async () => {
    const into = unsure ? unsure.folder : (folder?.id ?? null);
    setError(null);
    let body: Record<string, unknown>;
    const controller = new AbortController();
    const { signal } = controller;
    if (fileKind) {
      if (!file) return setError({ text: t.knowledge.errors[kind === 'audio' ? 'invalid_audio' : 'invalid_document'] });
      if (kind === 'audio' && !consent) return setError({ text: t.knowledge.errors.consent_required });
      submission.current = controller;
      setBusy(true);
      setProgress(0);
      const uploaded = await uploadToBlob(file, { purpose: kind, fileName: file.name, size: file.size }, (percent) => !signal.aborted && setProgress(percent), signal);
      /* Cancelled while uploading: the dialog was reset already; nothing is registered. */
      if (signal.aborted) return;
      setProgress(null);
      if ('error' in uploaded) {
        setBusy(false);
        const code = uploaded.error;
        /* The upload-token route's own limit, not a source's: `rate_limited` among the processing errors means the latter. */
        if (code === 'rate_limited') return setError({ text: t.knowledge.uploadRateLimited });
        return setError(code in t.knowledge.errors ? { text: errorText(t, code), code } : { text: t.reeSetup.messages.upload });
      }
      body = { kind, blobPath: uploaded.pathname, fileName: file.name, consent };
    } else if (urlKind) {
      const ok = kind === 'github' ? parseGithubRepo(url) : parseWebUrl(url);
      if (!ok) return setError({ text: t.knowledge.errors[kind === 'github' ? 'invalid_github_url' : 'invalid_url'] });
      submission.current = controller;
      setBusy(true);
      body = { kind, url: url.trim() };
    } else {
      if (!validText(title, content)) return setError({ text: t.knowledge.errors.invalid_text });
      submission.current = controller;
      setBusy(true);
      body = { kind, title, content };
    }
    if (signal.aborted) return;
    setRegistering(true);
    const result = await api<{ id?: string; error?: string }>(`/api/rees/${reeId}/knowledge`, { method: 'POST', json: { ...body, folderId: into } });
    if (submission.current === controller) submission.current = null;
    setRegistering(false);
    setBusy(false);
    const outcome = addOutcomeOf(result);
    if (outcome.kind === 'done') {
      reset();
      onAdded();
      return;
    }
    if (outcome.kind === 'unknown') return readRecent(into);
    const code = result.status === 402 ? 'insufficient_credits' : result.data.error;
    if (code === 'github_not_connected' && githubStatus === 'connected') setGithubStatus('stale');
    setError({ text: errorText(t, code), code });
  };

  const estimate = estimateFor(kind, { bytes: file?.size });
  const lengths = pastedLengths(title, content);
  const counter = (count: number, max: number) => fill(t.reeSetup.fields.counter, { count: formatNumber(count, locale), max: formatNumber(max, locale) });

  return (
    <Dialog
      open={open}
      onClose={close}
      icon="plus"
      title={m.title}
      subtitle={folder ? fill(m.folder, { folder: folder.name }) : m.subtitle}
      footer={
        <>
          <Button look="white" onClick={close} disabled={registering}>
            {unsure ? t.common.actions.close : t.common.actions.cancel}
          </Button>
          {unsure ? (
            <Button look="danger" busy={busy || unsure.reading} disabled={!unsure.recent} onClick={() => void run(send)}>
              {progress !== null ? fill(m.uploading, { percent: progress }) : u.again}
            </Button>
          ) : (
            <Button type="submit" form="rkn-add-form" look="primary" busy={busy}>
              {progress !== null ? fill(m.uploading, { percent: progress }) : m.submit}
            </Button>
          )}
        </>
      }
    >
      <form
        id="rkn-add-form"
        className="rkn-add"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!unsure) void run(send);
        }}
      >
        {/* Fixed once something is being sent: what is on the wire would not match what is shown. */}
        <fieldset disabled={busy || unsure !== null}>
          <legend className="ui-sr">{t.myRees.knowledge.kind}</legend>
          <Segmented label={t.myRees.knowledge.kind} items={ADD_KNOWLEDGE_KINDS.map((key) => ({ key, label: t.common.kinds[key], icon: SOURCE_ICONS[key] }))} value={kind} onChange={choose} disabled={busy || unsure !== null} />
          {fileKind && (
            <>
              <label
                className={`rkn-drop${dragging ? ' is-over' : ''}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (!busy && !unsure) setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  if (!busy && !unsure) void pick(event.dataTransfer.files?.[0]);
                }}
              >
                <Icon name={kind === 'audio' ? 'audio' : 'upload'} className="" />
                <b>{file ? file.name : m.drop}</b>
                <small>{file ? formatBytes(file.size) : m.limits[kind]}</small>
                <input
                  type="file"
                  className="ui-sr"
                  accept={kind === 'audio' ? '.mp3,.m4a,.wav' : '.pdf,.docx,.md,.txt'}
                  onChange={(event) => {
                    void pick(event.target.files?.[0]);
                    event.target.value = '';
                  }}
                />
              </label>
              {progress !== null && <progress className="rkn-progress" max={100} value={progress} aria-label={fill(m.uploading, { percent: progress })} />}
              {kind === 'audio' && (
                <Checkbox checked={consent} onChange={(event) => setConsent(event.target.checked)}>
                  {m.consent}
                </Checkbox>
              )}
            </>
          )}

          {kind === 'text' && (
            <>
              {/* No `maxLength`: it would cut off what is pasted without a word. Too long, it is said here and nothing is sent. */}
              <Field id="rkn-text-title" label={m.title_} error={lengths.titleOver ? counter(lengths.title, TEXT_SOURCE_LIMITS.title) : undefined} hint={counter(lengths.title, TEXT_SOURCE_LIMITS.title)}>
                <Input id="rkn-text-title" autoComplete="off" required value={title} placeholder={m.titlePlaceholder} aria-invalid={lengths.titleOver} aria-describedby={fieldNote('rkn-text-title')} onChange={(event) => setTitle(event.target.value)} />
              </Field>
              <Field id="rkn-text-content" label={m.content} error={lengths.contentOver ? counter(lengths.content, TEXT_SOURCE_LIMITS.content) : undefined} hint={counter(lengths.content, TEXT_SOURCE_LIMITS.content)}>
                <Textarea id="rkn-text-content" rows={8} required value={content} placeholder={m.contentPlaceholder} aria-invalid={lengths.contentOver} aria-describedby={fieldNote('rkn-text-content')} onChange={(event) => setContent(event.target.value)} />
              </Field>
            </>
          )}

          {githubConnected && <GithubRepositoryPicker url={url} accessUrl={githubAccessUrl} status="connected" onSelect={setUrl} onRecheck={() => setGithubStatus('checking')} />}
          {urlKind && (
            <Field id="rkn-url" label={m.urlLabel[kind]} hint={m.urlHint[kind]}>
              <Input id="rkn-url" type="url" inputMode="url" maxLength={KNOWLEDGE_URL_MAX} value={url} placeholder={m.urlPlaceholder[kind]} aria-describedby={fieldNote('rkn-url')} onChange={(event) => setUrl(event.target.value)} />
            </Field>
          )}
          {kind === 'github' && (githubStatus === 'disconnected' || githubStatus === 'stale' || githubStatus === 'unavailable') && (
            <Note icon="github">
              <span role="status">{githubStatus === 'unavailable' ? m.githubUnavailable : githubStatus === 'stale' ? m.githubStale : m.githubPrivate}</span>{' '}
              {githubStatus === 'disconnected' && <FixLink code="github_not_connected" />}
              {githubStatus === 'stale' && <Link href="/settings?tab=connections">{t.settings.connections.githubReconnect}</Link>}
              {githubStatus === 'unavailable' && (
                <button type="button" className="ui-link" onClick={() => setGithubStatus('checking')}>
                  {t.common.actions.retry}
                </button>
              )}
            </Note>
          )}
          {kind === 'site' && (
            <Note icon="shield">
              {domains === 'failed' ? (
                <>
                  <span role="status">{t.myRees.knowledge.domainsFailed}</span>{' '}
                  <button type="button" className="ui-link" onClick={() => setDomains(null)}>
                    {t.common.actions.retry}
                  </button>
                </>
              ) : domains === null ? (
                ''
              ) : domains.length ? (
                fill(m.verifiedDomains, { domains: domains.join(', ') })
              ) : (
                m.noVerifiedDomains
              )}{' '}
              <Link href="/settings?tab=connections">{m.verify}</Link>
            </Note>
          )}
        </fieldset>

        <div className="rkn-estimate">
          <span>{m.estimate}</span>
          <strong>{fill(m.estimateValue, { credits: formatNumber(estimate, locale) })}</strong>
        </div>
        <p className="ui-small">{m.note}</p>
        {unsure && (
          <section ref={unsureRef} className="rkn-unsure" role="alert" aria-labelledby="rkn-unsure-title">
            <h3 id="rkn-unsure-title" className="ui-h3">
              {u.title}
            </h3>
            <p>{u.body}</p>
            {unsure.reading ? (
              <p className="ui-small">{u.reading}</p>
            ) : unsure.recent ? (
              <>
                <b>{unsure.recent.length ? u.recent : u.none}</b>
                <ul>
                  {unsure.recent.map((item) => (
                    <li key={item.id}>
                      <span>
                        {item.title}
                        <small>
                          {t.common.kinds[item.kind]} · {formatDateTime(item.updatedAt, locale)}
                        </small>
                      </span>
                      <StatusBadge status={item.status} />
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="ui-small">{u.readFailed}</p>
            )}
            <div className="rkn-unsure-row">
              <Button small look="white" icon="refresh" disabled={busy || unsure.reading} onClick={() => void readRecent(unsure.folder)}>
                {u.read}
              </Button>
              <Button small look="white" disabled={busy || unsure.reading} onClick={reset}>
                {u.drop}
              </Button>
            </div>
          </section>
        )}
        {error && (
          <div ref={errorRef}>
            <Note tone="err" role="alert">
              {error.text} <FixLink code={error.code} />
            </Note>
          </div>
        )}
      </form>
    </Dialog>
  );
}
