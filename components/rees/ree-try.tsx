'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { answerRee, AnswerHead, WaitingAnswer } from '@/components/content/answer';
import { AnswerSources, AnswerText } from '@/components/content/answer-text';
import { PostMeta } from '@/components/content/post-parts';
import { SourcePanel } from '@/components/content/source-panel';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { Dialog } from '@/components/ui/kit/dialog';
import { Button, buttonClass, Note, type ReeMark } from '@/components/ui/kit/parts';
import { QUERY_BASE_FEE } from '@/lib/constants';
import type { CitationSnapshot } from '@/lib/domain/answer';
import { POST_QUESTION_MAX, type PostAnswerView, type PostView } from '@/lib/domain/post';
import { isSendKey } from '@/lib/client/ime';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';
import './ree-try.css';

/** How often the list is read again while a question is being answered. */
const POLL_MS = 2_500;
/** The list the page shows (lib/services/ree-try.ts `REE_TRY_LIST`). */
const SHOWN = 30;

interface TryRee {
  id: string;
  name: string;
  avatarBlob: string | null;
  color: string;
  sampleQuestions: string[];
}

type Problem = { kind: 'credits'; needed: number; balance: number } | { kind: 'rate'; seconds: number } | { kind: 'failed' };

/**
 * 试问 (`/rees/[id]/chat`, the mock-up's `tryPage`): the owner asks their own
 * Ree and reads its answers as a post shows them. Each question is a private
 * post of source `test` (`/api/rees/[id]/try`): only the owner sees it, it
 * counts nowhere public, and it costs the base fee when the Ree answers. The
 * list is read again while an answer is being written; a question opens as
 * its private post, where the owner may follow up. 清空 deletes the finished
 * ones after a confirmation. The answer is drawn with the shared answer parts
 * (components/content), and a source number opens the shared source panel.
 */
