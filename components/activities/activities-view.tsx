'use client';

import { useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { TASK_HREF, type InvitePanelCopy } from '@/lib/domain/invites';
import type { Activities } from '@/lib/services/task-rewards';
import type { CheckInStatus } from '@/lib/services/check-in';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDate, formatNumber } from '@/i18n/format';
import { useToast } from '@/components/ui/toast';
import { Row, Rows, Section } from '@/components/account/parts';
import { Icon, type IconName } from '@/components/ui/icons';
import { Badge, Button, buttonClass, Input, Note } from '@/components/ui/kit/parts';
import { InviteCopy } from '@/components/settings/invite-copy';

/** The invite block's figures, decided on the server with the invite tab's own rule (`invitePanelCopy`). */
export interface InviteSummary {
  credits: number;
  link: string;
  copy: InvitePanelCopy;
  ownWithdrawable: number;
  ownCap: number;
}

const TASK_ICON: Record<Activities['tasks'][number]['key'], IconName> = { signup: 'user', first_ree: 'ree', first_post: 'chat', first_helpful: 'thumbUp' };

/**
 * `/activities` (docs/design/invitations.md): the daily check-in, the
 * starter tasks and a short invite block. Never dismissed; it exists while an
 * activity is available (the page redirects otherwise), and says so when
 * nothing more can be claimed today.
 */
export function ActivitiesView({ activities, invite }: { activities: Activities; invite: InviteSummary }) {
  const { t, locale } = useI18n();
  const a = t.invites.activities;
  const n = (value: number) => formatNumber(value, locale);
  const tasks = activities.tasks;
  const done = tasks.filter((item) => item.done).length;
  /* Registering is always there and always done: with nothing else, no task pays anything now. */
  const noTasks = tasks.length === 1;
  return (
    <>
      {!activities.state.claimable && <Note tone="ok">{a.nothing}</Note>}

      <Section headingId="activities-check-in" title={a.checkIn.title}>
        <Rows>
          <CheckInRow status={activities.checkIn} othersAvailable={tasks.some((item) => !item.done)} />
        </Rows>
      </Section>

      <Section headingId="activities-tasks" title={a.tasks.title} aside={!noTasks && <span className="ui-small">{fill(a.tasks.progress, { done: n(done), total: n(tasks.length) })}</span>}>
        <p className="ui-small">{noTasks ? a.tasks.none : done === tasks.length ? a.tasks.allDone : t.account.activities.tasksLede}</p>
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
                  </Link>
                ) : (
                  <Badge tone="ok" icon="check">{a.done}</Badge>
                )}
              </Row>
            );
          })}
        </Rows>
      </Section>

      <InviteBlock invite={invite} />
    </>
  );
}

/** Today's check-in: the button while one is to be had, otherwise why not, with progress and the window's end. */
function CheckInRow({ status: initial, othersAvailable }: { status: CheckInStatus; othersAvailable: boolean }) {
  const { t, locale } = useI18n();
  const a = t.invites.activities;
  const c = a.checkIn;
  const toast = useToast();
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
      toast(fill(c.paid, { n: n(result.data.credits) }));
      /*
       * The balance, the note and the navigation dot follow -- unless that was
       * the last check-in and no task is left: the page would then be gone on
       * the refresh, so it keeps the finished state until the next navigation.
       */
      const checkInLeft = result.data.status?.state === 'available' || result.data.status?.state === 'done_today';
      if (checkInLeft || othersAvailable) router.refresh();
    } else if (!result.data.status) toast(c.failed);
  }
  const state = status.state;
  const date = formatDate(new Date(status.windowEndsAt), locale);
  const used = { used: n(status.used), max: n(status.maxDays) };
  const note =
    state === 'available'
      ? fill(c.body, { months: n(status.windowMonths), n: n(status.credits), max: n(status.maxDays) })
      : state === 'done_today'
        ? c.doneTodayNote
        : state === 'finished'
          ? fill(c.finishedNote, { max: n(status.maxDays) })
          : state === 'expired'
            ? fill(c.expiredNote, { months: n(status.windowMonths), date })
            : c.offNote;
  const open = state === 'available' || state === 'done_today';
  return (
    <Row
      item
      done={state !== 'available' && state !== 'off' && state !== 'expired'}
      icon={
        <span role="img" aria-label={state === 'available' ? a.pending : a.done}>
          <Icon name={state === 'available' ? 'gift' : state === 'off' || state === 'expired' ? 'clock' : 'check'} className="" />
        </span>
      }
      title={<strong>{open ? fill(c.progress, { ...used, date }) : state === 'off' && status.used === 0 ? c.off : fill(c.used, used)}</strong>}
      note={<p>{note}</p>}
    >
      {status.credits > 0 && open && <span className="acct-amount is-in">{fill(a.reward, { n: n(status.credits) })}</span>}
      {state === 'available' ? (
        <Button look="primary" small icon="gift" onClick={checkIn} busy={busy}>
          {busy ? c.busy : c.button}
        </Button>
      ) : (
        <Badge tone={state === 'done_today' || state === 'finished' ? 'ok' : undefined}>{state === 'done_today' ? c.doneToday : c[state]}</Badge>
      )}
    </Row>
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
    copy.status === 'closed'
      ? p.closed
      : copy.status === 'gift_only'
        ? p.giftOnly
        : copy.status === 'site_quota_used'
          ? p.quotaUsed
          : copy.status === 'own_cap_reached'
            ? fill(p.ownCapReached, { cap: n(invite.ownCap) })
            : null;
  return (
    <Section headingId="activities-invite" title={a.title}>
      <p>{invite.credits > 0 ? fill(withdrawableNow ? a.body : a.bodyGift, { n: n(invite.credits) }) : p.ledeOff}</p>
      {status && (
        <Note tone={copy.status === 'closed' ? 'warn' : 'info'} icon={copy.status === 'closed' ? 'pause' : 'gift'}>
          {status}
        </Note>
      )}
      {copy.progress && <p className="ui-small">{fill(p.ownProgress, { used: n(Math.min(invite.ownWithdrawable, invite.ownCap)), cap: n(invite.ownCap) })}</p>}
      {copy.status !== 'closed' && (
        <div className="acct-inline">
          <Input readOnly value={invite.link} aria-label={p.link} />
          <InviteCopy link={invite.link} />
        </div>
      )}
      <Link href="/settings?tab=invite" className="ui-link">
        {a.details}
        <Icon name="arrow" className="" />
      </Link>
    </Section>
  );
}
