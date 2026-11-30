import { Icon } from '@/components/ui/icons';
import { avatarImageUrl } from '@/lib/domain/ree';

/** The six default colors (prototype styles.css `.dot-avatar.*`). */
const COLORS: Record<string, string> = {
  default: 'bg-soft text-brand-blue border-[#e0eafa]',
  lilac: 'bg-[#f1edfb] text-[#9275bf] border-[#e8e1f5]',
  sand: 'bg-[#f9f4ec] text-[#a18a60] border-[#eee7da]',
  sage: 'bg-[#eaf4f0] text-[#5b8e7e] border-[#dfebe5]',
  rose: 'bg-[#faf0f0] text-[#b47e81] border-[#f2e5e5]',
  slate: 'bg-[#edf0f6] text-[#7589a9] border-[#e0e6ef]',
};

const SIZES = {
  sm: 'size-8 rounded-[9px] [&_svg]:size-[18px]',
  md: 'size-11 rounded-xl [&_svg]:size-[23px]',
  lg: 'size-16 rounded-2xl [&_svg]:size-8',
  xl: 'size-24 rounded-3xl [&_svg]:size-12',
};

/** `avatars/…` pathnames are served by /media; anything else is an external URL (OAuth). */
export const imageUrl = avatarImageUrl;

export function ReeAvatar({
  avatar,
  color,
  size = 'md',
  className = '',
}: {
  avatar?: string | null;
  color?: string | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const src = imageUrl(avatar);
  return (
    <span
      className={`relative inline-flex flex-none items-center justify-center overflow-hidden border ${COLORS[color ?? 'default'] ?? COLORS.default} ${SIZES[size]} ${className}`}
      aria-hidden="true"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="" className="size-full object-cover" /> : <Icon name="ree" />}
    </span>
  );
}

/**
 * Text as people see its characters: a joined emoji, a flag, or a letter and
 * its marks is one. Not `Intl.Segmenter`: its rules come with each runtime's
 * own Unicode version (and some browsers have none), so the server's initials
 * and the browser's could differ and fail hydration.
 */
const EXTEND = '[\\p{M}\\p{Emoji_Modifier}\\u200c\\uff9e\\uff9f\\u{e0020}-\\u{e007f}]';
const GRAPHEME = new RegExp(
  [
    '\\p{Regional_Indicator}{2}',
    `\\p{Extended_Pictographic}${EXTEND}*(?:\\u200d\\p{Extended_Pictographic}${EXTEND}*)*`,
    /* Hangul typed as separate letters. */
    '[\\u1100-\\u115f]+[\\u1160-\\u11a7]*[\\u11a8-\\u11ff]*',
    '.',
  ].map((base) => `${base}(?:${EXTEND}|\\u200d)*`).join('|'),
  'gsu',
);

/** First and last word's initials, else the first two letters (prototype profile.js `avatarInitials`); whole characters, never half an emoji. */
export function avatarInitials(name: string): string {
  const [first = ['R'], ...rest] = name.trim().split(/\s+/).filter(Boolean).map((word) => word.match(GRAPHEME) ?? []);
  const letters = rest.length ? [first[0], rest[rest.length - 1]![0]] : first.slice(0, 2);
  return letters.join('').toUpperCase();
}

export function UserAvatar({ avatar, name, className = 'size-8' }: { avatar?: string | null; name: string; className?: string }) {
  const src = imageUrl(avatar);
  return (
    <span className={`inline-flex flex-none items-center justify-center overflow-hidden rounded-full bg-[#e8eff9] text-[11px] font-[550] text-[#6e7a9b] ${className}`} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="" className="size-full object-cover" referrerPolicy="no-referrer" /> : avatarInitials(name)}
    </span>
  );
}