export function ReeTry({ ree, readiness, initial }: { ree: TryRee; readiness: { ready: number; processing: number }; initial: PostView[] }) {
  const { t, locale } = useI18n();
  const y = t.chat.tryPage;
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [clearing, setClearing] = useState<'ask' | 'busy' | null>(null);
  const [cleared, setCleared] = useState<number | null>(null);
  const [clearFailed, setClearFailed] = useState(false);
  const [source, setSource] = useState<{ citation: CitationSnapshot; ree: ReeMark } | null>(null);
  const [token, setToken] = useState(() => crypto.randomUUID());
  const [now, setNow] = useState(() => Date.now());
  const ready = readiness.ready > 0;
  const answering = items.some((item) => item.answerState !== 'done');
  const length = question.trim().length;
  const tooLong = length > POST_QUESTION_MAX;
  const n = (value: number) => formatNumber(value, locale);
  const knowledgeHref = `/rees/${ree.id}/knowledge`;

  const reload = useCallback(async () => {
    const response = await fetch(`/api/rees/${ree.id}/try`, { headers: { accept: 'application/json' } }).catch(() => null);
    if (!response?.ok) return null;
    const next = ((await response.json()) as { items: PostView[] }).items;
    setItems(next);
    setNow(Date.now());
    return next;
  }, [ree.id]);

  useEffect(() => {
    if (!answering) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [answering, reload]);

  /* Knowledge still processing: look again until some of it is ready. */
  useEffect(() => {
    if (ready || readiness.processing === 0) return;
    const timer = setInterval(() => router.refresh(), 5_000);
    return () => clearInterval(timer);
  }, [ready, readiness.processing, router]);

  async function send() {
    const text = question.trim();
    if (busy || !text || !ready || tooLong) return;
    setBusy(true);
    setProblem(null);
    setCleared(null);
    try {
      const response = await fetch(`/api/rees/${ree.id}/try`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: text, clientToken: token }) });
      const body = (await response.json().catch(() => ({}))) as { id?: string; error?: string; balance?: number; needed?: number; retryAfter?: number };
      if (response.ok && body.id) {
        setQuestion('');
        setToken(crypto.randomUUID());
        await reload();
      } else if (body.error === 'insufficient_credits') {
        setProblem({ kind: 'credits', needed: body.needed ?? QUERY_BASE_FEE, balance: body.balance ?? 0 });
      } else if (response.status === 429) {
        setProblem({ kind: 'rate', seconds: Number(body.retryAfter ?? response.headers.get('retry-after') ?? 60) || 60 });
      } else {
        setProblem({ kind: 'failed' });
      }
    } catch {
      setProblem({ kind: 'failed' });
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    setClearing('busy');
    setClearFailed(false);
    const response = await fetch(`/api/rees/${ree.id}/try`, { method: 'DELETE' }).catch(() => null);
    setClearing(null);
    if (!response?.ok) return setClearFailed(true);
    setProblem(null);
    const left = await reload();
    setCleared(left?.length ?? 0);
  }

  const note = !ready ? (
    readiness.processing ? (
      <Note tone="info" icon="loader" role="status">
        <span className="rtry-grow">{fill(plural(readiness.processing, y.processing), { n: n(readiness.processing) })}</span>
        <Link href={knowledgeHref} className={buttonClass('white', { small: true })}>
          {y.toKnowledge}
        </Link>
      </Note>
    ) : (
      <Note tone="info" icon="book">
        <span className="rtry-grow">{y.notReady}</span>
        <Link href={knowledgeHref} className={buttonClass('white', { small: true })}>
          {y.toKnowledge}
        </Link>
      </Note>
    )
  ) : tooLong ? (
    <Note tone="err" role="alert">
      {fill(y.tooLong, { max: POST_QUESTION_MAX })}
    </Note>
  ) : problem?.kind === 'credits' ? (
    <Note tone="warn" icon="wallet" role="alert">
      <span className="rtry-grow">{fill(y.insufficient, { needed: n(problem.needed), balance: n(problem.balance) })}</span>
      <Link href="/settings?tab=balance" className={buttonClass('white', { small: true })}>
        <Icon name="coins" className="" />
        {y.topUp}
      </Link>
    </Note>
  ) : problem?.kind === 'rate' ? (
    <Note tone="warn" icon="clock" role="alert">
      {fill(y.rate, { n: n(problem.seconds) })}
    </Note>
  ) : problem?.kind === 'failed' ? (
    <Note tone="err" role="alert">
      {y.sendFailed}
    </Note>
  ) : null;

  return (
    <div className="rtry">
      <div className="rtry-main">
        <header className="rtry-h">
          <div>
            <h1>{fill(y.heading, { name: ree.name })}</h1>
            <p>{y.lede}</p>
          </div>
          {items.length > 0 && (
            <button type="button" className="rtry-text-btn" onClick={() => setClearing('ask')}>
              <Icon name="trash" className="" />
              {y.clear}
            </button>
          )}
        </header>

        {cleared !== null && (
          <Note tone="ok" role="status">
            {cleared ? fill(y.clearedSome, { n: n(cleared) }) : y.cleared}
          </Note>
        )}
        {clearFailed && (
          <Note tone="err" role="alert">
            {y.clearDialog.failed}
          </Note>
        )}

        <div className="rtry-c">
          {note}
          <div className={`rtry-box${ready ? '' : ' is-off'}`}>
            <div className="rtry-row">
              <Icon name="chat" className="" />
              <textarea
                id="rtry-q"
                rows={1}
                aria-label={fill(y.label, { name: ree.name })}
                aria-describedby="rtry-cost rtry-count"
                placeholder={y.placeholder}
                value={question}
                maxLength={POST_QUESTION_MAX + 50}
                disabled={!ready || busy}
                onChange={(event) => {
                  setQuestion(event.target.value);
                  if (problem?.kind !== 'rate') setProblem(null);
                }}
                onKeyDown={(event) => {
                  if (isSendKey(event)) {
                    event.preventDefault();
                    void send();
                  }
                }}
              />
              <Button look="primary" className="rtry-go" icon="send" busy={busy} disabled={!ready || !length || tooLong} onClick={() => void send()}>
                {busy ? y.sending : y.send}
              </Button>
            </div>
            <div className="rtry-bar">
              <span id="rtry-cost">{fill(y.cost, { fee: QUERY_BASE_FEE })}</span>
              <span id="rtry-count" className={`rtry-count${tooLong ? ' is-over' : ''}${length <= POST_QUESTION_MAX - 50 ? ' is-low' : ''}`}>
                {n(length)} / {n(POST_QUESTION_MAX)}
              </span>
            </div>
          </div>
        </div>

        {ready && ree.sampleQuestions.length > 0 && !question && (
          <div className="rtry-ex">
            <span>{y.examples}</span>
            {ree.sampleQuestions.slice(0, 3).map((sample) => (
              <button key={sample} type="button" className="rtry-chip" onClick={() => setQuestion(sample)}>
                {sample}
              </button>
            ))}
          </div>
        )}

        {items.length === 0 ? (
          <p className="rtry-none">{y.empty}</p>
        ) : (
          <>
            <div className="rtry-list">
              {items.map((item) => (
                <TryItem key={item.id} item={item} now={now} onSource={(citation, answer) => setSource({ citation, ree: answerRee(answer) })} knowledgeHref={knowledgeHref} />
              ))}
            </div>
            {items.length > 1 && <p className="rtry-fine">{fill(y.footer, { n: SHOWN })}</p>}
          </>
        )}
      </div>

      <aside className="rtry-side">
        <section className="rtry-card">
          <h3>
            <Icon name="lock" className="" />
            {y.rules.title}
          </h3>
          <ul className="rtry-rules">
            <Rule icon="eye">{y.rules.private}</Rule>
            <Rule icon="coins">{fill(y.rules.fee, { fee: QUERY_BASE_FEE })}</Rule>
            <Rule icon="chat">{y.rules.post}</Rule>
          </ul>
        </section>
        <section className="rtry-card">
          <h3>
            <Icon name="search" className="" />
            {y.differ.title}
          </h3>
          <div>
            <b>
              <Icon name="eye" className="" />
              {y.differ.visitor}
            </b>
            <p className="rtry-fine">{y.differ.visitorBody}</p>
          </div>
          {/* v47: a try is neither the publish self-test nor a bounty's blind test. */}
          <div>
            <b>
              <Icon name="flask" className="" />
              {t.myBounties.differ.selfTest}
            </b>
            <p className="rtry-fine">{t.myBounties.differ.selfTestNote}</p>
          </div>
          <div>
            <b>
              <Icon name="trophy" className="" />
              {t.myBounties.differ.bounty}
            </b>
            <p className="rtry-fine">{t.myBounties.differ.bountyNote}</p>
          </div>
        </section>
      </aside>

      <Dialog
        open={clearing !== null}
        onClose={() => clearing !== 'busy' && setClearing(null)}
        title={y.clearDialog.title}
        subtitle={y.clearDialog.body}
        icon="trash"
        danger
        small
        footer={
          <>
            <span className="rtry-grow" />
            <Button look="secondary" disabled={clearing === 'busy'} onClick={() => setClearing(null)}>
              {t.common.actions.cancel}
            </Button>
            <Button look="danger" className="rtry-danger" icon="trash" busy={clearing === 'busy'} onClick={() => void clear()}>
              {y.clear}
            </Button>
          </>
        }
      >
        <ul className="rtry-rules">
          <Rule icon="trash">{y.clearDialog.followups}</Rule>
          <Rule icon="loader">{y.clearDialog.keep}</Rule>
          <Rule icon="coins">{y.clearDialog.ledger}</Rule>
        </ul>
      </Dialog>
      <SourcePanel citation={source?.citation ?? null} ree={source?.ree ?? null} canOpen onClose={() => setSource(null)} />
    </div>
  );
}

