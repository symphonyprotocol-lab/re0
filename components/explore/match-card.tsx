'use client';

import { QUERY_BASE_FEE } from '@/lib/constants';
import { PUBLIC_QA_ASK_ANCHOR } from '@/lib/domain/public-qa';
import type { ReeCard } from '@/lib/services/explore';
import { RoleTag } from '@/components/content/bits';
import { FavoriteButton } from '@/components/content/favorite-button';
import { ReeCover } from '@/components/content/ree-card';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Badge, buttonClass, IconButton, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import './explore.css';

/** A search result: the Ree, and the passage that matched (its introduction when it matched by name). */
export function MatchCard({ ree, best, returnTo, favorite, onFavorite, viewerId }: { ree: ReeCard; best: boolean; returnTo: string; favorite?: boolean; onFavorite?: (favorite: boolean) => void; viewerId?: string }) {
  const { t, locale } = useI18n();
  const c = t.discover.card;
  const x = t.explore;
  const toast = useToast();
  const n = (value: number) => formatNumber(value, locale);
  const own = ree.ownerId === viewerId;
  const href = `/r/${ree.slug}`;
  const category = t.common.categories[ree.category as keyof typeof t.common.categories] ?? ree.category;
  return (
    <article className="ui-card xpl-match" aria-label={ree.name}>
      <div className="xpl-match-head">
        <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={44} />
        <div className="xpl-match-id">
          <h3>
            <Link href={href} title={fill(c.view, { name: ree.name })}>
              {ree.name}
            </Link>
          </h3>
          <p>
            <span>{ree.ownerName}</span>
            <RoleTag role={ree.role} />
            {own && <Badge>{x.yours}</Badge>}
            {best && (
              <Badge tone="info" icon="sparkle">
                {x.best}
              </Badge>
            )}
          </p>
        </div>
        <div className="xpl-match-acts">
          {!own && <FavoriteButton ree={ree} favorite={favorite} returnTo={returnTo} onChange={onFavorite} />}
          <IconButton
            icon="share"
            flat
            label={c.share}
            onClick={() => void navigator.clipboard.writeText(`${window.location.origin}/s/${ree.slug}`).then(() => toast(c.shareCopied), () => toast(t.common.errors.generic))}
          />
          <Link href={`${href}#${PUBLIC_QA_ASK_ANCHOR}`} className={buttonClass('secondary', { small: true })} aria-label={fill(c.askTitle, { name: ree.name })}>
            <Icon name="chat" className="" />
            {c.ask}
          </Link>
        </div>
      </div>
      <div className="xpl-match-body">
        <div className="xpl-passage">
          {ree.excerpt ? (
            <>
              <span className="ui-micro">{x.passage}</span>
              <blockquote>{ree.excerpt}</blockquote>
            </>
          ) : (
            <p>{ree.description}</p>
          )}
        </div>
        {/* The name above is the link a keyboard or a screen reader uses. */}
        <Link href={href} className="xpl-match-cover" tabIndex={-1} aria-hidden="true">
          <ReeCover ree={ree} />
        </Link>
      </div>
      <ul className="xpl-match-meta" aria-label={c.activity}>
        <li>{category}</li>
        <li title={fill(c.priceTitle, { base: QUERY_BASE_FEE, fee: ree.queryFee })}>
          {n(ree.price)} {c.perAnswer}
        </li>
        <li>{fill(c.sources, { n: n(ree.sources) })}</li>
        <li title={c.answers}>{fill(t.content.ree.answers, { n: n(ree.answers) })}</li>
        <li title={c.rating}>{ree.positiveRate === null ? t.content.ree.noRating : fill(t.content.ree.helpful, { n: ree.positiveRate })}</li>
      </ul>
    </article>
  );
}
