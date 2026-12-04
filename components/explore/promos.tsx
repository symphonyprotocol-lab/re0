import type { ReactNode } from 'react';
import { ShareButton } from '@/components/content/share-button';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { buttonClass, Card, ReeMarkAvatar } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import { fill, formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import './explore.css';

export interface ChipRee {
  id: string;
  slug: string;
  name: string;
  avatarBlob: string | null;
  color: string;
}

/** A line of Rees, each a link to its page: the ones saved, or the most active. */
export function ReeStrip({ label, rees, all }: { label: string; rees: readonly ChipRee[]; all: { href: string; label: string } }) {
  if (rees.length === 0) return null;
  return (
    <nav className="xpl-strip" aria-label={label}>
      <span className="ui-small">{label}</span>
      {rees.map((ree) => (
        <Link key={ree.id} href={`/r/${ree.slug}`} className="ui-chip" title={ree.name}>
          <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={26} />
          <span>{ree.name}</span>
        </Link>
      ))}
      <Link href={all.href} className="ui-link">
        {all.label}
        <Icon name="arrow" className="" />
      </Link>
    </nav>
  );
}

function Promo({ icon, title, body, children }: { icon: 'share' | 'sparkle'; title: string; body: ReactNode; children: ReactNode }) {
  return (
    <Card className="xpl-promo">
      <span className="xpl-promo-icon" aria-hidden="true">
        <Icon name={icon} className="" />
      </span>
      <div>
        <h2 className="ui-h3">{title}</h2>
        <p>{body}</p>
        <div className="xpl-promo-acts">{children}</div>
      </div>
    </Card>
  );
}

/** What publishing a Ree can earn, and the way to make one. */
export function EarnPromo({ t, signedIn }: { t: Messages; signedIn: boolean }) {
  const e = t.discover.explore;
  return (
    <Promo
      icon="sparkle"
      title={e.banner}
      body={
        <>
          {e.bannerBody}{' '}
          <Link href="/pricing#faq-q5" className="ui-link">
            {e.bannerPayouts}
          </Link>
        </>
      }
    >
      <Link rel={signedIn ? undefined : 'nofollow'} href={signedIn ? '/rees/new' : `/login?returnTo=${encodeURIComponent('/rees/new')}`} className={buttonClass('secondary', { small: true })}>
        <Icon name="plus" className="" />
        {e.create}
      </Link>
    </Promo>
  );
}

/**
 * 分享: that every public Ree has a share page, with a real one to look at
 * (`example`). Signed in, the viewer's own public Ree to share, or the way
 * to make one, and, while invitations pay, what one pays (`inviteCredits`).
 */
export function SharePromo({ t, locale, signedIn, example, own, inviteCredits }: {
  t: Messages;
  locale: Locale;
  signedIn: boolean;
  example: { slug: string; url: string } | null;
  own: { name: string; slug: string } | null;
  inviteCredits: number | null;
}) {
  const s = t.discover.explore.railShare;
  return (
    <Promo icon="share" title={signedIn ? s.ownTitle : s.title} body={signedIn ? (own ? s.ownBody : s.noneBody) : s.body}>
      {signedIn &&
        (own ? (
          /* `ownShareableRee`: one of theirs that anyone can open. */
          <ShareButton ree={own} state="public" look="button" label={s.shareButton} named />
        ) : (
          <Link href="/rees/new" className="ui-link">
            {s.create}
            <Icon name="arrow" className="" />
          </Link>
        ))}
      {example && (
        <Link href={`/s/${example.slug}`} className="ui-link" title={example.url.replace(/^https?:\/\//, '')}>
          {signedIn ? s.exampleShort : s.example}
          <Icon name="arrow" className="" />
        </Link>
      )}
      {signedIn && inviteCredits !== null && (
        <Link href="/settings?tab=invite" className="ui-link">
          <Icon name="gift" className="" />
          {fill(s.inviteBody, { n: formatNumber(inviteCredits, locale) })}
        </Link>
      )}
    </Promo>
  );
}
