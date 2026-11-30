import type { CSSProperties } from 'react';
import type { ReeColor } from '@/lib/constants';
import { avatarInitials } from '@/components/ui/ree-avatar';
import './default-cover.css';

/** Design v45's six avatar colours, in the order of `REE_COLORS`. */
const COVER_COLORS: Record<ReeColor, string> = {
  default: '#8b6cff',
  lilac: '#c9b6ff',
  sand: '#e7c995',
  sage: '#9ccfa9',
  rose: '#f3a7b9',
  slate: '#9aa3b8',
};

/** Where the pattern's six knowledge nodes sit on the 160 × 90 canvas. */
const NODES = [0, 1, 2, 3, 4, 5].map((index) => `translate(${-10 + index * 34} ${index % 2 ? 40 : 6}) scale(1.4)`);

/**
 * The 16:9 cover of a Ree without an uploaded one (design v45): a light
 * gradient of its avatar colour, a faint pattern of knowledge nodes and its
 * name's two letters. Like an uploaded cover's image it is decorative unless
 * `alt` names it. `className` can change its shape (it crops like
 * `object-fit: cover`); it needs no data beyond the Ree's name and colour.
 */
export function DefaultCover({ name, color, alt = '', className = '' }: { name: string; color?: string | null; alt?: string; className?: string }) {
  const cover = COVER_COLORS[color as ReeColor] ?? COVER_COLORS.default;
  return (
    <span
      className={`default-cover ${className}`}
      style={{ '--cover': cover } as CSSProperties}
      {...(alt ? { role: 'img', 'aria-label': alt } : { 'aria-hidden': true })}
    >
      <svg viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <g fill="none" stroke="#fff" strokeWidth="2" opacity="0.55">
          {NODES.map((transform) => (
            <g key={transform} transform={transform}>
              <circle cx="12" cy="12" r="3" fill="#fff" stroke="none" />
              <path d="M8.3 5.1a7.8 7.8 0 0 1 10.6 10.6M15.7 18.9A7.8 7.8 0 0 1 5.1 8.3" />
              <circle cx="6" cy="6" r="1.7" fill="#fff" stroke="none" />
              <circle cx="18" cy="18" r="1.7" fill="#fff" stroke="none" />
            </g>
          ))}
        </g>
      </svg>
      <span aria-hidden="true">{avatarInitials(name)}</span>
    </span>
  );
}
