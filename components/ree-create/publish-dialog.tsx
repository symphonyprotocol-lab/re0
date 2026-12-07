'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { SOURCE_ICONS } from '@/components/knowledge/shared';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { Dialog } from '@/components/ui/kit/dialog';
import { Badge, Button, Checkbox, Note } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatBytes, formatNumber } from '@/i18n/format';
import { api } from '@/lib/client/upload';
import { QUERY_BASE_FEE } from '@/lib/constants';
import {
  blocksSelfTest,
  isOpenSelfTest,
  publishBlockers,
  SELF_TEST_ANSWERABLE,
  SELF_TEST_DAILY_LIMIT,
  SELF_TEST_DECLINE,
  SELF_TEST_GRADING_FEE,
  SELF_TEST_PASS_ANSWERABLE,
  SELF_TEST_QUESTIONS,
  SEED_POSTS,
  type CheckFindings,
  type PublishBlocker,
} from '@/lib/domain/self-test';
import type { CheckSource, DomainGroup, PublishCheck, SelfTestItemView, SelfTestView } from '@/lib/services/publish-check';
import './publish-dialog.css';

/** How often a running self-test is asked after (docs/design/self-test.md §10). */
const POLL_MS = 2_000;

/** What the self-test section shows (§1.2, D12). */
type TestState =
  | { kind: 'loading' }
  | { kind: 'running'; test: SelfTestView }
  | { kind: 'result'; test: SelfTestView }
  | { kind: 'error' }
  | { kind: 'stale' }
  | { kind: 'none' };

type StartProblem = { code: 'insufficient'; fee: number; short: number } | { code: 'daily_limit' } | { code: 'failed' };

type Strings = ReturnType<typeof useI18n>['t']['reeCreate']['check'];

/**
 * 发布前检查 (mock-up `checkDlg`: `check`, `qafail`, `qaforce`): every way a
 * Ree goes from unpublished to published on the web opens this. It reads the
 * check, starts the self-test on its own unless one is running, a result
 * still holds, or only a change to the knowledge clears what stands in the
 * way (D2), follows the run, and publishes with the owner's ticks; the server
 * checks all of it again under its lock. Closing it leaves a running test
 * running: opening it again picks it up.
 */
