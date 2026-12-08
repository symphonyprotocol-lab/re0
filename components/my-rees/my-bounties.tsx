import { deadlineWords, textIn, waitWords } from '@/components/bounties/words';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { EntryCard, RunTable, SubjectTag, type RunRow } from '@/components/ui/kit/bounty';
import { Badge, buttonClass, StateCard } from '@/components/ui/kit/parts';
import { StatTiles } from '@/components/ui/kit/stat-tiles';
import type { Messages } from '@/i18n';
import { fill, formatNumber, formatShortDate, formatTodayOrDate, plural } from '@/i18n/format';
import { OPEN_RUN_STATUSES, type RunStatus } from '@/lib/domain/bounty';
import type { MyBounties, MyBountyEntry, MyBountyRun, MyEntryState } from '@/lib/services/my-bounties';

type Locale = 'zh' | 'en';

/** Each state's badge (v47: 「过关 · 公开后领奖」 amber clock, 「没过关 · 还能跑 2 次」 red cross). */
const LOOK: Record<MyEntryState, { tone: 'ok' | 'warn' | 'err' | 'info' | 'mute'; icon: IconName }> = {
  joined: { tone: 'info', icon: 'trophy' },
  running: { tone: 'info', icon: 'loader' },
  failed: { tone: 'err', icon: 'close' },
  no_runs: { tone: 'err', icon: 'close' },
  closed: { tone: 'mute', icon: 'archive' },
  pass_private: { tone: 'warn', icon: 'clock' },
  more: { tone: 'warn', icon: 'pen' },
  review: { tone: 'warn', icon: 'clock' },
  approved: { tone: 'ok', icon: 'check' },
  awarded: { tone: 'ok', icon: 'trophy' },
  rejected: { tone: 'err', icon: 'close' },
  withdrawn: { tone: 'mute', icon: 'door' },
  disqualified: { tone: 'mute', icon: 'ban' },
};

const isOpen = (status: RunStatus) => (OPEN_RUN_STATUSES as readonly RunStatus[]).includes(status);

/** The badge's words for an entry. */
export function entryBadgeWords(entry: Pick<MyBountyEntry, 'state' | 'runsLeft' | 'reward'>, m: Messages['myBounties'], locale: Locale): string {
  const state = entry.state;
  if (state === 'failed') return fill(plural(entry.runsLeft, m.failedLeft), { n: formatNumber(entry.runsLeft, locale) });
  if (state === 'awarded') return fill(m.badge.awarded, { reward: formatNumber(entry.reward ?? 0, locale) });
  return m.badge[state];
}

/** A run as a row of the card's table. */
function runRow(run: MyBountyRun, m: Messages['myBounties'], now: number, locale: Locale): RunRow {
  const result = run.status === 'passed' ? m.result.passed : run.status === 'failed' ? m.result.failed : run.status === 'error' ? m.result.error : run.status === 'cancelled' ? m.result.cancelled : m.result.open;
  return {
    n: run.n,
    /* v47: 「今天 15:08」 / "today 15:08" for a run today, else its date. */
    when: formatTodayOrDate(run.createdAt, now, locale),
    score: (
      <>
        {m.runs.score} <b>{run.score ?? '—'}</b>
      </>
    ),
    passed: `${run.passedCount ?? '—'} / ${run.totalCount}`,
    credits: formatNumber(run.feeCredits, locale),
    result,
    tone: run.status === 'passed' ? 'ok' : run.status === 'failed' ? 'err' : undefined,
  };
}

