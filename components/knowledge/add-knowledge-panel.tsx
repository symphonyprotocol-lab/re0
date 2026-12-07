'use client';

import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { addOutcomeOf } from '@/components/ree-create/create';
import { claimHandOver, peekHandOver, type Held } from '@/components/ree-create/first-add';
import { FixLink } from '@/components/knowledge/fix-link';
import { GithubRepositoryPicker, type GithubStatus } from '@/components/knowledge/github-repository-picker';
import { loaded, verifiedDomains, type Loaded } from '@/components/knowledge/loaded';
import { pastedLengths } from '@/components/knowledge/pasted-text';
import { clock, errorText } from '@/components/knowledge/shared';
import { Icon, type IconName } from '@/components/ui/icons';
import { Checkbox, IconButton, Note } from '@/components/ui/kit/parts';
import { UploadRow, UploadRows } from '@/components/ui/kit/upload-rows';
import './add-knowledge-panel.css';
import { useI18n } from '@/i18n/client';
import { fill, formatBytes, formatNumber } from '@/i18n/format';
import { audioFileSeconds } from '@/lib/client/audio';
import { api, uploadToBlob } from '@/lib/client/upload';
import { AUDIO_MAX_SECONDS, KNOWLEDGE_URL_MAX, M4A_MAX_SECONDS, TEXT_SOURCE_LIMITS } from '@/lib/constants';
import { audioFormat, audioProblem, validDocument, validText, type AddKnowledgeKind } from '@/lib/domain/knowledge';
import { parseGithubRepo, parseWebUrl } from '@/lib/domain/sources';

/** The four kinds added by address or by typing, in the mock-up's order. */
const PANES = ['page', 'site', 'github', 'text'] as const;
type Pane = (typeof PANES)[number];
const PANE_ICONS: Record<Pane, IconName> = { page: 'link', site: 'globe', github: 'code', text: 'text' };
const MAX_LINKS = 20;

type Upload = {
  id: number;
  file: File;
  kind: 'document' | 'audio';
  /** held: waiting for its Ree to be made; wait: an audio file waiting for the agreement; up: uploading; add: being registered; ok: added; rej: refused here; fail: refused by the server; unsure: no clear answer. */
  state: 'held' | 'wait' | 'queued' | 'up' | 'add' | 'ok' | 'rej' | 'fail' | 'unsure';
  progress: number;
  error?: { text: string; code?: string };
  /** The uploaded file, kept so "add again" registers without uploading twice is never done: it uploads again. */
  seconds?: number | null;
};

/** What one POST answered: added, refused (with the error), or not known. */
type Sent = { kind: 'done' } | { kind: 'unknown' } | { kind: 'refused'; text: string; code?: string };

/**
 * 加资料 (mock-up v47 `know-add`, the same parts as 新建 Ree step 1): a drop
 * zone that takes several files, the four other kinds, and the files being
 * added. Each file is checked here first (format, size, audio length), then
 * uploaded and added one after another. Adding is charged and no answer does
 * not mean nothing was added: a source whose answer is not known is never
 * sent again by itself; only its 「再添加一次」 does.
 */
