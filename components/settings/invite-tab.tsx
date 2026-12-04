import { inviteLink, invitePanelCopy } from '@/lib/domain/invites';
import { appBaseUrl } from '@/lib/http/cookies';
import type { InvitePanel } from '@/lib/services/invites';
import { INVITEES_SHOWN } from '@/lib/constants';
import { serverMessages } from '@/i18n/server';
import { fill, formatNumber, formatShortDate } from '@/i18n/format';
import { UserAvatar } from '@/components/ui/ree-avatar';
import { Section } from '@/components/account/parts';
import { CopyField } from '@/components/ui/kit/copy-field';
import { Note, StateCard } from '@/components/ui/kit/parts';
import './settings-tabs.css';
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
  const now = Date.now();
  const stats = [
    { label: p.stats.invited, value: n(panel.total) },
    { label: p.stats.withdrawable, value: n(panel.earnedWithdrawable) },
    { label: p.stats.gift, value: n(panel.earnedGift) },
  ];
  return (
    <>
      <Section title={t.account.invite.title}>
        <p className="acct-fine">{panel.inviteCredits > 0 ? fill(p.lede, { n: n(panel.inviteCredits) }) : p.ledeOff}</p>
        {copy.withdrawableNote && (
          <p className="acct-fine">
            {fill(p.withdrawableNote, { quota: n(panel.withdrawableQuota), cap: n(panel.ownCap) })}{' '}
            <Link href="/settings?tab=payouts" className="ui-link">
              {p.payoutLink}
            </Link>
          </p>
        )}
        {copy.withdrawableNote && identityClosed && <Note>{t.payouts.identity.closed.note}</Note>}
        {copy.status && (
          <Note tone={copy.status === 'closed' ? 'warn' : 'info'} icon={copy.status === 'closed' ? 'alert' : 'gift'}>
            {copy.status === 'closed'
              ? p.closed
              : copy.status === 'gift_only'
                ? p.giftOnly
                : copy.status === 'site_quota_used'
                  ? p.quotaUsed
                  : fill(p.ownCapReached, { cap: n(panel.ownCap) })}
          </Note>
        )}
        <CopyField label={p.code} value={panel.code} copyLabel={`${p.copy} · ${p.code}`} copied={p.copied} failed={p.copyFailed} />
        <CopyField label={p.link} value={link} copyLabel={p.copy} copied={p.copied} failed={p.copyFailed} />
        <dl className="set-stats">
          {stats.map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
        {copy.progress && <p className="acct-fine">{fill(p.ownProgress, { used: n(Math.min(panel.ownWithdrawable, panel.ownCap)), cap: n(panel.ownCap) })}</p>}
      </Section>

      <Section title={p.list}>
        {panel.invitees.length === 0 ? (
          <StateCard icon="users" title={p.empty} />
        ) : (
          <>
            <ul className="set-rows" role="list">
              {panel.invitees.map((invitee, index) => (
                <li key={index} className="set-row">
                  <div className="set-who">
                    <span className="set-av">
                      <UserAvatar name={invitee.name} avatar={invitee.avatarBlob} className="size-full" />
                    </span>
                    <span>
                      <b>{invitee.name}</b>
                      <small>
                        {fill(p.joined, { date: formatShortDate(invitee.createdAt, now, locale) })}
                        {invitee.giftReason && ` · ${p.giftReasons[invitee.giftReason]}`}
                      </small>
                    </span>
                  </div>
                  {invitee.rewardCredits > 0 ? (
                    <span className="set-reward">
                      <b>+{n(invitee.rewardCredits)}</b> {p.kinds[invitee.withdrawable ? 'withdrawable' : 'gift']}
                    </span>
                  ) : (
                    <span className="set-reward is-none">{p.noReward}</span>
                  )}
                </li>
              ))}
            </ul>
            {panel.total > INVITEES_SHOWN && <p className="acct-fine">{fill(p.more, { n: n(INVITEES_SHOWN) })}</p>}
          </>
        )}
      </Section>
    </>
  );
}
