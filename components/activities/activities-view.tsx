'use client';

import { useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { TASK_HREF, type InvitePanelCopy } from '@/lib/domain/invites';
import type { Activities } from '@/lib/services/task-rewards';
import type { CheckInStatus } from '@/lib/services/check-in';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatShortDate } from '@/i18n/format';
import { Row, Rows, Section } from '@/components/account/parts';
import { Icon, type IconName } from '@/components/ui/icons';
import { Badge, Button, buttonClass, Note } from '@/components/ui/kit/parts';
import { CopyField } from '@/components/ui/kit/copy-field';

/** The invite block's figures, decided on the server with the invite tab's own rule (`invitePanelCopy`). */
export interface InviteSummary {
  credits: number;
  link: string;
  copy: InvitePanelCopy;
  ownWithdrawable: number;
  ownCap: number;
}

const TASK_ICON: Record<Activities['tasks'][number]['key'], IconName> = { signup: 'user', first_ree: 'book', first_post: 'msg', first_helpful: 'thumbUp' };

/**
 * `/activities` (docs/design/invitations.md, v47 活动): the daily check-in,
 * the starter tasks and a short invite block. Never dismissed; it exists
 * while an activity is available (the page redirects otherwise), and says so
 * when nothing more can be claimed today. A check-in's outcome is a note at
 * the top.
 */
export function ActivitiesView({ activities, invite }: { activities: Activities; invite: InviteSummary }) {
  const { t, locale } = useI18n();
  const a = t.invites.activities;
  const n = (value: number) => formatNumber(value, locale);
  const tasks = activities.tasks;
  const done = tasks.filter((item) => item.done).length;
  /* Registering is always there and always done: with nothing else, no task pays anything now. */
  const noTasks = tasks.length === 1;
  const [outcome, setOutcome] = useState<{ paid: number } | 'failed' | null>(null);
  return (
    <>
      {outcome === 'failed' ? (
        <Note tone="err" icon="alert" role="alert">
          {a.checkIn.failed}
        </Note>
      ) : outcome ? (
        <Note tone="ok" icon="check" role="status">
          {fill(a.checkIn.paid, { n: n(outcome.paid) })}
        </Note>
      ) : (
        !activities.state.claimable && (
          <Note tone="ok" icon="check">
            {a.nothing}
          </Note>
        )
      )}

      <CheckIn status={activities.checkIn} othersAvailable={tasks.some((item) => !item.done)} onOutcome={setOutcome} />

      <Section
        headingId="activities-tasks"
        title={a.tasks.title}
        className="is-act"
        aside={!noTasks && <span className="acct-fine">{fill(a.tasks.progress, { done: n(done), total: n(tasks.length) })}</span>}
      >
        <p className="acct-fine">{noTasks ? a.tasks.none : done === tasks.length ? a.tasks.allDone : t.account.activities.tasksLede}</p>
        {!noTasks && (
          <Rows>
            {tasks.map((item) => {
              const copy = a.tasks.items[item.key];
              return (
                <Row
                  item
                  key={item.key}
                  done={item.done}
                  icon={
                    <span role="img" aria-label={item.done ? a.done : a.pending}>
                      <Icon name={item.done ? 'check' : TASK_ICON[item.key]} className="" />
                    </span>
                  }
                  title={<strong>{copy.title}</strong>}
                  note={<p>{copy.body}</p>}
                >
                  {item.credits !== null && <span className="acct-amount is-in">{fill(a.reward, { n: n(item.credits) })}</span>}
                  {item.key !== 'signup' && !item.done ? (
                    <Link href={TASK_HREF[item.key]} className={buttonClass('secondary', { small: true })}>
                      {a.go}
                      <Icon name="arrow" className="" />
                    </Link>
                  ) : (
                    <Badge tone="ok" icon="check">
                      {a.done}
                    </Badge>
                  )}
                </Row>
              );
            })}
          </Rows>
        )}
      </Section>

      <InviteBlock invite={invite} />
    </>
  );
}

/**
 * Today's check-in: its progress and the window's end beside the heading,
 * then one line -- the button while one is to be had, otherwise how it stands.
 */
