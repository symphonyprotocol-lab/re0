'use client';

import { useState } from 'react';
import type { PublicBounty, ViewerState } from '@/lib/services/bounties';
import { ACTIVE_ENTRY_STATUSES, OPEN_RUN_STATUSES, isPastDeadline, type EntryStatus, type RunStatus } from '@/lib/domain/bounty';
import { StatusBadge } from '@/components/bounties/bounty-list';
import { AppealDialog, EnterDialog, type AppealTarget } from '@/components/bounties/bounty-dialogs';
import { EntryCard } from '@/components/bounties/entry-card';
import { creditsWords, deadlineWords, gapWords, placesWords, textIn } from '@/components/bounties/words';
import { ReeCover } from '@/components/content/ree-card';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { RulesList, SubjectTag, subjectHue } from '@/components/ui/kit/bounty';
import { ConfirmDialog } from '@/components/ui/kit/dialog';
import { Button, buttonClass, Note, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatShortDate } from '@/i18n/format';
import { localePath } from '@/i18n/paths';
import { api } from '@/lib/client/upload';
import './bounties.css';

const isActive = (status: EntryStatus) => (ACTIVE_ENTRY_STATUSES as readonly EntryStatus[]).includes(status);

/** A brief's paragraphs: blank lines part them, single line breaks stay. Plain text, never markup. */
function Brief({ text }: { text: string }) {
  return (
    <div className="bt-brief">
      {text
        .split(/\n\s*\n/)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean)
        .map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
    </div>
  );
}

/**
 * A bounty's page (v47 `detail`, `ended` and the entrant's states;
 * docs/design/bounties.md §7.1): the hero, then the entry card when there is
 * one, the brief, its knowledge points, the rules, the winners and the
 * terms; beside them, the numbers and 参加. The column sticks on a desktop
 * and follows the text on a phone.
 */
