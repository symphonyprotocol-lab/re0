import { inviteLink, invitePanelCopy } from '@/lib/domain/invites';
import { appBaseUrl } from '@/lib/http/cookies';
import type { InvitePanel } from '@/lib/services/invites';
import { INVITEES_SHOWN } from '@/lib/constants';
import { serverMessages } from '@/i18n/server';
import { fill, formatDate, formatNumber } from '@/i18n/format';
import { UserAvatar } from '@/components/ui/ree-avatar';
import { InviteCopy } from '@/components/settings/invite-copy';
import { Figures, Row, Section } from '@/components/account/parts';
import { Field, Input, Note } from '@/components/ui/kit/parts';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';

/**
 * `/settings?tab=invite` (docs/design/invitations.md): the account's code
 * and link, whether invitations count right now and whether they still pay
 * withdrawable credits, and who signed up through it with what each earned.
 * `identityClosed`: identity submissions are closed and this user is not
 * verified, which the note on payout conditions then says.
 */
export async function InviteTab({ panel, identityClosed }: { panel: InvitePanel; identityClosed: boolean }) {
  const { t, locale } = await serverMessages();
  const p = t.invites.panel;
  const n = (value: number) => formatNumber(value, locale);
  const link = inviteLink(appBaseUrl(), panel.code);
  /* One decision for every note, so they never contradict (a limit of 0 means gift credits only). */
  const copy = invitePanelCopy(panel);
  return (
    <>
      <Section title={t.account.invite.title}>
        <p>{panel.inviteCredits > 0 ? fill(p.lede, { n: n(panel.inviteCredits) }) : p.ledeOff}</p>
        {copy.withdrawableNote && (
          <p>
            {fill(p.withdrawableNote, { quota: n(panel.withdrawableQuota), cap: n(panel.ownCap) })}{' '}
            <Link href="/settings?tab=balance#payouts" className="ui-link">
              {p.payoutLink}
            </Link>
          </p>
        )}
        {copy.withdrawableNote && identityClosed && <Note>{t.payouts.identity.closed.note}</Note>}
        {copy.status && (
          <Note tone={copy.status === 'closed' ? 'warn' : 'info'} icon={copy.status === 'closed' ? 'pause' : 'gift'}>
            {copy.status === 'closed'
              ? p.closed
              : copy.status === 'gift_only'
                ? p.giftOnly
                : copy.status === 'site_quota_used'
                  ? p.quotaUsed
                  : fill(p.ownCapReached, { cap: n(panel.ownCap) })}
          </Note>
        )}
        <div className="acct-two">
          <Field id="invite-code" label={p.code}>
            <Input id="invite-code" readOnly value={panel.code} className="acct-mono" />
          </Field>
          <Field id="invite-link" label={p.link}>
            <Input id="invite-link" readOnly value={link} />
          </Field>
        </div>
        <div className="acct-acts">
          <InviteCopy link={link} />
        </div>
        <Figures
          items={[
            { label: p.stats.invited, value: n(panel.total) },
            { label: p.stats.withdrawable, value: n(panel.earnedWithdrawable) },
            { label: p.stats.gift, value: n(panel.earnedGift) },
          ]}
        />
        {copy.progress && <p className="ui-small">{fill(p.ownProgress, { used: n(Math.min(panel.ownWithdrawable, panel.ownCap)), cap: n(panel.ownCap) })}</p>}
      </Section>

      <Section title={p.list}>
        {panel.invitees.length === 0 ? (
          <p className="acct-none">{p.empty}</p>
        ) : (
          <>
            {panel.invitees.map((invitee, index) => (
              <Row
                key={index}
                icon={<UserAvatar name={invitee.name} avatar={invitee.avatarBlob} className="size-full" />}
                title={<strong>{invitee.name}</strong>}
                note={<p>{fill(p.joined, { date: formatDate(invitee.createdAt, locale) })}</p>}
              >
                <span className={`acct-amount${invitee.rewardCredits > 0 ? ' is-in' : ''}`}>
                  {invitee.rewardCredits > 0
                    ? `+${n(invitee.rewardCredits)} · ${p.kinds[invitee.withdrawable ? 'withdrawable' : 'gift']}${invitee.giftReason ? ` (${p.giftReasons[invitee.giftReason]})` : ''}`
                    : p.noReward}
                </span>
              </Row>
            ))}
            {panel.total > INVITEES_SHOWN && <p className="ui-small">{fill(p.more, { n: n(INVITEES_SHOWN) })}</p>}
          </>
        )}
      </Section>
    </>
  );
}
