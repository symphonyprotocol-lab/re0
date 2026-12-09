'use client';

import type { ReactElement } from 'react';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { PUBLIC_QA_ASK_ANCHOR } from '@/lib/domain/public-qa';
import { RoleTag } from '@/components/content/bits';
import { FavoriteButton } from '@/components/content/favorite-button';
import { shareLink, type ShareState } from '@/components/content/share-state';
import { DefaultCover } from '@/components/rees/default-cover';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Badge, buttonClass, IconButton, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatRelative, plural } from '@/i18n/format';
import './ree-card.css';

/** A Ree without an answer yet says when it was listed, for this long. */
const LISTED_FOR_MS = 30 * 86_400_000;

/**
 * A Ree as a card shows it. `ReeCard` (lib/services/explore.ts) fits as it
 * is. Only the first ones are needed: a card leaves out what it is not
 * given, so a list with less to show needs no other component.
 */
export interface ReeCardData {
  id: string;
  slug: string;
  name: string;
  description: string;
  avatarBlob: string | null;
  color: string;
  coverBlob?: string | null;
  ownerId?: string;
  ownerName?: string;
  role?: string;
  category?: string;
  /** One answer, base fee included, and the owner's part of it. */
  price?: number;
  queryFee?: number;
  sources?: number;
  answers?: number;
  positiveRate?: number | null;
  asked7?: number;
  publicQa?: number;
  lastAnsweredAt?: string | null;
  createdAt?: Date | string;
  /** The passage that matched a search. */
  excerpt?: string | null;
}

/** A Ree's uploaded cover, else the default one. The place it goes in gives it its width and round corners. */
export function ReeCover({ ree }: { ree: Pick<ReeCardData, 'id' | 'name' | 'color' | 'coverBlob'> }) {
  return ree.coverBlob ? (
    // eslint-disable-next-line @next/next/no-img-element -- /media serves it at its own size
    <img src={`/media/${ree.coverBlob}`} alt="" loading="lazy" decoding="async" className="rcard-img" />
  ) : (
    <DefaultCover id={ree.id} name={ree.name} color={ree.color} />
  );
}

/**
 * A Ree in a grid: the cover and the name open its page; 提问 opens it at
 * its question box. `favorite`: undefined for a visitor; the viewer's own
 * Ree (`viewerId`) has no save button.
 *
 * It needs either `state` or `actions`. With `state`, the card has its own
 * share link, only when the Ree has a share page: `"public"` in a list
 * where every Ree is public and published, else `shareStateOf(ree)`.
 */
