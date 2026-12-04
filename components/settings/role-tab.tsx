import type { ReactNode } from 'react';
import { verificationChecks, type RoleMetrics, type UserRole } from '@/lib/domain/roles';
import type { VerificationOverview } from '@/lib/services/roles';
import { serverMessages } from '@/i18n/server';
import { fill, formatDateTime, formatNumber, formatShortDate } from '@/i18n/format';
import type { Messages } from '@/i18n';
import type { Locale } from '@/i18n/locale';
import { RoleApplication } from '@/components/settings/role-application';
import { Section } from '@/components/account/parts';
import { Icon } from '@/components/ui/icons';
import { Badge, Note, type Tone } from '@/components/ui/kit/parts';

/** The role as a badge: verified with a shield, official with a globe. */
function RoleTag({ t, role }: { t: Messages; role: UserRole }) {
  return (
    <span title={`${t.roles.badgeTitle}${t.roles.roles[role]}`}>
      <Badge tone={role === 'normal' ? undefined : 'ok'} icon={role === 'normal' ? undefined : role === 'official' ? 'globe' : 'shield'}>
        {t.roles.roles[role]}
      </Badge>
    </span>
  );
}

/** The official account's notice (prototype role-pages.js `officialNotice`), also shown in place of the payout card. */
export function OfficialNotice({ t }: { t: Messages }) {
  return (
    <Section title={t.roles.official.title}>
      <Note icon="globe">{t.roles.official.body}</Note>
    </Section>
  );
}

/**
 * `/settings?tab=role` (prototype role-pages.js `settings`): the role and
 * when it changed; then by role the official notice, the verified panel, or
 * the threshold beside the application form; then every application and
 * role change. The threshold is computed by the server and checked again
 * when the form is submitted.
 */
export async function RoleTab({ overview }: { overview: VerificationOverview }) {
  const { t, locale } = await serverMessages();
  const r = t.roles;
  const { role, access } = overview;
  const stateNote =
    access.reason === 'pending'
      ? r.apply.state.pending
      : access.reason === 'cooldown'
        ? fill(r.apply.state.cooldown, { date: access.retryAt ? formatDateTime(access.retryAt, locale) : '—' })
        : access.reason === 'disabled'
          ? r.apply.state.disabled
          : access.reason === 'role'
            ? r.apply.state.role
            : access.eligible
              ? r.apply.state.eligible
              : r.apply.state.requirements;
  return (
    <>
      <Section
        title={
          <>
            {r.summary.title} <RoleTag t={t} role={role} />
          </>
        }
      >
        <p className="acct-fine">{r.summary.note}</p>
        <p className="ui-small">{overview.roleChangedAt ? fill(r.summary.updated, { date: formatDateTime(overview.roleChangedAt, locale) }) : r.summary.default}</p>
      </Section>

      {role === 'official' ? (
        <OfficialNotice t={t} />
      ) : role === 'verified' ? (
        <Section title={r.verified.title}>
          <Note tone="ok" icon="shield">{r.verified.body}</Note>
        </Section>
      ) : (
        <div className="acct-pair is-top">
          <Section title={r.requirements.title}>
            <p className="acct-fine">{r.requirements.lede}</p>
            <Requirements t={t} locale={locale} metrics={overview.metrics} />
            <p className="acct-fine">{r.requirements.footnote}</p>
          </Section>
          <Section title={r.apply.title}>
            <RoleApplication eligible={access.eligible} note={stateNote} reason={access.reason} />
          </Section>
        </div>
      )}

      <History overview={overview} t={t} locale={locale} />
    </>
  );
}

/** The five checks with "值 / 目标" and what is still missing (prototype role-pages.js `checks`). */
function Requirements({ t, locale, metrics }: { t: Messages; locale: Locale; metrics: RoleMetrics }) {
  const q = t.roles.requirements;
  const n = (value: number) => formatNumber(value, locale);
  return (
    <ul className="acct-checks" role="list">
      {verificationChecks(metrics).map((check) => {
        const value =
          check.key === 'helpfulRate'
            ? check.value === null
              ? q.noFeedback
              : fill(q.rate, { rate: Math.round(check.value * 1000) / 10, count: n(metrics.feedbackCount) })
            : fill(q.value, { value: n(check.value ?? 0), target: n(check.target) });
        const missing = check.passed ? q.met : check.missing === null ? q.needFeedback : fill(q.missing[check.key], { n: n(check.missing) });
        return (
          <li key={check.key} className={check.passed ? 'is-met' : undefined}>
            <span role="img" aria-label={check.passed ? q.metLabel : q.pendingLabel}>
              <Icon name={check.passed ? 'check' : 'clock'} className="" />
            </span>
            <div>
              <b>{q.items[check.key]}</b>
              <small>{value}</small>
            </div>
            <Badge tone={check.passed ? 'ok' : 'mute'}>{missing}</Badge>
          </li>
        );
      })}
    </ul>
  );
}

function History({ overview, t, locale }: { overview: VerificationOverview; t: Messages; locale: Locale }) {
  const h = t.roles.history;
  const date = (value: Date) => formatDateTime(value, locale);
  const now = Date.now();
  const day = (value: Date) => formatShortDate(value, now, locale);
  const entries: { at: number; node: ReactNode }[] = [
    ...overview.requests.map((request) => ({
      at: request.createdAt.getTime(),
      node: (
        <article key={`request-${request.id}`} className="acct-entry">
          <b>
            {h.application} <StatusTag status={request.status} t={t} />
          </b>
          <small title={date(request.createdAt)}>{request.decidedAt ? fill(h.reviewed, { date: day(request.decidedAt) }) : day(request.createdAt)}</small>
          <p className="acct-fine acct-pre">{request.statement}</p>
          {request.links.length > 0 && (
            <p className="acct-fine acct-links">
              {h.links}:{' '}
              {request.links.map((link, index) => (
                <span key={link}>
                  {index > 0 && ' · '}
                  <a href={link} target="_blank" rel="noopener noreferrer nofollow">
                    {link}
                  </a>
                </span>
              ))}
            </p>
          )}
          {request.rejectedReason && (
            <p className="acct-reason">
              <b>{request.status === 'rejected' ? h.rejection : h.note}</b>
              <span className="acct-pre">{request.rejectedReason}</span>
            </p>
          )}
          {request.closedByRoleChange && <small>{h.closedByRole}</small>}
        </article>
      ),
    })),
    ...overview.events.map((event) => ({
      at: event.at.getTime(),
      node: (
        <article key={`event-${event.id}`} className="acct-entry">
          <b>{fill(h.roleChange, { from: t.roles.roles[event.from], to: t.roles.roles[event.to] })}</b>
          <small title={date(event.at)}>{day(event.at)}</small>
          {event.reason && <p className="acct-fine acct-pre">{event.reason}</p>}
        </article>
      ),
    })),
  ].sort((a, b) => b.at - a.at);
  return (
    <Section title={h.title}>
      {entries.length ? entries.map((entry) => entry.node) : <p className="acct-fine">{h.empty}</p>}
    </Section>
  );
}

const TONES: Record<'pending' | 'approved' | 'rejected' | 'closed', Tone | undefined> = { approved: 'ok', rejected: 'err', pending: 'info', closed: undefined };

function StatusTag({ status, t }: { status: 'pending' | 'approved' | 'rejected' | 'closed'; t: Messages }) {
  return <Badge tone={TONES[status]}>{t.roles.history.status[status]}</Badge>;
}