function Rule({ icon, children }: { icon: IconName; children: string }) {
  return (
    <li>
      <Icon name={icon} className="" />
      <span>{children}</span>
    </li>
  );
}

/**
 * One 试问: who asked and when, the question (opening its post), then the
 * Ree's answer -- or that it is still being written, found nothing (no
 * charge), or failed (no charge).
 */
function TryItem({ item, now, knowledgeHref, onSource }: { item: PostView; now: number; knowledgeHref: string; onSource: (citation: CitationSnapshot, answer: PostAnswerView) => void }) {
  const { t, locale } = useI18n();
  const y = t.chat.tryPage;
  const answered = item.answers.filter((entry) => entry.state === 'answered');
  const waiting = item.answerState !== 'done';
  const failed = !waiting && !answered.length && item.answers.some((entry) => entry.state === 'failed');
  const none = !waiting && !answered.length && !failed;
  const first = item.answers[0];
  return (
    <article className="rtry-i" aria-label={item.question}>
      <PostMeta post={item} now={now} avatar={30} />
      <h2>
        <Link href={`/p/${item.id}`}>{item.question}</Link>
      </h2>
      {answered.map((answer) => (
        <div key={answer.id} className="ans">
          <AnswerHead ree={answerRee(answer)} note={answer.cost ? fill(t.posts.page.answerCost, { n: formatNumber(answer.cost, locale) }) : undefined} />
          <AnswerText text={answer.text} citations={answer.citations} onSource={(citation) => onSource(citation, answer)} />
          <AnswerSources citations={answer.citations} onSource={(citation) => onSource(citation, answer)} />
        </div>
      ))}
      {waiting && first && <WaitingAnswer ree={answerRee(first)} label={y.answering} />}
      {none && (
        <Note tone="warn" icon="search">
          {y.noAnswer}
        </Note>
      )}
      {failed && <Note tone="err">{y.failed}</Note>}
      <div className="rtry-f">
        <Link href={`/p/${item.id}`} className="rtry-text-btn">
          <Icon name="chat" className="" />
          {y.open}
        </Link>
        {none && (
          <Link href={knowledgeHref} className={buttonClass('secondary', { small: true })}>
            <Icon name="plus" className="" />
            {y.addKnowledge}
          </Link>
        )}
      </div>
    </article>
  );
}