export function ReeCard({ ree, returnTo, favorite, viewerId, pinned = false, now, question, heading: Heading = 'h3', onOpen, onFavorite, onFavoriteSay, state, actions }: {
  ree: ReeCardData;
  /** The list it is in, where signing in to save it comes back to. */
  returnTo: string;
  favorite?: boolean;
  viewerId?: string;
  /** An administrator's 置顶, where the list is in the order that puts it first. */
  pinned?: boolean;
  /** When the page was rendered, so the server and the browser say the same "3 小时前". */
  now: number;
  /** A question it can be asked, in a bubble. */
  question?: string;
  heading?: 'h2' | 'h3';
  /** Before its page opens (the list remembers where it was). */
  onOpen?: () => void;
  /** See `FavoriteButton`'s `onChange`. */
  onFavorite?: (favorite: boolean) => void;
  /** See `FavoriteButton`'s `onSay`. */
  onFavoriteSay?: (said: { ok: boolean; text: string }) => void;
} & (
  | { state: ShareState; actions?: undefined }
  /** In place of 提问 and the share link: never nothing, so a card always has something to do. */
  | { actions: ReactElement; state?: undefined }
)) {
  const { t, locale } = useI18n();
  const c = t.discover.card;
  const toast = useToast();
  const n = (value: number) => formatNumber(value, locale);
  const share = async (from: ShareState) => {
    const link = shareLink(window.location.origin, ree.slug, from);
    if (link) await navigator.clipboard.writeText(link).then(() => toast(c.shareCopied), () => toast(t.common.errors.generic));
  };
  const href = `/r/${ree.slug}`;
  const category = ree.category && (t.common.categories[ree.category as keyof typeof t.common.categories] ?? ree.category);
  const ago = (value: Date | string) => formatRelative(value, now, locale, t.discover.public.qa.justNow);
  const time = ree.lastAnsweredAt
    ? fill(c.answeredAgo, { time: ago(ree.lastAnsweredAt) })
    : ree.createdAt && now - new Date(ree.createdAt).getTime() < LISTED_FOR_MS
      ? fill(c.listedAgo, { time: ago(ree.createdAt) })
      : null;
  return (
    <article className="ui-card is-link rcard" aria-label={ree.name}>
      {/* The name below is the link a keyboard or a screen reader uses. */}
      <Link href={href} className="rcard-cover" tabIndex={-1} aria-hidden="true" onClick={onOpen}>
        <ReeCover ree={ree} />
      </Link>
      {pinned && (
        <span className="rcard-pin">
          <Badge icon="pin">{c.pinned}</Badge>
        </span>
      )}
      {(!viewerId || ree.ownerId !== viewerId) && (
        <span className="rcard-fav">
          <FavoriteButton ree={ree} favorite={favorite} returnTo={returnTo} look="cover" onChange={onFavorite} onSay={onFavoriteSay} />
        </span>
      )}
      <div className="rcard-body">
        <div className="rcard-top">
          <span className="rcard-avatar">
            <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={44} />
          </span>
          <div className="rcard-id">
            <Heading>
              <Link href={href} title={fill(c.view, { name: ree.name })} onClick={onOpen}>
                {ree.name}
              </Link>
            </Heading>
            {ree.ownerName && (
              <p>
                <span>{ree.ownerName}</span>
                <RoleTag role={ree.role} />
              </p>
            )}
          </div>
        </div>
        {ree.description && <p className="rcard-intro">{ree.description}</p>}
        {ree.excerpt && <blockquote className="rcard-excerpt">{ree.excerpt}</blockquote>}
        {question && <p className="rcard-q">{question}</p>}
        <ul className="rcard-meta" aria-label={c.activity}>
          {ree.answers !== undefined && (
            <li title={c.answers}>
              <Icon name="chat" className="" />
              {fill(t.content.ree.answers, { n: n(ree.answers) })}
            </li>
          )}
          {ree.positiveRate !== undefined && (
            <li title={c.rating}>
              <Icon name="thumbUp" className="" />
              {ree.positiveRate === null ? t.content.ree.noRating : fill(t.content.ree.helpful, { n: ree.positiveRate })}
            </li>
          )}
          {ree.sources !== undefined && (
            <li>
              <Icon name="file" className="" />
              {fill(plural(ree.sources, c.sources), { n: n(ree.sources) })}
            </li>
          )}
          {ree.publicQa !== undefined && <li>{ree.publicQa > 0 ? fill(plural(ree.publicQa, c.publicQa), { n: n(ree.publicQa) }) : c.noPublicQa}</li>}
          {time && <li>{time}</li>}
          {Boolean(ree.asked7) && <li className="rcard-week">{fill(plural(ree.asked7!, c.weekQuestions), { n: n(ree.asked7!) })}</li>}
        </ul>
        <div className="rcard-foot">
          {category && <Badge>{category}</Badge>}
          {ree.price !== undefined && (
            <span className="rcard-price" title={ree.queryFee === undefined ? undefined : fill(c.priceTitle, { base: QUERY_BASE_FEE, fee: ree.queryFee })}>
              {n(ree.price)} {c.perAnswer}
            </span>
          )}
          <span className="rcard-acts">
            {state === undefined ? (
              actions
            ) : (
              <>
                {shareLink('', ree.slug, state) && <IconButton icon="share" flat label={c.share} onClick={() => void share(state)} />}
                <Link href={`${href}#${PUBLIC_QA_ASK_ANCHOR}`} className={buttonClass('secondary', { small: true })} aria-label={fill(c.askTitle, { name: ree.name })} onClick={onOpen}>
                  <Icon name="chat" className="" />
                  {c.ask}
                </Link>
              </>
            )}
          </span>
        </div>
      </div>
    </article>
  );
}
