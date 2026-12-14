import { ImageResponse } from 'next/og';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { OG_FONT_FAMILY, ogFonts, textOf } from '@/lib/og/font';
import { avatarData, Blobs, Chip, OG_SIZE, PAPER, ReeTile } from '@/lib/og/parts';
import { fitLines } from '@/lib/og/text';
import { OgWordmark } from '@/lib/og/wordmark';
import { publicReeBySlug } from '@/lib/services/public-rees';

/**
 * The link preview of a public Ree (rebuild-proposal.md 2.6 "分享链接"),
 * drawn per Ree by `next/og` in the redesign's look (parts.tsx): its
 * avatar, name, description, price and figures. Both `/r/[slug]` and the
 * share page `/s/[slug]` use it, so a link looks the same wherever it lands.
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

export async function reeOpenGraphImage(slug: string): Promise<ImageResponse> {
  const ree = await publicReeBySlug(slug);
  const data: ReeCardData = {
    id: ree?.id ?? slug,
    name: ree?.name ?? 'RE0',
    color: ree?.color ?? null,
    image: ree ? await avatarData(ree.avatarBlob) : null,
    description: (ree?.description ?? '').slice(0, 240),
    price: ree ? `${QUERY_BASE_FEE + ree.queryFee} credits / answer` : '',
    facts: ree ? `${count(ree.sources, 'source')} · ${count(ree.answers, 'answer')}` : '',
  };
  const fonts = await ogFonts(textOf(<ReeCard ree={data} font />));
  return new ImageResponse(<ReeCard ree={data} font={Boolean(fonts)} />, { ...OG_SIZE, fonts: fonts ?? undefined });
}