/** The card's foot: how many runs are used or when the next can start, and when the bounty ends. */
export function entryFootWords(entry: MyBountyEntry, m: Messages['myBounties'], b: Messages['bounties'], now: number, locale: Locale): string {
  const parts: string[] = [];
  if (entry.state === 'awarded' && entry.awardedAt) parts.push(fill(m.foot.awarded, { date: formatShortDate(entry.awardedAt, now, locale) }));
  else if (entry.cooldownEndsAt && new Date(entry.cooldownEndsAt).getTime() > now) parts.push(fill(m.foot.retryIn, { gap: waitWords(entry.cooldownEndsAt, now, b) }));
  else parts.push(fill(plural(entry.bounty.maxRunsPerUser, m.foot.used), { used: formatNumber(entry.runsUsed, locale), max: formatNumber(entry.bounty.maxRunsPerUser, locale) }));
  if (entry.state === 'joined' || entry.state === 'failed' || entry.state === 'running') parts.push(fill(m.foot.ends, { date: deadlineWords(entry.bounty.deadlineAt, now, locale) }));
  else if (entry.state === 'closed') parts.push(fill(m.foot.ended, { date: deadlineWords(entry.bounty.deadlineAt, now, locale) }));
  return parts.join(' · ');
}

/**
 * 我的悬赏 (`/rees?tab=bounties`, v47 `myBounties()`): four figures, then a
 * card per bounty entered with its runs, then the way to the open bounties.
 */
export function MyBountiesView({ data, t, locale, now }: { data: MyBounties; t: Messages; locale: Locale; now: number }) {
  const m = t.myBounties;
  const b = t.bounties;
  const n = (value: number) => formatNumber(value, locale);
  if (!data.entries.length) {
    return (
      <StateCard
        icon="trophy"
        title={m.empty.title}
        body={m.empty.body}
        actions={
          <Link href="/bounties" className={buttonClass('primary')}>
            <Icon name="trophy" className="" />
            {m.empty.browse}
          </Link>
        }
      />
    );
  }
  return (
    <>
      <StatTiles
        label={m.stats.label}
        items={[
          { value: n(data.stats.inReview), label: m.stats.inReview },
          { value: n(data.stats.paidOut), label: m.stats.paidOut },
          { value: n(data.stats.spent), label: m.stats.spent },
          { value: n(data.stats.entered), label: m.stats.entered },
        ]}
      />
      <div className="ui-bents">
        {data.entries.map((entry) => {
          const look = LOOK[entry.state];
          const waiting = entry.state === 'failed' && entry.cooldownEndsAt && new Date(entry.cooldownEndsAt).getTime() > now;
          return (
            <EntryCard
              key={entry.entryId}
              subject={<SubjectTag subject={entry.bounty.subject}>{b.subjects[entry.bounty.subject]}</SubjectTag>}
              badge={
                <Badge tone={look.tone} icon={look.icon}>
                  {entryBadgeWords(entry, m, locale)}
                </Badge>
              }
              title={textIn(entry.bounty.title, locale)}
              href={`/bounties/${entry.bounty.slug}`}
              snap={entry.snapshotAt ? fill(m.snap, { ree: entry.ree.name, date: formatShortDate(entry.snapshotAt, now, locale) }) : fill(m.noSnap, { ree: entry.ree.name })}
              runs={entry.runs.length ? <RunTable label={`${m.runs.label} · ${textIn(entry.bounty.title, locale)}`} head={m.runs} rows={entry.runs.map((run) => runRow(run, m, now, locale))} /> : undefined}
              foot={entryFootWords(entry, m, b, now, locale)}
              action={
                <Link href={`/bounties/${entry.bounty.slug}`} className={buttonClass(waiting || entry.runs.some((run) => isOpen(run.status)) ? 'primary' : 'secondary', { small: true })}>
                  {waiting && <Icon name="clock" className="" />}
                  {m.foot.view}
                  {!waiting && <Icon name="arrow" className="" />}
                </Link>
              }
            />
          );
        })}
      </div>
      <p className="myr-bounty-tip">
        <Icon name="trophy" className="" />
        <Link className="ui-link" href="/bounties">
          {m.browse}
          <Icon name="arrow" className="" />
        </Link>
      </p>
    </>
  );
}