export function BountyDetail({ item, viewer, now }: { item: PublicBounty; viewer: ViewerState | null; now: number }) {
  const { t, locale } = useI18n();
  const b = t.bounties;
  const d = b.detail;
  const s = b.side;
  const router = useRouter();
  const [entering, setEntering] = useState(false);
  const [appeal, setAppeal] = useState<AppealTarget | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const n = (value: number) => formatNumber(value, locale);
  const self = `/bounties/${item.slug}`;
  const past = isPastDeadline(new Date(item.deadlineAt), new Date(now));
  const closed = item.status === 'ended' || item.status === 'cancelled' || item.status === 'paused' || past;
  const finished = item.status === 'ended' || item.status === 'cancelled';
  const gap = gapWords(item.runCooldownMinutes, b);
  const entry = viewer?.entry ?? null;
  const activeEntry = entry && isActive(entry.status) ? entry : null;
  const openRun = viewer?.runs.some((run) => (OPEN_RUN_STATUSES as readonly RunStatus[]).includes(run.status)) ?? false;

  const withdraw = async () => {
    if (!activeEntry) return;
    setWithdrawBusy(true);
    setWithdrawError(null);
    const answer = await api<{ error?: string }>(`/api/bounties/entries/${activeEntry.id}`, { method: 'DELETE' });
    setWithdrawBusy(false);
    if (answer.ok) {
      setWithdrawing(false);
      router.refresh();
      return;
    }
    setWithdrawError(answer.data.error ?? 'failed');
  };

  /* The brief, or why there is none to act on any more. */
  const ended = item.status === 'ended' ? (item.awarded >= item.maxWinners ? fill(d.ended, { n: item.maxWinners }) : fill(d.endedSome, { n: item.maxWinners, won: item.awarded })) : null;
  const cancelled = item.status === 'cancelled' ? (item.cancelReason ? fill(d.cancelledWhy, { reason: item.cancelReason.trim().replace(/[。．.!！?？]+$/u, '') }) : d.cancelled) : null;

  const rules = d.rulesList.map(([icon = 'check', text = '']) => ({
    icon: icon as IconName,
    text: fill(text, { n: item.questionCount, fee: n(item.runFeeCredits), runs: item.maxRunsPerUser, gap, days: item.keepPublicDays }),
  }));

  /* 参加, or why not. */
  let action;
  const enteredNote = activeEntry && (
    <>
      <Note tone="info" icon="check">
        {fill(s.entered, { ree: activeEntry.reeName })}
      </Note>
      {activeEntry.status === 'entered' && !openRun && (
        <button type="button" className="bt-textlink is-quiet" onClick={() => setWithdrawing(true)}>
          {s.withdraw}
        </button>
      )}
    </>
  );
  if (closed) {
    /* A paused bounty keeps its entries: still say which Ree is in. */
    action = (
      <>
        {enteredNote}
        <Button look="secondary" className="bt-full" disabled>
          {item.status === 'paused' ? s.closed.paused : item.status === 'cancelled' ? s.closed.cancelled : s.closed.ended}
        </Button>
      </>
    );
  } else if (!viewer) {
    action = (
      <>
        <Link rel="nofollow" href={`/login?returnTo=${encodeURIComponent(localePath(locale, self))}`} className={buttonClass('primary', { className: 'bt-full' })}>
          <Icon name="door" className="" />
          {s.loginToEnter}
        </Link>
        <p className="bt-fine">{s.enterNote}</p>
      </>
    );
  } else if (activeEntry) {
    action = enteredNote;
  } else if (viewer.refusal === 'staff' || viewer.refusal === 'banned') {
    action = (
      <Note tone="warn" icon="ban">
        {s[viewer.refusal]}
      </Note>
    );
  } else {
    action = (
      <>
        {/* An entry that ended (rejected, withdrawn): still say which Ree it was, as v47's appeal states do. */}
        {entry && (
          <Note tone="info" icon="check">
            {fill(s.enteredBefore, { ree: entry.reeName })}
          </Note>
        )}
        <Button look="primary" icon="trophy" className="bt-full" onClick={() => setEntering(true)}>
          {s.enter}
        </Button>
        <p className="bt-fine">{s.enterNote}</p>
      </>
    );
  }

  const placesValue = item.status === 'ended' || item.status === 'cancelled' ? (item.awarded >= item.maxWinners ? s.allWon : fill(s.wonSome, { won: item.awarded, total: item.maxWinners })) : placesWords(item, b, locale);
  const posted = [item.publishedAt ? fill(d.postedBy, { date: formatShortDate(item.publishedAt, now, locale) }) : null, item.briefUpdatedAt ? fill(d.updated, { date: formatShortDate(item.briefUpdatedAt, now, locale) }) : null].filter(Boolean).join(' · ');

  return (
    <main className={`${UI_ROOT} ui-page bt-page`}>
      <div className="ui-page-in is-wide bt-in">
        <Link href="/bounties" className="bt-textlink bt-back">
          <Icon name="arrowLeft" className="" />
          {d.back}
        </Link>
        <header className="bt-hero" style={subjectHue(item.subject)}>
          <div className="bt-hero-top">
            <SubjectTag subject={item.subject}>{b.subjects[item.subject]}</SubjectTag>
            <StatusBadge status={item.status} />
            {posted && <span className="bt-by">{posted}</span>}
          </div>
          <h1>{textIn(item.title, locale)}</h1>
          <p>{textIn(item.scope, locale)}</p>
        </header>
        <div className="bt-cols">
          <div className="bt-main">
            {viewer?.entry && <EntryCard item={item} viewer={viewer} now={now} onAppeal={(target, until) => setAppeal({ ...target, until } as AppealTarget)} />}
            <section className="bt-sec">
              <h2>{d.brief}</h2>
              {item.status === 'paused' && (
                <Note tone="warn" icon="pause">
                  {d.paused}
                </Note>
              )}
              {ended || cancelled ? (
                <div className="bt-brief">
                  <p>{ended ?? cancelled}</p>
                </div>
              ) : (
                <Brief text={textIn(item.brief, locale)} />
              )}
            </section>
            <section className="bt-sec">
              <h2>{d.scope}</h2>
              <RulesList tone="ok" items={item.knowledgePoints.map((point) => ({ icon: 'check' as const, text: textIn(point, locale) }))} />
              {!finished && <p className="bt-fine">{d.scopeNote}</p>}
            </section>
            <section className="bt-sec">
              <h2>{d.rules}</h2>
              <RulesList items={rules} />
            </section>
            <section className="bt-sec">
              <h2>
                {d.winners}{' '}
                <small>
                  {n(item.awarded)} / {n(item.maxWinners)}
                </small>
              </h2>
              {item.winners.length > 0 ? (
                <div className="bt-winners">
                  {item.winners.map((winner) => (
                    <Link key={winner.reeId} href={`/r/${winner.slug}`} className="bt-winner">
                      <span className="bt-winner-c">
                        <ReeCover ree={{ id: winner.reeId, name: winner.name, color: winner.color, coverBlob: winner.cover }} />
                      </span>
                      <span className="bt-winner-b">
                        <ReeMarkAvatar ree={{ id: winner.reeId, name: winner.name, avatar: winner.avatar, color: winner.color }} size={30} />
                        <span>
                          <b>{winner.name}</b>
                          <small>
                            {winner.owner}
                            {winner.passedAt ? ` · ${fill(d.passedOn, { date: formatShortDate(winner.passedAt, now, locale) })}` : ''}
                          </small>
                        </span>
                      </span>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="bt-quiet">{d.noWinners}</p>
              )}
              <p className="bt-fine">{d.winnersNote}</p>
            </section>
            <details className="bt-sec bt-terms">
              <summary>
                <h2>{d.terms}</h2>
                <Icon name="chevronDown" className="" />
              </summary>
              <ol>
                {d.termsList.map((term) => (
                  <li key={term.slice(0, 24)}>{fill(term, { days: item.keepPublicDays })}</li>
                ))}
              </ol>
              <Link href="/legal/bounties" className="bt-textlink">
                {d.termsPage}
                <Icon name="arrow" className="" />
              </Link>
            </details>
          </div>
          <aside className="bt-side">
            <div className="bt-sidecard">
              <div className="bt-side-h">
                <span>{b.reward}</span>
                <b>
                  {n(item.rewardCredits)} <small>credits</small>
                </b>
              </div>
              <p className="bt-fine">{s.rewardNote}</p>
              <dl>
                <dt>{b.fee}</dt>
                <dd>{creditsWords(item.runFeeCredits, b, locale)}</dd>
                <dt>{s.questions}</dt>
                <dd>{fill(s.questionsValue, { n: item.questionCount })}</dd>
                <dt>{b.places}</dt>
                <dd>{placesValue}</dd>
                <dt>{b.ends}</dt>
                <dd>{deadlineWords(item.deadlineAt, now, locale)}</dd>
                <dt>{s.runsEach}</dt>
                <dd>{fill(s.runsValue, { n: item.maxRunsPerUser })}</dd>
                <dt>{s.entrants}</dt>
                <dd>{n(item.entrants)}</dd>
                <dt>{s.pool}</dt>
                <dd>{n(item.pool)}</dd>
              </dl>
              <p className="bt-fine">{fill(s.poolNote, { n: item.maxWinners })}</p>
              {action}
            </div>
          </aside>
        </div>
      </div>
      {viewer && !closed && !activeEntry && <EnterDialog open={entering} onClose={() => setEntering(false)} item={item} viewer={viewer} />}
      <AppealDialog target={appeal} onClose={() => setAppeal(null)} now={now} />
      {activeEntry && (
        <ConfirmDialog
          open={withdrawing}
          onClose={() => {
            setWithdrawing(false);
            setWithdrawError(null);
          }}
          onConfirm={withdraw}
          busy={withdrawBusy}
          danger
          icon="undo"
          title={b.withdraw.title}
          confirmLabel={b.withdraw.confirm}
          body={
            <>
              <p>{fill(b.withdraw.body, { ree: activeEntry.reeName })}</p>
              {withdrawError && (
                <Note tone="err" role="alert">
                  {b.errors[withdrawError as keyof typeof b.errors] ?? b.errors.failed}
                </Note>
              )}
            </>
          }
        />
      )}
    </main>
  );
}