function CheckIn({ status: initial, othersAvailable, onOutcome }: { status: CheckInStatus; othersAvailable: boolean; onOutcome: (outcome: { paid: number } | 'failed') => void }) {
  const { t, locale } = useI18n();
  const a = t.invites.activities;
  const c = a.checkIn;
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [busy, setBusy] = useState(false);
  const n = (value: number) => formatNumber(value, locale);
  async function checkIn() {
    setBusy(true);
    const result = await api<{ ok?: boolean; credits?: number; status?: CheckInStatus }>('/api/account/check-in', { method: 'POST' });
    setBusy(false);
    if (result.data.status) setStatus({ ...result.data.status, windowEndsAt: new Date(result.data.status.windowEndsAt) });
    if (result.ok && result.data.credits) {
      onOutcome({ paid: result.data.credits });
      /*
       * The balance, the note and the navigation dot follow -- unless that was
       * the last check-in and no task is left: the page would then be gone on
       * the refresh, so it keeps the finished state until the next navigation.
       */
      const checkInLeft = result.data.status?.state === 'available' || result.data.status?.state === 'done_today';
      if (checkInLeft || othersAvailable) router.refresh();
    } else if (!result.data.status) onOutcome('failed');
  }
  const state = status.state;
  const date = formatShortDate(new Date(status.windowEndsAt), Date.now(), locale);
  const used = { used: n(status.used), max: n(status.maxDays) };
  const open = state === 'available' || state === 'done_today';
  const today = state === 'done_today';
  const title = state === 'available' ? c.title : today ? c.doneToday : state === 'off' && status.used === 0 ? c.off : c[state];
  const note =
    state === 'available'
      ? fill(c.body, { months: n(status.windowMonths), n: n(status.credits), max: n(status.maxDays) })
      : today
        ? c.doneTodayNote
        : state === 'finished'
          ? fill(c.finishedNote, { max: n(status.maxDays) })
          : state === 'expired'
            ? fill(c.expiredNote, { months: n(status.windowMonths), date })
            : c.offNote;
  const aside = open ? fill(c.progress, { ...used, date }) : state === 'finished' ? fill(c.used, used) : null;
  return (
    <Section headingId="activities-check-in" title={c.title} className="is-act" aside={aside && <span className="acct-fine">{aside}</span>}>
      <Row
        done={today || state === 'finished'}
        icon={
          <span role="img" aria-label={state === 'available' ? a.pending : a.done}>
            <Icon name={today || state === 'finished' ? 'check' : open ? 'gift' : 'clock'} className="" />
          </span>
        }
        title={<strong>{title}</strong>}
        note={<p>{note}</p>}
      >
        {open && status.credits > 0 && <span className="acct-amount is-in">{fill(a.reward, { n: n(status.credits) })}</span>}
        {state === 'available' ? (
          <Button look="primary" small icon={busy ? 'loader' : 'gift'} onClick={checkIn} disabled={busy}>
            {busy ? c.busy : c.button}
          </Button>
        ) : (
          today && (
            <Badge tone="ok" icon="check">
              {a.done}
            </Badge>
          )
        )}
      </Row>
    </Section>
  );
}

/** A short invite block: what an invitation pays, the account's own progress, the link; the full tab is in settings. */
function InviteBlock({ invite }: { invite: InviteSummary }) {
  const { t, locale } = useI18n();
  const a = t.invites.activities.invite;
  const p = t.invites.panel;
  const n = (value: number) => formatNumber(value, locale);
  const { copy } = invite;
  const withdrawableNow = copy.withdrawableNote && copy.status === null;
  const status =
    copy.status === 'gift_only'
      ? p.giftOnly
      : copy.status === 'site_quota_used'
        ? p.quotaUsed
        : copy.status === 'own_cap_reached'
          ? fill(p.ownCapReached, { cap: n(invite.ownCap) })
          : copy.progress
            ? fill(p.ownProgress, { used: n(Math.min(invite.ownWithdrawable, invite.ownCap)), cap: n(invite.ownCap) })
            : null;
  const details = (
    <Link href="/settings?tab=invite" className="ui-link">
      {a.details}
      <Icon name="arrow" className="" />
    </Link>
  );
  return (
    <Section headingId="activities-invite" title={a.title} className="is-act">
      {copy.status === 'closed' ? (
        <Note tone="warn" icon="pause">
          {p.closed}
        </Note>
      ) : (
        <>
          <p className="acct-fine">{invite.credits > 0 ? fill(withdrawableNow ? a.body : a.bodyGift, { n: n(invite.credits) }) : p.ledeOff}</p>
          {status && <Note icon="users">{status}</Note>}
          <CopyField label={p.link} value={invite.link} copyLabel={p.copy} copied={p.copied} failed={p.copyFailed} />
        </>
      )}
      {details}
    </Section>
  );
}