export function AddKnowledgePanel({
  reeId,
  folder,
  onAdded,
  onUnsure,
  onClose,
  initialKind,
  bare = false,
  after,
  tip,
  onNeedRee,
  heldRef,
  carry = false,
}: {
  /** Null before the Ree exists (新建 Ree): nothing is sent; what is added waits here and `onNeedRee` is called. */
  reeId: string | null;
  /** Opened inside a folder: new sources land there. */
  folder?: { id: string; name: string } | null;
  /** Something was added; `count` sources this time. */
  onAdded: (count: number) => void;
  /** It may have been added: the page reads its list again. */
  onUnsure: () => void;
  /** Without it there is no close button (a page where the card always shows). */
  onClose?: () => void;
  /** document / audio open the drop zone; the others open their pane. */
  initialKind?: AddKnowledgeKind;
  /** Without its card and heading, inside a card that has them (新建 Ree step 1). */
  bare?: boolean;
  /** Shown after the files being added, before the cost line (新建 Ree's 已加的资料). */
  after?: ReactNode;
  /** A line right above the MCP tip (新建 Ree's rights line); give it `className="rkn-tip"` for the same look. */
  tip?: ReactNode;
  /** Something was added while `reeId` is null: the page asks for a name (first-add.ts). */
  onNeedRee?: () => void;
  /** Kept up to date with what waits for the Ree, for the page to hand over once it is made. */
  heldRef?: MutableRefObject<Held>;
  /** Sends what was picked before this Ree was made (first-add.ts), once. */
  carry?: boolean;
}) {
  const { t, locale } = useI18n();
  const P = t.knowledge.panel;
  const m = t.knowledge.addModal;
  const u = t.myRees.unsure;
  const n = (value: number) => formatNumber(value, locale);
  const [pane, setPane] = useState<Pane | null>(initialKind && (PANES as readonly string[]).includes(initialKind) ? (initialKind as Pane) : null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [consent, setConsent] = useState(false);
  const [dragging, setDragging] = useState(false);
  const nextId = useRef(1);
  const aborts = useRef(new Map<number, AbortController>());
  useEffect(() => {
    const live = aborts.current;
    return () => live.forEach((controller) => controller.abort());
  }, []);

  /* ---- Files ---------------------------------------------------------- */

  const uploadsRef = useRef<Upload[]>([]);
  uploadsRef.current = uploads;
  const patch = (id: number, change: Partial<Upload>) => setUploads((list) => list.map((item) => (item.id === id ? { ...item, ...change } : item)));

  const post = async (body: Record<string, unknown>): Promise<Sent> => {
    const result = await api<{ id?: string; error?: string }>(`/api/rees/${reeId}/knowledge`, { method: 'POST', json: { ...body, folderId: folder?.id ?? null } });
    const outcome = addOutcomeOf(result);
    if (outcome.kind === 'done') return { kind: 'done' };
    if (outcome.kind === 'unknown') return { kind: 'unknown' };
    const code = result.status === 402 ? 'insufficient_credits' : result.data.error;
    return { kind: 'refused', text: errorText(t, code), code };
  };

  /* One file at a time, in the order they came. */
  const queue = useRef(Promise.resolve());
  const send = (item: Upload) => {
    if (!reeId) {
      patch(item.id, { state: 'held', error: undefined });
      onNeedRee?.();
      return;
    }
    patch(item.id, { state: 'queued', error: undefined });
    queue.current = queue.current.then(async () => {
      if (!uploadsRef.current.some((other) => other.id === item.id)) return;
      const controller = new AbortController();
      aborts.current.set(item.id, controller);
      patch(item.id, { state: 'up', progress: 0, error: undefined });
      const uploaded = await uploadToBlob(item.file, { purpose: item.kind, fileName: item.file.name, size: item.file.size }, (percent) => !controller.signal.aborted && patch(item.id, { progress: percent }), controller.signal);
      aborts.current.delete(item.id);
      if (controller.signal.aborted) return;
      if ('error' in uploaded) {
        const code = uploaded.error;
        const text = code === 'rate_limited' ? t.knowledge.uploadRateLimited : code in t.knowledge.errors ? errorText(t, code) : t.reeSetup.messages.upload;
        return patch(item.id, { state: 'fail', error: { text, code } });
      }
      patch(item.id, { state: 'add' });
      const sent = await post({ kind: item.kind, blobPath: uploaded.pathname, fileName: item.file.name, consent: item.kind === 'audio' });
      if (sent.kind === 'done') {
        patch(item.id, { state: 'ok' });
        onAdded(1);
      } else if (sent.kind === 'unknown') {
        patch(item.id, { state: 'unsure' });
        onUnsure();
      } else patch(item.id, { state: 'fail', error: { text: sent.text, code: sent.code } });
    });
  };

  const take = async (files: File[], agreed = consent) => {
    for (const file of files) {
      const kind: 'document' | 'audio' = audioFormat(file.name) ? 'audio' : 'document';
      let problem: 'invalid_document' | 'invalid_audio' | 'm4a_too_long' | 'audio_too_long' | null = kind === 'audio' ? audioProblem(file.name, file.size) : validDocument(file.name, file.size) ? null : 'invalid_document';
      /* Length limits are refused here rather than after the upload: M4A is one call, any audio at most three hours. */
      let seconds: number | null = null;
      if (!problem && kind === 'audio') {
        seconds = await audioFileSeconds(file);
        if (seconds !== null && audioFormat(file.name) === 'm4a' && seconds > M4A_MAX_SECONDS) problem = 'm4a_too_long';
        else if (seconds !== null && seconds > AUDIO_MAX_SECONDS) problem = 'audio_too_long';
      }
      const item: Upload = { id: nextId.current++, file, kind, seconds, progress: 0, state: problem ? 'rej' : kind === 'audio' && !agreed ? 'wait' : 'queued', error: problem ? { text: t.knowledge.errors[problem], code: problem } : undefined };
      setUploads((list) => [...list, item]);
      uploadsRef.current = [...uploadsRef.current, item];
      if (item.state === 'queued') send(item);
    }
  };

  /* The agreement given: the audio waiting for it starts. */
  useEffect(() => {
    if (!consent) return;
    for (const item of uploads) if (item.state === 'wait') send(item);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the agreement is given
  }, [consent]);

  const cancel = (item: Upload) => {
    aborts.current.get(item.id)?.abort();
    aborts.current.delete(item.id);
    setUploads((list) => list.filter((other) => other.id !== item.id));
  };
  const drop = (item: Upload) => setUploads((list) => list.filter((other) => other.id !== item.id));

  /* ---- Addresses and text --------------------------------------------- */

  const [links, setLinks] = useState('');
  const [site, setSite] = useState('');
  const [repo, setRepo] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [paneError, setPaneError] = useState<{ text: string; code?: string } | null>(null);
  const [paneBusy, setPaneBusy] = useState(false);
  /* The last one sent may have been added: what it was, so only 「再添加一次」 sends it again. */
  const [paneUnsure, setPaneUnsure] = useState<{ body: Record<string, unknown>; label: string } | null>(null);
  /* 添加 was pressed before there was a Ree: it is sent once there is one. */
  const [paneHeld, setPaneHeld] = useState(false);
  const [autoSubmit, setAutoSubmit] = useState(false);

  const [githubStatus, setGithubStatus] = useState<GithubStatus>('checking');
  const [githubAccessUrl, setGithubAccessUrl] = useState('');
  useEffect(() => {
    if (pane !== 'github' || githubStatus !== 'checking') return;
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
      () => live && setGithubStatus('unavailable'),
    );
    return () => {
      live = false;
    };
  }, [pane, githubStatus]);

  /* A website needs a verified domain: the owner sees which before starting. */
  const [domains, setDomains] = useState<Loaded<string> | null>(null);
  useEffect(() => {
    if (pane !== 'site' || domains !== null) return;
    let live = true;
    void api<{ items?: { domain: string; status: string }[] }>('/api/domains').then((result) => live && setDomains(verifiedDomains(loaded(result))));
    return () => {
      live = false;
    };
  }, [pane, domains]);
  const siteUrl = parseWebUrl(site);
  const siteHost = siteUrl?.hostname.replace(/^www\./, '') ?? '';
  const siteVerified = Boolean(siteHost && Array.isArray(domains) && domains.some((domain) => siteHost === domain || siteHost.endsWith(`.${domain}`)));

  const choose = (next: Pane | null) => {
    setPane(next);
    setPaneError(null);
    setPaneHeld(false);
  };

  /* No Ree yet: the page asks for a name; nothing is sent. */
  const hold = () => {
    setPaneHeld(true);
    onNeedRee?.();
  };

  /* Sends one body; says whether to go on with the next. */
  const sendOne = async (body: Record<string, unknown>, label: string): Promise<boolean> => {
    const sent = await post(body);
    if (sent.kind === 'done') return true;
    if (sent.kind === 'unknown') {
      setPaneUnsure({ body, label });
      onUnsure();
      return false;
    }
    if (sent.code === 'github_not_connected' && githubStatus === 'connected') setGithubStatus('stale');
    setPaneError({ text: sent.text, code: sent.code });
    return false;
  };

  const submitPane = async () => {
    if (paneBusy || !pane) return;
    setPaneError(null);
    if (pane === 'page') {
      const lines = links.split('\n').map((line) => line.trim()).filter(Boolean);
      if (!lines.length || lines.some((line) => !parseWebUrl(line))) return setPaneError({ text: t.knowledge.errors.invalid_url });
      if (lines.length > MAX_LINKS) return setPaneError({ text: P.linksTooMany });
      if (!reeId) return hold();
      setPaneBusy(true);
      let added = 0;
      for (const line of lines) {
        if (!(await sendOne({ kind: 'page', url: line }, line))) break;
        added += 1;
        /* What was added leaves the box, so a second press sends only the rest. */
        setLinks((current) => current.split('\n').filter((other) => other.trim() !== line).join('\n'));
      }
      setPaneBusy(false);
      if (added) onAdded(added);
      return;
    }
    let body: Record<string, unknown>;
    let label: string;
    if (pane === 'site') {
      if (!siteUrl) return setPaneError({ text: t.knowledge.errors.invalid_url });
      body = { kind: 'site', url: site.trim() };
      label = site.trim();
    } else if (pane === 'github') {
      if (!parseGithubRepo(repo)) return setPaneError({ text: t.knowledge.errors.invalid_github_url });
      body = { kind: 'github', url: repo.trim() };
      label = repo.trim();
    } else {
      if (!validText(title, content)) return setPaneError({ text: t.knowledge.errors.invalid_text });
      body = { kind: 'text', title, content };
      label = title.trim();
    }
    if (!reeId) return hold();
    setPaneBusy(true);
    const ok = await sendOne(body, label);
    setPaneBusy(false);
    if (!ok) return;
    if (pane === 'site') setSite('');
    if (pane === 'github') setRepo('');
    if (pane === 'text') {
      setTitle('');
      setContent('');
    }
    onAdded(1);
  };

  const sendAgain = async () => {
    if (!paneUnsure || paneBusy) return;
    const { body, label } = paneUnsure;
    setPaneUnsure(null);
    setPaneBusy(true);
    const ok = await sendOne(body, label);
    setPaneBusy(false);
    if (ok) onAdded(1);
  };

  /* ---- Before the Ree, and right after it ------------------------------ */

  if (heldRef) {
    heldRef.current = {
      files: uploads.filter((item) => item.state === 'held' || item.state === 'wait' || item.state === 'rej').map((item) => item.file),
      consent,
      pane: paneHeld && pane ? { kind: pane, links, site, repo, title, content } : null,
    };
  }

  /* What was picked before this Ree was made goes on here, once. */
  const [carried] = useState(() => (carry && reeId ? peekHandOver(reeId) : null));
  useEffect(() => {
    if (!carried || !reeId || !claimHandOver(reeId, carried)) return;
    if (carried.consent) setConsent(true);
    if (carried.pane) {
      const { kind, ...values } = carried.pane;
      setLinks(values.links);
      setSite(values.site);
      setRepo(values.repo);
      setTitle(values.title);
      setContent(values.content);
      setPane(kind);
      setAutoSubmit(true);
    }
    void take(carried.files, carried.consent);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only once, on the first load
  }, [carried]);
  /* Sent once the carried values are in the pane. */
  useEffect(() => {
    if (!autoSubmit || !pane) return;
    setAutoSubmit(false);
    void submitPane();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, after the values above are set
  }, [autoSubmit, pane]);

  /* ---- The card ------------------------------------------------------- */

  const lengths = pastedLengths(title, content);
  const kindTabs = (
    <div className="rkn-vis" role="tablist" aria-label={P.other}>
      {PANES.map((key) => (
        <button key={key} type="button" role="tab" aria-selected={pane === key} disabled={paneBusy} onClick={() => choose(key)}>
          <Icon name={PANE_ICONS[key]} className="" />
          {P.kinds[key]}
        </button>
      ))}
    </div>
  );
  const paneButtons = (label: string, disabled = false) => (
    <div className="rkn-row-wrap">
      <button type="submit" className="ui-btn is-primary is-sm" disabled={paneBusy || disabled || Boolean(paneUnsure)}>
        {paneBusy ? <i className="ui-spinner" aria-hidden="true" /> : <Icon name="plus" className="" />}
        {label}
      </button>
      <button type="button" className="ui-btn is-secondary is-sm" disabled={paneBusy} onClick={() => choose(null)}>
        {P.cancelPane}
      </button>
    </div>
  );

  let paneBody: ReactNode = null;
  if (pane === 'page') {
    paneBody = (
      <>
        <div className="ui-field">
          <label className="ui-field-label" htmlFor="rkn-links">
            {P.links}
          </label>
          <textarea id="rkn-links" className="ui-input rkn-mono" rows={3} value={links} placeholder="https://…" aria-describedby="rkn-links-hint" onChange={(event) => setLinks(event.target.value)} />
          <span id="rkn-links-hint" className="ui-field-hint">
            {P.linksHint}
          </span>
        </div>
        {paneButtons(P.linksAdd)}
      </>
    );
  } else if (pane === 'site') {
    paneBody = (
      <>
        <div className="ui-field">
          <label className="ui-field-label" htmlFor="rkn-site">
            {P.site}
          </label>
          <input id="rkn-site" className="ui-input rkn-mono" type="url" inputMode="url" autoComplete="off" maxLength={KNOWLEDGE_URL_MAX} value={site} placeholder="https://…" aria-describedby="rkn-site-hint" onChange={(event) => setSite(event.target.value)} />
          <span id="rkn-site-hint" className="ui-field-hint">
            {P.siteHint}
          </span>
        </div>
        {domains === 'failed' ? (
          <Note tone="warn" icon="shield" role="status">
            {t.myRees.knowledge.domainsFailed}{' '}
            <button type="button" className="ui-link" onClick={() => setDomains(null)}>
              {t.common.actions.retry}
            </button>
          </Note>
        ) : (
          domains !== null &&
          (siteHost && !siteVerified ? (
            <Note tone="warn" icon="shield">
              {fill(P.siteUnverified, { domain: siteHost })} {domains.length ? fill(P.siteVerified, { domains: domains.join(', ') }) : P.siteNone}{' '}
              <Link className="ui-link" href="/settings?tab=connections">
                {m.verify} <Icon name="arrow" className="" />
              </Link>
            </Note>
          ) : (
            <Note tone={siteVerified ? 'ok' : 'info'} icon="shield">
              {domains.length ? fill(P.siteVerified, { domains: domains.join(', ') }) : P.siteNone}{' '}
              <Link className="ui-link" href="/settings?tab=connections">
                {m.verify} <Icon name="arrow" className="" />
              </Link>
            </Note>
          ))
        )}
        <p className="rkn-fine">{P.sitePage}</p>
        {paneButtons(P.siteStart, Boolean(siteHost) && domains !== null && domains !== 'failed' && !siteVerified)}
      </>
    );
  } else if (pane === 'github') {
    paneBody = (
      <>
        <GithubRepositoryPicker url={repo} accessUrl={githubAccessUrl} status={githubStatus} onSelect={setRepo} onRecheck={() => setGithubStatus('checking')} />
        <div className="ui-field">
          <label className="ui-field-label" htmlFor="rkn-repo">
            {P.repo}
          </label>
          <input id="rkn-repo" className="ui-input rkn-mono" type="url" inputMode="url" autoComplete="off" maxLength={KNOWLEDGE_URL_MAX} value={repo} placeholder="https://github.com/owner/repo" onChange={(event) => setRepo(event.target.value)} />
        </div>
        {repo.trim() && !parseGithubRepo(repo) && (
          <Note tone="err" icon="alert" role="alert">
            {t.knowledge.errors.invalid_github_url}
          </Note>
        )}
        {paneButtons(P.repoAdd)}
      </>
    );
  } else if (pane === 'text') {
    paneBody = (
      <>
        <div className="ui-field">
          <label className="ui-field-label" htmlFor="rkn-text-title">
            {P.textTitle}
          </label>
          {/* No `maxLength`: it would cut off what is pasted without a word. Too long, it is said here and nothing is sent. */}
          <input id="rkn-text-title" className="ui-input" autoComplete="off" value={title} placeholder={P.textTitlePlaceholder} aria-invalid={lengths.titleOver} onChange={(event) => setTitle(event.target.value)} />
          {lengths.titleOver && <span className="ui-field-error">{fill(t.reeSetup.fields.counter, { count: n(lengths.title), max: n(TEXT_SOURCE_LIMITS.title) })}</span>}
        </div>
        <div className="ui-field">
          <label className="ui-field-label" htmlFor="rkn-text-body">
            {P.textBody} <small>{fill(P.textCount, { n: n(lengths.content) })}</small>
          </label>
          <textarea id="rkn-text-body" className="ui-input" rows={4} value={content} aria-invalid={lengths.contentOver} aria-describedby="rkn-text-hint" onChange={(event) => setContent(event.target.value)} />
          <span id="rkn-text-hint" className={lengths.contentOver ? 'ui-field-error' : 'ui-field-hint'}>
            {lengths.contentOver ? fill(t.reeSetup.fields.counter, { count: n(lengths.content), max: n(TEXT_SOURCE_LIMITS.content) }) : P.textHint}
          </span>
        </div>
        {paneButtons(P.textAdd)}
      </>
    );
  }

  const status = (item: Upload): ReactNode => {
    if (item.state === 'held') return P.held;
    if (item.state === 'wait') return P.waitingConsent;
    if (item.state === 'queued') return P.queued;
    if (item.state === 'up') return fill(P.uploading, { percent: item.progress });
    if (item.state === 'add') return P.registering;
    if (item.state === 'ok') return P.added;
    if (item.state === 'unsure') return u.title;
    return (
      <>
        {item.error?.text} <FixLink code={item.error?.code} />
      </>
    );
  };
  // Refused before upload (type, size, length): in 新建 Ree (`bare`) their own 没有加进来 list after the queue
  // (mock-up wz `notIn`); on the knowledge page they stay in the queue (mock-up know `add`).
  const working = bare ? uploads.filter((item) => item.state !== 'rej') : uploads;
  const refused = bare ? uploads.filter((item) => item.state === 'rej') : [];

  return (
    <section className={bare ? 'rkn-addc is-bare' : 'rkn-addc'} aria-labelledby={bare ? undefined : 'rkn-add-h'} aria-label={bare ? P.title : undefined}>
      {!bare && (
        <div className="rkn-add-h">
          <h2 id="rkn-add-h">{P.title}</h2>
          {onClose && <IconButton icon="close" flat label={P.close} onClick={onClose} />}
        </div>
      )}
      {folder && <p className="rkn-fine rkn-add-folder">{fill(m.folder, { folder: folder.name })}</p>}

      {pane ? (
        <form
          className="rkn-src-pane"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submitPane();
          }}
        >
          {kindTabs}
          {paneBody}
          {paneHeld && !reeId && (
            <Note tone="info" icon="info" role="status">
              {P.paneHeld}
            </Note>
          )}
          {paneUnsure && (
            <section className="rkn-unsure" role="alert" aria-labelledby="rkn-unsure-title">
              <h3 id="rkn-unsure-title" className="ui-h3">
                {u.title}
              </h3>
              <p>{paneUnsure.label}</p>
              <p className="rkn-fine">{u.body}</p>
              <div className="rkn-unsure-row">
                <button type="button" className="ui-btn is-danger is-sm" disabled={paneBusy} onClick={() => void sendAgain()}>
                  {u.again}
                </button>
                <button type="button" className="ui-btn is-secondary is-sm" disabled={paneBusy} onClick={() => setPaneUnsure(null)}>
                  {u.drop}
                </button>
              </div>
            </section>
          )}
          {paneError && (
            <Note tone="err" icon="alert" role="alert">
              {paneError.text} <FixLink code={paneError.code} />
            </Note>
          )}
        </form>
      ) : (
        <>
          <label
            className={`rkn-drop${dragging ? ' is-over' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void take([...(event.dataTransfer.files ?? [])]);
            }}
          >
            <span className="rkn-dz-ic" aria-hidden="true">
              <Icon name="upload" className="" />
            </span>
            <b>{P.drop}</b>
            <span className="rkn-or">
              {P.or}{' '}
              <span className="ui-btn is-secondary is-sm">
                <Icon name="file" className="" />
                {P.pick}
              </span>
            </span>
            <span className="rkn-fmts">
              <span>
                <b>{P.fmts.docs}</b> {P.fmts.docsLimit}
              </span>
              <span>
                <b>{P.fmts.audio}</b> {P.fmts.audioLimit}
              </span>
              <span>
                <b>{P.fmts.m4a}</b> {P.fmts.m4aLimit}
              </span>
              <span>
                <b>{P.fmts.asr}</b> {P.fmts.asrNote}
              </span>
            </span>
            <input
              type="file"
              multiple
              className="ui-sr"
              accept=".pdf,.docx,.md,.txt,.mp3,.m4a,.wav"
              onChange={(event) => {
                void take([...(event.target.files ?? [])]);
                event.target.value = '';
              }}
            />
          </label>
          <div>
            <p className="rkn-sub-h">{P.other}</p>
            <div className="rkn-kbs">
              {PANES.map((key) => (
                <button key={key} type="button" className="rkn-kb" onClick={() => choose(key)}>
                  <Icon name={PANE_ICONS[key]} className="" />
                  <b>{P.kinds[key]}</b>
                  <small>{P.kindNotes[key]}</small>
                </button>
              ))}
            </div>
          </div>
          {working.length > 0 && (
            <UploadRows title={fill(P.adding, { n: n(working.length) })}>
              {working.map((item) => (
                <UploadRow
                  key={item.id}
                  state={item.state === 'up' ? 'up' : item.state === 'add' || item.state === 'queued' ? 'proc' : item.state === 'ok' ? 'ok' : item.state === 'held' || item.state === 'wait' || item.state === 'rej' ? 'rej' : 'fail'}
                  icon={item.kind === 'audio' ? 'audio' : 'file'}
                  name={item.file.name}
                  size={[formatBytes(item.file.size), item.seconds ? clock(item.seconds) : ''].filter(Boolean).join(' · ')}
                  progress={item.progress}
                  status={status(item)}
                  actions={
                    item.state === 'up' || item.state === 'held' || item.state === 'wait' || item.state === 'queued' ? (
                      <IconButton icon="close" flat label={P.cancel} onClick={() => cancel(item)} />
                    ) : item.state === 'unsure' ? (
                      <>
                        <button type="button" className="ui-up-act" onClick={() => send(item)}>
                          {u.again}
                        </button>
                        <button type="button" className="ui-up-act" onClick={() => drop(item)}>
                          {u.drop}
                        </button>
                      </>
                    ) : item.state === 'rej' ? (
                      <button type="button" className="ui-up-act" onClick={() => drop(item)}>
                        {P.gotIt}
                      </button>
                    ) : item.state === 'fail' ? (
                      <>
                        <button type="button" className="ui-up-act" onClick={() => send(item)}>
                          {t.common.actions.retry}
                        </button>
                        <button type="button" className="ui-up-act" onClick={() => drop(item)}>
                          {P.remove}
                        </button>
                      </>
                    ) : null
                  }
                />
              ))}
            </UploadRows>
          )}
          <Checkbox checked={consent} onChange={(event) => setConsent(event.target.checked)}>
            {P.consent}
          </Checkbox>
        </>
      )}

      {after}
      {refused.length > 0 && (
        <UploadRows tone="rejs" title={fill(P.notIn, { n: n(refused.length) })}>
          {refused.map((item) => (
            <UploadRow
              key={item.id}
              state="rej"
              icon={item.kind === 'audio' ? 'audio' : 'file'}
              name={item.file.name}
              size={formatBytes(item.file.size)}
              status={item.error?.text}
              actions={
                <button type="button" className="ui-up-act" onClick={() => drop(item)}>
                  {P.gotIt}
                </button>
              }
            />
          ))}
        </UploadRows>
      )}
      <div className="rkn-cost">
        <Icon name="coins" className="" />
        <span>{P.cost}</span>
      </div>
      {tip}
      <p className="rkn-tip">
        <Icon name="term" className="" />
        {P.mcpTip}{' '}
        <Link className="ui-link" href="/settings?tab=api">
          {P.mcpGo} <Icon name="arrow" className="" />
        </Link>
      </p>
    </section>
  );
}
