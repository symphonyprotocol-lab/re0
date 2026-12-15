'use client';

import type { MouseEvent } from 'react';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { PUBLIC_QA_ASK_ANCHOR } from '@/lib/domain/public-qa';
import type { ReeCard as Card } from '@/lib/services/explore';
import { FavoriteButton } from '@/components/content/favorite-button';
import { ReeCover } from '@/components/content/ree-card';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { ReeTile } from '@/components/ui/kit/discover';
import { buttonClass, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { Tag } from '@/components/ui/kit/showcase';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';
import './explore.css';

/* Explore's cards (v47 explore()): a Ree's tile (the kit's ReeTile, filled in for Explore) and a search match (`.mcard`). */

/** Who made it: the name, and 官方 / 认证 / 你的. */
function Owner({ ree, own }: { ree: Card; own: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <span>{ree.ownerName}</span>
      {(ree.role === 'official' || ree.role === 'verified') && (
        <span title={fill(t.discover.roles.title, { role: t.discover.roles[ree.role] })}>
          <Tag tone={ree.role === 'official' ? 'ok' : 'mute'}>{ree.role === 'official' ? t.explore.official : t.discover.roles.verified}</Tag>
        </span>
      )}
      {own && <Tag>{t.explore.yours}</Tag>}
    </>
  );
}

function AskLink({ ree, onOpen }: { ree: Card; onOpen?: (event: MouseEvent) => void }) {
  const { t } = useI18n();
  return (
    <Link href={`/r/${ree.slug}#${PUBLIC_QA_ASK_ANCHOR}`} className={buttonClass('primary', { small: true })} aria-label={fill(t.discover.card.askItTitle, { name: ree.name })} onClick={onOpen}>
      <Icon name="chat" className="" />
      {t.explore.ask}
    </Link>
  );
}

/**
 * A Ree in Explore's grid: its cover, who made it, what it is about, a
 * question it can be asked, how it has done, and what one answer costs.
 * `favorite` undefined: a visitor. The viewer's own Ree has no 收藏.
 */
export function ExploreReeCard({ ree, returnTo, favorite, viewerId, onFavorite }: {
  ree: Card;
  returnTo: string;
  favorite?: boolean;
  viewerId?: string;
  onFavorite?: (favorite: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const x = t.explore;
  const n = (value: number) => formatNumber(value, locale);
  const href = `/r/${ree.slug}`;
  const own = ree.ownerId === viewerId;
  const category = t.common.categories[ree.category as keyof typeof t.common.categories] ?? ree.category;
  const avatar = { id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color };
  return (
    <ReeTile
      label={ree.name}
      href={href}
      cover={<ReeCover ree={ree} />}
      corner={own ? undefined : <FavoriteButton ree={ree} favorite={favorite} returnTo={returnTo} look="cover" onChange={onFavorite} />}
      avatar={<ReeMarkAvatar ree={avatar} size={44} />}
      name={<span title={fill(t.discover.card.view, { name: ree.name })}>{ree.name}</span>}
      owner={<Owner ree={ree} own={own} />}
      intro={ree.description || undefined}
      question={ree.question ?? undefined}
      meta={[
        { key: 'answers', icon: 'chat', label: fill(plural(ree.answers, x.answers), { n: n(ree.answers) }) },
        ...(ree.positiveRate !== null ? [{ key: 'helpful', icon: 'thumbUp' as const, label: fill(x.helpful, { n: ree.positiveRate }) }] : []),
        ...(ree.asked7 > 0 ? [{ key: 'week', hot: true, label: fill(x.week, { n: n(ree.asked7) }) }] : []),
      ]}
      foot={
        <>
          <Tag>{category}</Tag>
          <span className="xpl-price" title={ree.queryFee > 0 ? fill(x.priceFee, { base: QUERY_BASE_FEE, fee: ree.queryFee }) : fill(x.priceBase, { base: QUERY_BASE_FEE })}>
            {fill(x.price, { n: n(ree.price) })}
          </span>
          <span className="xpl-sp" />
          <AskLink ree={ree} />
        </>
      }
    />
  );
}

/** A search result: the Ree, and the passage that matched (its introduction when it matched by name). */
export function MatchCard({ ree, best, returnTo, favorite, onFavorite, viewerId }: { ree: Card; best: boolean; returnTo: string; favorite?: boolean; onFavorite?: (favorite: boolean) => void; viewerId?: string }) {
  const { t } = useI18n();
  const x = t.explore;
  const own = ree.ownerId === viewerId;
  const href = `/r/${ree.slug}`;
  return (
    <article className="xpl-mcard" aria-label={ree.name}>
      <div className="xpl-mcard-head">
        <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={44} />
        <div className="xpl-id">
          <h2>
            <Link href={href} title={fill(t.discover.card.view, { name: ree.name })}>
              {ree.name}
            </Link>
          </h2>
          <small>
            <Owner ree={ree} own={own} />
          </small>
        </div>
        {best && (
          <span className="xpl-best">
            <Icon name="sparkle" className="" />
            {x.best}
          </span>
        )}
        <span className="xpl-mc-acts">
          {!own && <FavoriteButton ree={ree} favorite={favorite} returnTo={returnTo} onChange={onFavorite} />}
          <AskLink ree={ree} />
        </span>
      </div>
      <div className="xpl-mcard-body">
        <div className="xpl-pass">
          {ree.excerpt ? (
            <>
              <span className="xpl-pass-l">{x.passage}</span>
              {ree.excerpt}
            </>
          ) : (
            ree.description
          )}
        </div>
        {/* The name above is the link a keyboard or a screen reader uses. */}
        <Link href={href} className="xpl-mcard-cov" tabIndex={-1} aria-hidden="true">
          <ReeCover ree={ree} />
        </Link>
      </div>
    </article>
  );
}
