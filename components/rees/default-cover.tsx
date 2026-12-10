import type { CSSProperties } from 'react';
import { avatarColor, reeInitials } from '@/lib/domain/ree-mark';
import './default-cover.css';

/** Where the pattern's six knowledge nodes sit on the 160 × 90 canvas. */
const NODES = [0, 1, 2, 3, 4, 5].map((index) => `translate(${-10 + index * 34} ${index % 2 ? 40 : 6}) scale(1.4)`);

/**
 * The 16:9 cover of a Ree without an uploaded one (design v45): a light
 * gradient of its avatar's colour, a faint pattern of knowledge nodes and its
 * avatar's two letters (lib/domain/ree-mark.ts), in ink so they can be read
 * on every colour. Like an uploaded cover's image it is decorative unless
 * `alt` names it. `className` can change its shape (it crops like
 * `object-fit: cover`); it needs no data beyond the Ree's id, name and colour.
 */
export function DefaultCover({ id, name, color, alt = '', className = '' }: { id: string; name: string; color?: string | null; alt?: string; className?: string }) {
  return (
    <span
      className={`default-cover ${className}`}
      style={{ '--cover': `var(--color-re-${avatarColor({ id, color })})`, '--cover-ink': 'var(--color-re-ink)' } as CSSProperties}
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
      <span aria-hidden="true">{reeInitials(name)}</span>
    </span>
  );
}
