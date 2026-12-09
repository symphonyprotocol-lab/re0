/*
 * What the site's and the posts' link previews share (1200×630, `next/og`):
 * a white ground with the brand's faint rings, the ink and blue of
 * globals.css, and a Ree's avatar as the site draws it. Satori takes flex
 * layouts and inline styles only.
 */

import { avatarColor, reeInitials, type ReeMarkColor } from '@/lib/domain/ree-mark';

export const OG_SIZE = { width: 1200, height: 630 };

export const PAPER = {
  background: '#ffffff',
  ink: '#14213d',
  body: '#4b5f80',
  muted: '#7b8ba6',
  accent: '#127ee3',
  soft: '#f5f8fe',
  tint: '#e9f2fd',
  line: '#e0eafa',
  dashed: '#bfd3f0',
  ring: 'rgba(18,126,227,0.13)',
} as const;

/** The six avatar colours (globals.css `--color-re-c1`…`c6`), for a Ree without an uploaded avatar. */
const MARK_COLORS: Record<ReeMarkColor, string> = { c1: '#12b886', c2: '#3b8cff', c3: '#ff5c93', c4: '#f5a623', c5: '#8b6cff', c6: '#10b4c8' };

/** The two rings in the corner, as on the Ree card, on white. */
export function Rings() {
  return (
    <>
      <div style={{ position: 'absolute', width: 620, height: 620, right: -200, top: -330, borderRadius: 999, border: `2px solid ${PAPER.ring}` }} />
      <div style={{ position: 'absolute', width: 820, height: 820, right: -420, bottom: -600, borderRadius: 999, border: `2px dashed ${PAPER.ring}` }} />
    </>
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
    <div style={{ width: size, height: size, borderRadius: 999, background: MARK_COLORS[avatarColor({ id, color })], ...border, color: '#ffffff', fontSize: Math.round(size * 0.32), fontWeight: 700, lineHeight: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
      {reeInitials(name)}
    </div>
  );
}

/** A small rounded label. */
export function Chip({ children, size = 20, color = PAPER.body, background = PAPER.soft }: { children: string; size?: number; color?: string; background?: string }) {
  return <div style={{ display: 'flex', fontSize: size, padding: `${Math.round(size * 0.3)}px ${Math.round(size * 0.85)}px`, borderRadius: 999, background, color }}>{children}</div>;
}
