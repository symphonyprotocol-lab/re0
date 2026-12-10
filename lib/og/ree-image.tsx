import { ImageResponse } from 'next/og';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { ogFonts } from '@/lib/og/font';
import { OG_SIZE } from '@/lib/og/parts';
import { OgWordmark } from '@/lib/og/wordmark';
import { publicReeBySlug } from '@/lib/services/public-rees';

/**
 * The link preview of a public Ree (rebuild-proposal.md 2.6 "分享链接"),
 * drawn per Ree by `next/og`: its name, description, price and figures. Both `/r/[slug]` and the share page `/s/[slug]` use it, so a link looks
 * the same wherever it lands.
 */
export async function reeOpenGraphImage(slug: string): Promise<ImageResponse> {
  const ree = await publicReeBySlug(slug);
  const name = ree?.name ?? 'RE0';
  const description = (ree?.description ?? '').slice(0, 120);
  const price = ree ? `${QUERY_BASE_FEE + ree.queryFee} credits / answer` : '';
  const facts = ree ? `${ree.sources} sources · ${ree.answers} answers` : '';
  const fonts = await ogFonts(`${name}${description}${price}${facts}`, [700]);
  const font = Boolean(fonts);
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 72, background: 'linear-gradient(135deg, #0b1a4a 0%, #091135 55%, #123a7a 100%)', color: 'white', ...(font ? { fontFamily: 'Noto Sans SC' } : {}) }}>
        <OgWordmark size={36} color="white" />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ fontSize: 68, fontWeight: 700, lineHeight: 1.1 }}>{name}</div>
          {description && <div style={{ fontSize: 30, opacity: 0.75, lineHeight: 1.4 }}>{description}</div>}
        </div>
        <div style={{ display: 'flex', gap: 24, fontSize: 26, opacity: 0.85 }}>
          {price && <div style={{ padding: '10px 20px', borderRadius: 999, background: 'rgba(255,255,255,0.12)' }}>{price}</div>}
          {facts && <div style={{ padding: '10px 20px', borderRadius: 999, background: 'rgba(255,255,255,0.12)' }}>{facts}</div>}
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts: fonts ?? undefined },
  );
}
