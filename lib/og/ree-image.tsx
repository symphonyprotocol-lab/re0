import { ImageResponse } from 'next/og';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { OG_FONT_FAMILY, ogFonts, textOf } from '@/lib/og/font';
import { avatarData, Blobs, Chip, OG_SIZE, PAPER, ReeTile } from '@/lib/og/parts';
import { cardHeaders, notModified, SHORT_CACHE } from '@/lib/og/cache';
import { siteOpenGraphImage } from '@/lib/og/site-image';
import { fitLines, REE_CARD_DESCRIPTION_CHARS, reeCardVersion } from '@/lib/og/text';
import { OgWordmark } from '@/lib/og/wordmark';
import { publicReeBySlug, type PublicRee } from '@/lib/services/public-rees';

/**
 * The link preview of a public Ree (rebuild-proposal.md 2.6 "分享链接"),
 * drawn per Ree by `next/og` in the redesign's look (parts.tsx): its
 * avatar, name, description, price and how many sources it has. Both `/r/[slug]` and the
 * share page `/s/[slug]` name it, at one address (`/og/r/<slug>?v=…`,
 * lib/og/text.ts `reeCardPath`), so a link looks the same wherever it
 * lands and the picture is fetched once. Its words are English in either
 * language.
 */

const NAME = { size: 62, lines: 2 };
const DESCRIPTION = { size: 28, lines: 3 };
const AVATAR = 116;
/** The text column: 1200 less 72 a side, the avatar and its gap. */
const WIDTH = 1200 - 144 - AVATAR - 36;

export type ReeCardData = { id: string; name: string; color: string | null; image: string | null; description: string; price: string; facts: string };

export function ReeCard({ ree, font }: { ree: ReeCardData; font: boolean }) {
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 72, position: 'relative', background: PAPER.ground, color: PAPER.ink, fontWeight: 600, ...(font ? { fontFamily: OG_FONT_FAMILY } : {}) }}>
      <Blobs />
      <OgWordmark size={34} color={PAPER.ink} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 36 }}>
        <ReeTile id={ree.id} name={ree.name} color={ree.color} image={ree.image} size={AVATAR} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: WIDTH }}>
          <div style={{ display: 'block', lineClamp: NAME.lines, fontSize: NAME.size, fontWeight: 900, lineHeight: 1.14, letterSpacing: -1 }}>{fitLines(ree.name, WIDTH / NAME.size, NAME.lines, true)}</div>
          {ree.description && <div style={{ display: 'block', lineClamp: DESCRIPTION.lines, fontSize: DESCRIPTION.size, lineHeight: 1.45, color: PAPER.muted }}>{fitLines(ree.description, WIDTH / DESCRIPTION.size, DESCRIPTION.lines)}</div>}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 16 }}>
        {ree.price && (
          <Chip size={24} color={PAPER.coralText}>
            {ree.price}
          </Chip>
        )}
        {ree.facts && <Chip size={24}>{ree.facts}</Chip>}
      </div>
    </div>
  );
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * What the card draws of a Ree, with its avatar already read (`image`).
 * Everything here is in the card's version (lib/og/text.ts
 * `reeCardVersion`), so one address is one picture. How many answers the
 * Ree has given is not drawn: it grows with every answer, and a card
 * redrawn and fetched again each time said little more for it.
 */
export function reeCardData(ree: Pick<PublicRee, 'id' | 'name' | 'color' | 'description' | 'queryFee' | 'sources'>, image: string | null): ReeCardData {
  return {
    id: ree.id,
    name: ree.name,
    color: ree.color,
    image,
    description: ree.description.slice(0, REE_CARD_DESCRIPTION_CHARS),
    price: `${QUERY_BASE_FEE + ree.queryFee} credits / answer`,
    facts: count(ree.sources, 'source'),
  };
}

/**
 * `/og/r/[slug]`: the card. A Ree that is not public (private, taken down,
 * deleted, never there): the site's image, briefly cached, so a card
 * already shared shows that instead of a broken image. The current version
 * is kept (lib/og/cache.ts `CARD_CACHE`); an old or missing one gets the
 * current picture briefly; a request that already holds the current one
 * (`ifNoneMatch`) is answered 304 before the avatar or a font is fetched.
 * Without the font the card is drawn in the built-in one and not kept.
 */
export async function reeOpenGraphImage(slug: string, version: string | null = null, ifNoneMatch: string | null = null): Promise<Response> {
  const ree = await publicReeBySlug(slug);
  if (!ree) return siteOpenGraphImage('en', { 'Cache-Control': SHORT_CACHE });
  const current = reeCardVersion(ree);
  const unchanged = notModified(ifNoneMatch, current, version);
  if (unchanged) return unchanged;
  const data = reeCardData(ree, await avatarData(ree.avatarBlob));
  const fonts = await ogFonts(textOf(<ReeCard ree={data} font />));
  return new ImageResponse(<ReeCard ree={data} font={Boolean(fonts)} />, { ...OG_SIZE, fonts: fonts ?? undefined, headers: fonts ? cardHeaders(current, version) : { 'Cache-Control': SHORT_CACHE } });
}
