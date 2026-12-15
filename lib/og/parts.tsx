/*
 * What the site's, the Ree's and the posts' link previews share (1200×630,
 * `next/og`), in the redesign's look (app/globals.css `--color-re-*`, the
 * kit's chips, cards and avatars): the page's pale ground with its four soft
 * colour blobs in the corners (the home page's wall), white cards, ink text
 * and coral. Satori takes flex layouts and inline styles only.
 */

import { avatarImageUrl } from '@/lib/domain/ree';
import { avatarColor, reeInitials, type ReeMarkColor } from '@/lib/domain/ree-mark';
import { absoluteUrl } from '@/lib/seo';

export const OG_SIZE = { width: 1200, height: 630 };

export const PAPER = {
  ground: '#f7f8fc',
  card: '#ffffff',
  ink: '#20223a',
  muted: '#676b84',
  line: '#e6e8f2',
  dashed: '#d3d6e4',
  coral: '#ff5a3c',
  /** Coral text and fills under white text (`--color-re-coral-600`): the 500 is too light for either. */
  coralText: '#cb391d',
  coralSoft: '#fff0ec',
} as const;

/**
 * The edge of a white card or chip on the ground. The kit gives them a soft
 * shadow, but satori draws a shadow as a blur that costs a card a tenth of
 * a second or more each, so the cards take a hairline instead.
 */
export const EDGE = `1.5px solid ${PAPER.line}`;

/** The six avatar colours (globals.css `--color-re-c1`…`c6`), for a Ree without an uploaded avatar. */
const MARK_COLORS: Record<ReeMarkColor, string> = { c1: '#12b886', c2: '#3b8cff', c3: '#ff5c93', c4: '#f5a623', c5: '#8b6cff', c6: '#10b4c8' };

const INK = [0x20, 0x22, 0x3a];

/** A Ree's name colour: its colour darkened with ink, as the kit's `.ui-bubble-name` mixes it (45%). */
export function nameColor(id: string, color?: string | null): string {
  const hex = MARK_COLORS[avatarColor({ id, color })];
  const mixed = [1, 3, 5].map((at, index) => Math.round(parseInt(hex.slice(at, at + 2), 16) * 0.45 + INK[index]! * 0.55));
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

/*
 * The home page's wall blobs (`--color-re-blob-1`…`4`, `.wall` in the
 * mock-up), one in each corner. An SVG, which resvg draws: satori's own
 * radial gradients go dark where they fade out.
 */
const BLOBS = [
  { color: '#c9f7e4', cx: 0, cy: 40 },
  { color: '#ffe0ec', cx: 1200, cy: 10 },
  { color: '#d6ebff', cx: 1170, cy: 640 },
  { color: '#fff0bf', cx: 40, cy: 640 },
] as const;

/** The pale ground's four colour blobs, leaving the middle clear for the words. */
export function Blobs() {
  return (
    <svg width={OG_SIZE.width} height={OG_SIZE.height} viewBox={`0 0 ${OG_SIZE.width} ${OG_SIZE.height}`} style={{ position: 'absolute', left: 0, top: 0 }}>
      <defs>
        {BLOBS.map(({ color }, index) => (
          <radialGradient key={color} id={`blob${index}`}>
            <stop offset="0" stopColor={color} stopOpacity={1} />
            <stop offset="0.55" stopColor={color} stopOpacity={0.6} />
            <stop offset="1" stopColor={color} stopOpacity={0} />
          </radialGradient>
        ))}
      </defs>
      {BLOBS.map(({ color, cx, cy }, index) => (
        <ellipse key={color} cx={cx} cy={cy} rx={380} ry={330} fill={`url(#blob${index})`} />
      ))}
    </svg>
  );
}

/**
 * A Ree's avatar as the site draws it (kit `ReeMarkAvatar`): its image
 * (already a data URL: satori fails the whole card on an image it cannot
 * load), else two letters of its name in white on its colour
 * (`avatarColor`), in a circle. `ring` draws a border, for avatars stacked
 * on each other.
 */
export function ReeTile({ id, name, color, image, size, ring }: { id: string; name: string; color?: string | null; image?: string | null; size: number; ring?: string }) {
  /* Satori reads every style value as a string: no key at all without a ring. */
  const border = ring ? { border: `3px solid ${ring}` } : {};
  if (image) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={image} alt="" width={size} height={size} style={{ width: size, height: size, borderRadius: 999, ...border, objectFit: 'cover', flexShrink: 0 }} />;
  }
  return (
    <div style={{ width: size, height: size, borderRadius: 999, background: MARK_COLORS[avatarColor({ id, color })], ...border, color: '#ffffff', fontSize: Math.round(size * 0.32), fontWeight: 900, lineHeight: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
      {reeInitials(name)}
    </div>
  );
}

/** A small rounded label: the kit's chip, white on the ground with a hairline, or in the given colours. */
export function Chip({ children, size = 20, color = PAPER.ink, background = PAPER.card }: { children: string; size?: number; color?: string; background?: string }) {
  return <div style={{ display: 'flex', fontSize: size, fontWeight: 800, padding: `${Math.round(size * 0.35)}px ${Math.round(size * 0.85)}px`, borderRadius: 999, background, color, ...(background === PAPER.card ? { border: EDGE } : {}) }}>{children}</div>;
}

/**
 * A Ree's uploaded avatar as a data URL, or null for its color: satori
 * fails the whole card on an image it cannot fetch or decode (it reads
 * PNG and JPEG), so it gets only what was fetched and checked here.
 */
const AVATAR_MAX_BYTES = 2_000_000;

export async function avatarData(avatar: string | null): Promise<string | null> {
  const url = avatarImageUrl(avatar);
  if (!url) return null;
  try {
    const response = await fetch(url.startsWith('/') ? absoluteUrl(url) : url, { signal: AbortSignal.timeout(2_000) });
    const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    if (!response.ok || !['image/png', 'image/jpeg'].includes(type) || Number(response.headers.get('content-length') ?? 0) > AVATAR_MAX_BYTES) return null;
    const body = Buffer.from(await response.arrayBuffer());
    return body.length > 0 && body.length <= AVATAR_MAX_BYTES ? `data:${type};base64,${body.toString('base64')}` : null;
  } catch {
    return null;
  }
}