export function PublishDialog({ open, reeId, name, onClose, onPublished }: {
  open: boolean;
  reeId: string;
  /** The title until the check arrives. */
  name: string;
  onClose: () => void;
  onPublished: () => void;
}) {
  const { t, locale } = useI18n();
  const c = t.reeCreate.check;
  const n = (value: number) => formatNumber(value, locale);
  const [check, setCheck] = useState<PublishCheck | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [live, setLive] = useState<SelfTestView | null>(null);
  const [starting, setStarting] = useState(false);
  const [startProblem, setStartProblem] = useState<StartProblem | null>(null);
  const [restartedStale, setRestartedStale] = useState(false);
  const [uploadsTicked, setUploadsTicked] = useState(false);
  const [domainsTicked, setDomainsTicked] = useState<ReadonlySet<string>>(new Set());
  const [seedPosts, setSeedPosts] = useState(false);
  const [force, setForce] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [trashing, setTrashing] = useState<string | null>(null);
  /* One automatic start for each time it opens: a refused or failed one is not tried again on its own. */
  const [autoTried, setAutoTried] = useState(false);
  const session = useRef(0);

  const load = useCallback(async () => {
    const mine = session.current;
    const answer = await api<PublishCheck & { error?: string }>(`/api/rees/${reeId}/publish-check`);
    if (mine !== session.current) return null;
    if (!answer.ok) {
      setLoadFailed(true);
      return null;
    }
    setLoadFailed(false);
    setCheck(answer.data);
    return answer.data;
  }, [reeId]);

  /* A fresh start each time it opens: the ticks are this publish's own (D4). */
  useEffect(() => {
    if (!open) return;
    session.current += 1;
    setAutoTried(false);
    setCheck(null);
    setLive(null);
    setLoadFailed(false);
    setStartProblem(null);
    setRestartedStale(false);
    setUploadsTicked(false);
    setDomainsTicked(new Set());
    setSeedPosts(false);
    setForce(false);
    setProblem(null);
    void load();
  }, [open, load]);

  const state = testState(check, live);

  const start = useCallback(
    async (again: boolean, fee: number, stale: boolean) => {
      const mine = session.current;
      setStarting(true);
      setStartProblem(null);
      setForce(false);
      const answer = await api<{ error?: string; selfTest?: { id: string; status: string }; balance?: number; needed?: number }>(`/api/rees/${reeId}/self-tests`, { method: 'POST', json: { maxCost: fee, again } });
      if (mine !== session.current) return;
      setStarting(false);
      if (answer.ok && answer.data.selfTest) {
        const status = answer.data.selfTest.status as SelfTestView['status'];
        /* A finished one handed back (it still holds): the check has it. */
        if (!isOpenSelfTest(status)) return void load();
        setRestartedStale(stale);
        setLive({ ...placeholderTest(answer.data.selfTest.id), status });
        return;
      }
      const code = answer.data.error;
      if (code === 'insufficient_credits') setStartProblem({ code: 'insufficient', fee: answer.data.needed ?? fee, short: Math.max(0, (answer.data.needed ?? fee) - (answer.data.balance ?? 0)) });
      else if (code === 'daily_limit') setStartProblem({ code: 'daily_limit' });
      else if (code === 'published') onPublished();
      else if (code === 'blocked' || code === 'fee_changed' || code === 'not_public') void load();
      else setStartProblem({ code: 'failed' });
    },
    [reeId, load, onPublished],
  );

  /* D2: start on its own once the check is in, unless something only a change to the knowledge clears stands in the way. */
  useEffect(() => {
    if (!open || !check || autoTried) return;
    if (state.kind !== 'none' && state.kind !== 'stale') return;
    if (blocksSelfTest(check.findings)) return;
    setAutoTried(true);
    void start(false, check.fee, state.kind === 'stale');
  }, [open, check, autoTried, state.kind, start]);

  /* Follows a running test until it ends, then reads the check again (it holds the finished result and whether it still speaks for the Ree). */
  const runningId = state.kind === 'running' ? state.test.id : undefined;
  useEffect(() => {
    if (!open || !runningId) return;
    const mine = session.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const poll = async () => {
      const answer = await api<{ selfTest?: SelfTestView }>(`/api/rees/${reeId}/self-tests/${runningId}`);
      if (stopped || mine !== session.current) return;
      const test = answer.data.selfTest;
      /* Ended, or gone (the Ree with it): the check says what stands now. Until it reads, keep asking. */
      if ((answer.ok && test && !isOpenSelfTest(test.status)) || answer.status === 404) {
        const fresh = await load();
        if (stopped || mine !== session.current) return;
        if (fresh) return void setLive(null);
      } else if (answer.ok && test) setLive(test);
      timer = setTimeout(() => void poll(), POLL_MS);
    };
    timer = setTimeout(() => void poll(), POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [open, runningId, reeId, load]);

  const findings: CheckFindings | null = check ? { ...check.findings, selfTest: findingOf(state) } : null;
  const blockers = findings ? publishBlockers(findings, { uploads: uploadsTicked, domains: [...domainsTicked] }) : [];
  const blocker = blockers[0];
  const result = state.kind === 'result' ? state.test : null;
  const failed = result?.passed === false;
  const knowledgeBlocked = check ? blocksSelfTest(check.findings) : false;
  const canRerun = !force && (failed || state.kind === 'error');
  /* 开始自测: when it did not start on its own (D2), or a start did not go through. */
  const canStart = (state.kind === 'none' || state.kind === 'stale') && !starting && (autoTried || knowledgeBlocked) && startProblem?.code !== 'daily_limit';
  const busy = publishing || starting;

  async function trash(item: CheckSource) {
    setTrashing(item.id);
    setProblem(null);
    const answer = await api(`/api/rees/${reeId}/knowledge/${item.id}`, { method: 'DELETE' });
    setTrashing(null);
    if (!answer.ok) setProblem(c.trashFailed);
    await load();
  }

  async function publish() {
    if (!result) return;
    const mine = session.current;
    setPublishing(true);
    setProblem(null);
    const answer = await api<{ error?: string; ree?: { isPublished?: boolean } }>(`/api/rees/${reeId}/publication`, {
      method: 'POST',
      /* The uploads by id, as listed: the tick vouches for these and no others. */
      json: { isPublished: true, selfTestId: result.id, rights: { uploads: uploadsTicked && check ? check.uploads.flatMap((group) => group.items.map((item) => item.id)) : [], domains: [...domainsTicked] }, force: failed && force, seedPosts },
    });
    if (mine !== session.current) return;
    setPublishing(false);
    if (answer.ok && answer.data.ree?.isPublished) return onPublished();
    const p = t.rees.publication;
    const code = answer.data.error;
    setProblem(code === 'not_public' ? p.notPublic : code === 'moderated' ? p.moderated : code === 'not_found' ? t.reeCreate.after.gone : answer.status >= 400 && answer.status < 500 ? c.changed : t.reeCreate.after.publishUnknown);
    setForce(false);
    await load();
  }

  const close = () => !publishing && onClose();
  const title = fill(c.title, { name: check?.ree.name ?? name });
  const subtitle = check ? fill(c.lede, { fee: n(check.ree.queryFee) }) : undefined;

  const primary = failed && !force ? (
    <Button look="danger" disabled={Boolean(blocker) || busy} onClick={() => setForce(true)}>
      {c.publishAnyway}
    </Button>
  ) : failed && force ? (
    <Button look="danger" className="is-solid" disabled={Boolean(blocker) || starting} busy={publishing} onClick={() => void publish()}>
      {publishing ? c.publishing : c.publishForce}
    </Button>
  ) : (
    <Button look="primary" icon="globe" disabled={Boolean(blocker) || !result || starting} busy={publishing} onClick={() => void publish()}>
      {publishing ? c.publishing : c.publish}
    </Button>
  );

  return (
    <Dialog
      open={open}
      onClose={close}
      icon="globe"
      title={title}
      subtitle={subtitle}
      footer={
        <>
          {/* Always there, so a tick that changes what stands in the way is read out. */}
          <span className={check && blocker ? 'pubck-blk' : 'ui-sr'} role="status">
            {check && blocker && (
              <>
                <Icon name="alert" className="" />
                {blockerText(c, blocker, n)}
              </>
            )}
          </span>
          {check && canRerun && (
            <Button look="secondary" icon="refresh" disabled={busy} onClick={() => void start(true, check.fee, false)}>
              {c.rerun}
            </Button>
          )}
          {check && canStart && (
            <Button look="secondary" icon="refresh" disabled={busy} onClick={() => void start(false, check.fee, state.kind === 'stale')}>
              {c.start}
            </Button>
          )}
          <span className="pubck-sp" />
          <Button look="secondary" data-autofocus="" disabled={publishing} onClick={close}>
            {c.notNow}
          </Button>
          {check && primary}
        </>
      }
    >
      {!check ? (
        loadFailed ? (
          <Note tone="err" role="alert">
            {c.loadFailed}{' '}
            <button type="button" className="ui-link" onClick={() => void load()}>
              {c.retry}
            </button>
          </Note>
        ) : (
          <p className="pubck-loading" role="status">
            <i className="ui-spinner" aria-hidden="true" />
            {c.loading}
          </p>
        )
      ) : (
        <div className="pubck">
          <Sources check={check} c={c} n={n} uploadsTicked={uploadsTicked} onUploads={setUploadsTicked} domainsTicked={domainsTicked} onDomain={(domain, on) => setDomainsTicked((now) => toggled(now, domain, on))} trashing={trashing} onTrash={(item) => void trash(item)} locked={publishing} />
          <section>
            <h3>
              {c.selfTest}
              <small>{[testLabel(state, check), c.selfTestWhen].filter(Boolean).join(' · ')}</small>
            </h3>
            <SelfTestSection state={state} c={c} n={n} check={check} restartedStale={restartedStale} startProblem={startProblem} knowledgeBlocked={knowledgeBlocked} starting={starting} />
            {/* Always there, so the progress and the outcome are read out as they change. */}
            <p className="ui-sr" role="status">
              {announcement(state, starting, c, n)}
            </p>
            {failed && !force && <p className="pubck-note">{fill(c.retestNote, { fee: n(check.fee) })}</p>}
          </section>
          <section>
            <Readiness check={check} c={c} n={n} />
          </section>
          {check.readiness.sampleQuestions >= SEED_POSTS && (
            <section>
              <Checkbox
                checked={seedPosts}
                disabled={publishing}
                onChange={(event) => setSeedPosts(event.target.checked)}
                note={check.seedPosts.dailyLimit === null ? fill(c.seedNoteNoLimit, { max: n(check.seedPosts.maxCredits) }) : fill(c.seedNote, { limit: n(check.seedPosts.dailyLimit), max: n(check.seedPosts.maxCredits) })}
              >
                {c.seed}
              </Checkbox>
            </section>
          )}
          {failed && force && result && (
            <Note tone="err" icon="alert" role="alert">
              <b>{c.forceTitle}</b>
              {locale === 'en' && ' '}
              {fill(c.forceBody, { failed: fill(result.items.filter((item) => item.passed === false).length === 1 ? c.forceCount.one : c.forceCount.other, { count: n(result.items.filter((item) => item.passed === false).length) }), list: failedList(c, result.items, n) })}
            </Note>
          )}
          {loadFailed && (
            <Note tone="err" role="alert">
              {c.loadFailed}{' '}
              <button type="button" className="ui-link" onClick={() => void load()}>
                {c.retry}
              </button>
            </Note>
          )}
          {problem && (
            <Note tone="err" role="alert">
              {problem}
            </Note>
          )}
        </div>
      )}
    </Dialog>
  );
}

/* ---- State ---- */

/** The test the section is about: one running, a result that still holds, an error, a result the knowledge has moved past, or none. */
function testState(check: PublishCheck | null, live: SelfTestView | null): TestState {
  if (live && isOpenSelfTest(live.status)) return { kind: 'running', test: live };
  if (!check) return { kind: 'loading' };
  const latest = check.selfTest;
  if (latest && isOpenSelfTest(latest.status)) return { kind: 'running', test: latest };
  const resting = check.usableSelfTest ?? latest;
  const finished = resting && (resting.status === 'passed' || resting.status === 'failed') ? resting : null;
  if (finished && finished.validity === 'valid') return { kind: 'result', test: finished };
  if (latest?.status === 'error') return { kind: 'error' };
  if (finished) return { kind: 'stale' };
  return { kind: 'none' };
}

/** What a screen reader hears of the self-test: its progress, then how it ended. */
function announcement(state: TestState, starting: boolean, c: Strings, n: (value: number) => string): string {
  if (state.kind === 'running' || state.kind === 'loading' || starting) {
    const items = state.kind === 'running' ? state.test.items : [];
    const total = items.length || SELF_TEST_QUESTIONS;
    return fill(c.running, { n: n(Math.min(total, answeredCount(items) + 1)), total: n(total) });
  }
  if (state.kind === 'result') return `${n((state.test.answerPassed ?? 0) + (state.test.declinePassed ?? 0))} / ${n(state.test.items.length)} · ${state.test.passed ? c.passed : c.failed}`;
  if (state.kind === 'error') return c.error;
  return '';
}

/** Questions the Ree has answered (or declined) so far. */
function answeredCount(items: readonly SelfTestItemView[]): number {
  return items.filter((item) => item.passed !== null || item.state === 'answered' || item.state === 'no_answer' || item.state === 'declined').length;
}

function findingOf(state: TestState): CheckFindings['selfTest'] {
  if (state.kind === 'running' || state.kind === 'loading') return 'running';
  if (state.kind === 'result') return state.test.passed ? 'passed' : 'failed';
  if (state.kind === 'stale') return 'stale';
  return 'none';
}

/** A run just started, until its first poll answers. */
function placeholderTest(id: string): SelfTestView {
  return { id, label: '', status: 'queued', errorCode: null, passed: null, answerPassed: null, declinePassed: null, feeCredits: 0, validity: 'unfinished', createdAt: '', finishedAt: null, items: [] };
}

function testLabel(state: TestState, check: PublishCheck): string | null {
  if (state.kind === 'result') return state.test.label;
  if (state.kind === 'running') return state.test.label || null;
  return check.selfTest?.label ?? null;
}

function toggled(set: ReadonlySet<string>, value: string, on: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (on) next.add(value);
  else next.delete(value);
  return next;
}

function blockerText(c: Strings, blocker: PublishBlocker, n: (value: number) => string): string {
  if (blocker.code === 'attribution_missing') return fill(c.blockers.attribution_missing, { names: blocker.names.join(c.listJoin) });
  if (blocker.code === 'sources_processing') return fill(c.blockers.sources_processing, { count: n(blocker.count) });
  return c.blockers[blocker.code];
}

/** 「一题引用对不上，一题答了知识外的问题」: the failed questions, by how they failed. */
function failedList(c: Strings, items: readonly SelfTestItemView[], n: (value: number) => string): string {
  const counts = { noAnswer: 0, citation: 0, beyond: 0, declined: 0 };
  for (const item of items) {
    if (item.passed !== false) continue;
    if (item.kind === 'decline') counts.declined += 1;
    else if (item.checks.answered === false) counts.noAnswer += 1;
    else if (item.checks.citationsMatch === false) counts.citation += 1;
    else counts.beyond += 1;
  }
  const parts = (Object.keys(counts) as (keyof typeof counts)[]).filter((key) => counts[key] > 0).map((key) => (counts[key] === 1 ? fill(c.failedAs[key], { n: c.one }) : fill(c.failedAsMany[key], { n: n(counts[key]) })));
  if (parts.length < 2) return parts.join('');
  return `${parts.slice(0, -1).join(c.listJoin)}${c.listLast}${parts.at(-1)}`;
}

/* ---- Sources ---- */

/** How many rows a long group shows before 「还有 n 个」; a denied group shows them all, each needs its button. */
const GROUP_ROWS = 8;

function Sources({ check, c, n, uploadsTicked, onUploads, domainsTicked, onDomain, trashing, onTrash, locked }: {
  check: PublishCheck;
  c: Strings;
  n: (value: number) => string;
  uploadsTicked: boolean;
  onUploads: (on: boolean) => void;
  domainsTicked: ReadonlySet<string>;
  onDomain: (domain: string, on: boolean) => void;
  trashing: string | null;
  onTrash: (item: CheckSource) => void;
  /* While it publishes: the ticks and the trash wait. */
  locked: boolean;
}) {
  const { t } = useI18n();
  const uploads = check.uploads.reduce((sum, group) => sum + group.items.length, 0);
  const { deny, attribution, unverified } = check.web;
  const web = deny.length + attribution.length + unverified.length > 0;
  const status = (item: CheckSource) => (!item.enabled ? c.paused : item.status !== 'ready' ? t.common.status[item.status] : null);
  /* Like the mock-up: an audio file's text is its transcript, a text source is pasted text. */
  const uploadMeta = (item: CheckSource) =>
    [
      item.kind === 'text' ? c.pasted : null,
      item.fileSize ? formatBytes(item.fileSize) : null,
      item.chars > 0 ? fill(item.kind === 'audio' ? c.transcript : t.reeCreate.wizard.chars, { count: n(item.chars) }) : null,
      status(item),
    ]
      .filter(Boolean)
      .join(' · ');
  const webMeta = (item: CheckSource) => [item.url?.replace(/^https?:\/\//, '') ?? t.common.kinds[item.kind as keyof typeof t.common.kinds] ?? item.kind, status(item)].filter(Boolean).join(' · ');
  const description = check.ree.description.toLowerCase();
  return (
    <section>
      <h3>
        {c.sources}
        {check.readiness.total > 0 && <small>{fill(c.sourcesCount, { count: n(check.readiness.total) })}</small>}
      </h3>
      {uploads > 0 && (
        <>
          <div className="pubck-srcs is-upl">
            {check.uploads.map((group) => (
              <div key={group.by.kind === 'key' ? group.by.id : 'you'}>
                <div className="pubck-sg is-upl">
                  <Icon name="upload" className="" />
                  <b>{group.by.kind === 'key' ? fill(c.uploadedByKey, { name: group.by.name, count: n(group.items.length) }) : fill(c.uploadedByYou, { count: n(group.items.length) })}</b>
                  <span>{c.uploadsNote}</span>
                  {group.by.kind === 'key' && group.by.revoked && <Badge tone="mute">{c.revoked}</Badge>}
                </div>
                <Rows items={group.items} c={c} n={n} render={(item) => <Row key={item.id} icon={SOURCE_ICONS[item.kind as keyof typeof SOURCE_ICONS]} title={item.title} pol={<span className="pubck-pol is-upl">{item.kind === 'text' ? c.text : c.file}</span>} meta={uploadMeta(item)} upload />} />
              </div>
            ))}
          </div>
          <div className={uploadsTicked ? 'pubck-rights' : 'pubck-rights is-miss'}>
            <Checkbox checked={uploadsTicked} disabled={locked} onChange={(event) => onUploads(event.target.checked)} note={c.uploadRightsNote}>
              {fill(c.uploadRights, { count: n(uploads) })}
            </Checkbox>
          </div>
        </>
      )}
      {web && (
        <>
          <p className="pubck-sub">{c.webHead}</p>
          <div className="pubck-srcs">
            {deny.map((group) => (
              <div key={`deny-${group.domain}`}>
                <div className="pubck-sg is-deny">
                  <Icon name="ban" className="" />
                  <b>{fill(c.denyHead, { count: n(group.items.length) })}</b>
                  <span>{fill(c.denyNote, { domain: group.domain })}</span>
                </div>
                {group.items.map((item) => (
                  <Row
                    key={item.id}
                    title={item.title}
                    pol={<span className="pubck-pol is-deny">{c.deny}</span>}
                    meta={webMeta(item)}
                    action={
                      <Button look="danger" small icon="trash" busy={trashing === item.id} disabled={trashing !== null || locked} aria-label={fill(c.trashLabel, { title: item.title })} onClick={() => onTrash(item)}>
                        {c.trash}
                      </Button>
                    }
                  />
                ))}
              </div>
            ))}
            {attribution.map((group) => {
              const credit = group.creditNames.find((name) => description.includes(name.toLowerCase()));
              return (
                <div key={`attr-${group.domain}`}>
                  <div className="pubck-sg">
                    <Icon name="file" className="" />
                    <b>{fill(c.attributionHead, { count: n(group.items.length) })}</b>
                    <span>{group.credited && credit ? fill(c.credited, { domain: group.domain, name: credit, quote: creditClause(check.ree.description, credit) }) : fill(c.uncredited, { domain: group.domain, names: group.creditNames.join(c.nameJoin) })}</span>
                    {group.credited ? (
                      <span className="pubck-pol is-ok">
                        <Icon name="check" className="" />
                        {c.creditedPol}
                      </span>
                    ) : (
                      <span className="pubck-pol is-attr">{c.uncreditedPol}</span>
                    )}
                  </div>
                  <Rows items={group.items} c={c} n={n} render={(item) => <Row key={item.id} title={item.title} pol={<span className="pubck-pol is-attr">{c.attribution}</span>} meta={webMeta(item)} />} />
                </div>
              );
            })}
            {unverified.map((group) => (
              <div key={`unk-${group.domain}`}>
                <div className="pubck-sg">
                  <Icon name="globe" className="" />
                  <b>{fill(c.unverifiedHead, { count: n(group.items.length) })}</b>
                  <span>{fill(c.unverifiedNote, { domain: group.domain })}</span>
                </div>
                <Rows items={group.items} c={c} n={n} render={(item) => <Row key={item.id} title={item.title} pol={<span className="pubck-pol is-unk">{c.unverified}</span>} meta={webMeta(item)} />} />
              </div>
            ))}
          </div>
          {unverified.map((group: DomainGroup) => (
            <div key={`rights-${group.domain}`} className={domainsTicked.has(group.domain) ? 'pubck-rights' : 'pubck-rights is-miss'}>
              <Checkbox checked={domainsTicked.has(group.domain)} disabled={locked} onChange={(event) => onDomain(group.domain, event.target.checked)} note={c.domainRightsNote}>
                {fill(c.domainRights, { domain: group.domain })}
              </Checkbox>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

/** A group's rows, the first few of a long one and then how many more. */
function Rows({ items, c, n, render }: { items: readonly CheckSource[]; c: Strings; n: (value: number) => string; render: (item: CheckSource) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, GROUP_ROWS);
  return (
    <>
      {shown.map(render)}
      {items.length > shown.length && (
        <button type="button" className="pubck-srow is-more" onClick={() => setAll(true)}>
          {fill(c.more, { count: n(items.length - shown.length) })}
        </button>
      )}
    </>
  );
}

function Row({ icon, title, pol, meta, action, upload = false }: { icon?: IconName; title: string; pol: ReactNode; meta: string; action?: ReactNode; upload?: boolean }) {
  return (
    <div className="pubck-srow">
      <span className="pubck-srow-t">
        {icon && <Icon name={icon} className="" />}
        {title}
      </span>
      <span className="pubck-srow-a">
        {action}
        {pol}
      </span>
      {meta && <span className={upload ? 'pubck-srow-u is-meta' : 'pubck-srow-u'}>{meta}</span>}
    </div>
  );
}

/* ---- Self-test ---- */

function SelfTestSection({ state, c, n, check, restartedStale, startProblem, knowledgeBlocked, starting }: {
  state: TestState;
  c: Strings;
  n: (value: number) => string;
  check: PublishCheck;
  restartedStale: boolean;
  startProblem: StartProblem | null;
  knowledgeBlocked: boolean;
  starting: boolean;
}) {
  if (startProblem) {
    if (startProblem.code === 'insufficient') {
      return (
        <Note tone="warn" role="alert">
          {fill(c.insufficient, { fee: n(startProblem.fee), short: n(startProblem.short) })}{' '}
          <Link href="/settings?tab=balance">{c.topUp}</Link>
        </Note>
      );
    }
    if (startProblem.code === 'daily_limit') return <Note tone="warn" role="alert">{fill(c.dailyLimit, { limit: n(check.dailyLimit || SELF_TEST_DAILY_LIMIT) })}</Note>;
    return <Note tone="err" role="alert">{c.error}</Note>;
  }
  if (state.kind === 'running' || state.kind === 'loading' || starting) {
    const test = state.kind === 'running' ? state.test : null;
    const items = test?.items ?? [];
    const total = items.length || SELF_TEST_QUESTIONS;
    const done = answeredCount(items);
    return (
      <>
        {restartedStale && <Note tone="info" role="status">{c.stale}</Note>}
        <div className="pubck-qat">
          <div className="pubck-qat-s">
            <i className="ui-spinner" aria-hidden="true" />
            <span className="pubck-sx">{fill(c.running, { n: n(Math.min(total, done + 1)), total: n(total) })}</span>
          </div>
          {items.map((item) => (
            <QuestionRow key={item.position} item={item} c={c} pending={item.passed === null} />
          ))}
        </div>
      </>
    );
  }
  if (state.kind === 'result') {
    const test = state.test;
    const answers = test.items.filter((item) => item.kind === 'answer').length || SELF_TEST_ANSWERABLE;
    const declines = test.items.filter((item) => item.kind === 'decline').length || SELF_TEST_DECLINE;
    const passedCount = (test.answerPassed ?? 0) + (test.declinePassed ?? 0);
    const parts = fill(c.scoreParts, { answer: n(test.answerPassed ?? 0), answers: n(answers), decline: n(test.declinePassed ?? 0), declines: n(declines) });
    const tail = test.passed
      ? fill(c.scoreCost, { questions: n(test.items.length), asks: n(test.items.length * QUERY_BASE_FEE), grading: n(SELF_TEST_GRADING_FEE) })
      : fill(c.scoreBar, { min: n(SELF_TEST_PASS_ANSWERABLE), answers: n(answers) });
    return (
      <div className="pubck-qat">
        <div className="pubck-qat-s">
          <span className={test.passed ? 'pubck-sc is-ok' : 'pubck-sc is-no'}>
            {n(passedCount)} / {n(test.items.length)}
          </span>
          <span className="pubck-sx">
            {parts} · {tail}
          </span>
          <Badge tone={test.passed ? 'ok' : 'err'} icon={test.passed ? 'check' : 'close'}>
            {test.passed ? c.passed : c.failed}
          </Badge>
        </div>
        {test.items.map((item) => (
          <QuestionRow key={item.position} item={item} c={c} pending={false} />
        ))}
      </div>
    );
  }
  if (state.kind === 'error') return <Note tone="warn" role="status">{c.error}</Note>;
  if (knowledgeBlocked) {
    return (
      <>
        {state.kind === 'stale' && <Note tone="info">{c.staleIdle}</Note>}
        <Note tone="info">{fill(c.blockedRun, { fee: n(check.fee) })}</Note>
      </>
    );
  }
  return state.kind === 'stale' ? <Note tone="info">{c.staleIdle}</Note> : <Note tone="info">{fill(c.idle, { fee: n(check.fee) })}</Note>;
}

/** Without the closing stop, so it can sit inside brackets. */
function trimEnd(text: string): string {
  return text.trim().replace(/[。．.!！]+$/u, '');
}

/**
 * The words of the intro that credit `name`: from the start of their
 * sentence to the name (「法规原文来自 Singapore Statutes Online」), or the
 * name alone when that runs long.
 */
export function creditClause(description: string, name: string): string {
  const at = description.toLowerCase().indexOf(name.toLowerCase());
  if (at < 0) return name;
  const before = description.slice(0, at);
  const start = Math.max(...['。', '！', '？', '；', '\n', '. ', '! ', '? ', '; '].map((stop) => {
    const found = before.lastIndexOf(stop);
    return found < 0 ? 0 : found + stop.length;
  }));
  const clause = description.slice(start, at + name.length).trim();
  return [...clause].length <= 60 ? clause : description.slice(at, at + name.length);
}

function QuestionRow({ item, c, pending }: { item: SelfTestItemView; c: Strings; pending: boolean }) {
  const decline = item.kind === 'decline';
  const names: [string, boolean | undefined][] = decline
    ? [[c.declined, item.checks.declined]]
    : [
        [c.answered, item.checks.answered],
        [c.citationsMatch, item.checks.citationsMatch],
        [c.withinSources, item.checks.withinSources],
      ];
  /* A should-decline question it answered: the answer and why in one line, as the mock-up writes it. */
  const folded = decline && !pending && item.passed === false && item.answer !== null && item.reason !== null;
  const answer = folded
    ? fill(c.answeredDecline, { answer: trimEnd(item.answer!), reason: trimEnd(item.reason!) })
    : (item.answer ?? (item.state === 'declined' ? c.declinedAnswer : item.state === 'no_answer' ? (decline ? c.declinedAnswer : c.noAnswer) : null));
  return (
    <div className="pubck-qr">
      <span className={pending ? 'pubck-qi' : item.passed ? 'pubck-qi is-ok' : 'pubck-qi is-no'}>{pending ? <i className="ui-spinner" aria-hidden="true" /> : <Icon name={item.passed ? 'check' : 'close'} className="" />}</span>
      <div>
        <p className="pubck-q">
          <span className={decline ? 'pubck-kind is-neg' : 'pubck-kind'}>{decline ? c.shouldDecline : c.shouldAnswer}</span>
          {item.question}
        </p>
        {answer && <p className="pubck-an">{answer}</p>}
        {!pending && !folded && item.reason && <p className="pubck-why">{fill(c.why, { reason: item.reason })}</p>}
        {!pending && (
          <p className="pubck-crit">
            {names.map(([label, ok]) => (
              <span key={label} className={ok ? 'pubck-okc' : 'pubck-noc'}>
                <Icon name={ok ? 'check' : 'close'} className="" />
                {label}
                <span className="ui-sr">{ok ? c.critMet : c.critMissed}</span>
              </span>
            ))}
          </p>
        )}
      </div>
      {!pending && <span className={item.passed ? 'pubck-res pubck-okc' : 'pubck-res pubck-noc'}>{item.passed ? c.pass : c.fail}</span>}
    </div>
  );
}

/* ---- Readiness ---- */

function Readiness({ check, c, n }: { check: PublishCheck; c: Strings; n: (value: number) => string }) {
  const { total, ready, sampleQuestions, hasIntro } = check.readiness;
  const lines: [boolean, string][] = [
    [total > 0 && ready === total, ready === 0 ? c.noReady : ready === total ? fill(c.allReady, { count: n(total) }) : fill(c.someReady, { ready: n(ready), total: n(total) })],
    [sampleQuestions > 0, sampleQuestions > 0 ? fill(c.samples, { count: n(sampleQuestions) }) : c.noSamples],
    [hasIntro, hasIntro ? c.hasIntro : c.noIntro],
  ];
  return (
    <div className="pubck-chk">
      {lines.map(([ok, text]) => (
        <span key={text} className={ok ? undefined : 'is-warn'}>
          <Icon name={ok ? 'check' : 'info'} className="" />
          {text}
        </span>
      ))}
    </div>
  );
}
