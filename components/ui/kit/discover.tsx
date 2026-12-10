'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import './discover.css';

/*
 * The mock-up's browsing parts (v47), first drawn for Explore and shared so
 * another page (我的 Ree, 我的收藏, the Ree page, 通知 …) uses these instead
 * of its own copy: a Ree's tile and the grid of them, a row of filter
 * chips, the sort pill, the shapes of a loading tile, and the empty state
 * that shows the question nobody answered. Their styles are in
 * discover.css; docs/design/redesign-build.md lists them.
 */

/** Tiles three across, two under 1100px, one on a phone. */
export function TileGrid({ id, label, busy, className, children }: { id?: string; label?: string; busy?: boolean; className?: string; children: ReactNode }) {
  return (
    <div id={id} className={`ui-tiles${className ? ` ${className}` : ''}`} role={label ? 'group' : undefined} aria-label={label} aria-busy={busy || undefined}>
      {children}
    </div>
  );
}

/**
 * A Ree as a tile (v47 `.rcard`): its cover, a corner button on it (收藏),
 * its avatar over the cover's edge, name and who made it, then what it is,
 * an example question, a line of figures, and a footer.
 *
 * `cover` is the picture (the name is the link a keyboard uses; the cover
 * repeats it for the mouse). `coverBadges`: state badges on the cover's
 * corner (an owner's 草稿 / 公开). `foot`: the footer's contents, e.g. the
 * category, the price and 问它, or an owner's 知识库 · 统计 · 设置.
 *
 * `variant="owner"` is the mock-up's `.rcard.ocard` (我的 Ree): the same
 * tile with tighter gaps and a footer menu that opens upwards. `children`
 * are rows of its own between the figures and the footer (an owner's
 * status line and figures).
 */
export function ReeTile({ label, href, cover, corner, coverBadges, avatar, name, owner, intro, question, meta, foot, variant, children }: {
  label: string;
  href: string;
  cover: ReactNode;
  corner?: ReactNode;
  coverBadges?: ReactNode;
  avatar: ReactNode;
  name: ReactNode;
  owner?: ReactNode;
  intro?: ReactNode;
  question?: ReactNode;
  /** Short figures, each with its icon; `hot` marks one in coral. */
  meta?: readonly { key: string; icon?: IconName; hot?: boolean; label: ReactNode }[];
  foot?: ReactNode;
  variant?: 'owner';
  children?: ReactNode;
}) {
  return (
    <article className={`ui-tile${variant === 'owner' ? ' is-owner' : ''}`} aria-label={label}>
      <Link href={href} className="ui-tile-cov" tabIndex={-1} aria-hidden="true">
        {cover}
      </Link>
      {coverBadges && <span className="ui-tile-badges">{coverBadges}</span>}
      {corner && <span className="ui-tile-corner">{corner}</span>}
      <div className="ui-tile-body">
        <div className="ui-tile-top">
          <span className="ui-tile-av">{avatar}</span>
          <div className="ui-tile-id">
            <h3>
              <Link href={href}>{name}</Link>
            </h3>
            {owner && <small>{owner}</small>}
          </div>
        </div>
        {intro && <p className="ui-tile-intro">{intro}</p>}
        {question && (
          <p className="ui-tile-q">
            <span>{question}</span>
          </p>
        )}
        {meta && meta.length > 0 && (
          <ul className="ui-tile-meta">
            {meta.map((item) => (
              <li key={item.key} className={item.hot ? 'is-hot' : undefined}>
                {item.icon && <Icon name={item.icon} className="" />}
                {item.label}
              </li>
            ))}
          </ul>
        )}
        {children}
        {foot && <div className="ui-tile-foot">{foot}</div>}
      </div>
    </article>
  );
}

/** A tile's or a post's shape while it loads. Purely visual: say it is loading once for the whole list. */
export function TileSkeleton({ post = false }: { post?: boolean }) {
  if (post) {
    return (
      <div className="ui-tile-skel is-post" aria-hidden="true">
        <i className="s1" />
        <i className="s4" />
        <i className="s5" />
      </div>
    );
  }
  return (
    <div className="ui-tile-skel" aria-hidden="true">
      <div className="ui-tile-skel-row">
        <i className="sav" />
        <span>
          <i className="s1" />
          <i className="s2" />
        </span>
      </div>
      <i className="s3" />
      <i className="s3 short" />
      <i className="s6" />
    </div>
  );
}

/** The chosen chip of a sideways-scrolling row: a link marked current or a pressed toggle. */
const CHOSEN = '[aria-current="page"], [aria-pressed="true"]';
/** A narrow screen, where the row scrolls (the kit's phone breakpoint). */
const NARROW = '(max-width: 760px)';

/**
 * A row of `.ui-chip` filters that scrolls sideways, fading at its end. Put links or buttons with `ui-chip` in it.
 * Links are a `nav`; `group` makes it a group of toggle buttons instead. On a narrow screen the chosen chip is
 * scrolled into the row's view (sideways only, the page stays where it is) whenever it is out of sight.
 */
export function ChipBar({ label, group = false, children }: { label: string; group?: boolean; children: ReactNode }) {
  const row = useRef<HTMLElement & HTMLDivElement>(null);
  const shown = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const bar = row.current;
    const chip = bar?.querySelector<HTMLElement>(CHOSEN) ?? null;
    /* Only when the choice changes: typing, loading more or a favourite elsewhere re-renders the row without moving it. */
    if (!bar || !chip || chip === shown.current) return;
    shown.current = chip;
    if (!window.matchMedia(NARROW).matches) return;
    const box = bar.getBoundingClientRect();
    const at = chip.getBoundingClientRect();
    const start = at.left - box.left + bar.scrollLeft;
    const end = start + at.width;
    // The row fades its last 8%, so a chip under the fade counts as out of sight.
    const visibleEnd = bar.scrollLeft + bar.clientWidth * 0.92;
    if (start >= bar.scrollLeft && end <= visibleEnd) return;
    bar.scrollLeft = Math.max(0, start - (bar.clientWidth - at.width) / 2);
  });
  if (group) {
    return (
      <div ref={row} className="ui-chipbar" role="group" aria-label={label}>
        {children}
      </div>
    );
  }
  return (
    <nav ref={row} className="ui-chipbar" aria-label={label}>
      {children}
    </nav>
  );
}

/** The order of a list, as a pill: its label, the choice, a chevron. */
export function SortPill<K extends string>({ label, value, options, onChange, className }: { label: string; value: K; options: readonly { key: K; label: string }[]; onChange: (key: K) => void; className?: string }) {
  return (
    <label className={`ui-sortpill${className ? ` ${className}` : ''}`}>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value as K)}>
        {options.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
      </select>
      <Icon name="chevronDown" className="" />
    </label>
  );
}

/**
 * A dashed note among the tiles (v47 `.ocard.draft`): an icon, a title, a
 * line, and its buttons. `coral` is the mock-up's `.mcpc`.
 */
export function TileNote({ icon, title, body, coral = false, children }: { icon: IconName; title: ReactNode; body: ReactNode; coral?: boolean; children: ReactNode }) {
  return (
    <section className={`ui-tile-note${coral ? ' is-coral' : ''}`}>
      <div className="ui-tile-note-h">
        <span className="ui-tile-note-ic">
          <Icon name={icon} className="" />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{body}</p>
        </div>
      </div>
      <div className="ui-tile-note-foot">{children}</div>
    </section>
  );
}

/** Nothing answered this question (v47 `.empty`): the question as a bubble, an answer that has not come, what happened and what to do. */
export function ArtEmpty({ question, title, body, actions }: { question: ReactNode; title: ReactNode; body?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="ui-art-empty">
      <div className="ui-art-empty-art" aria-hidden="true">
        <span className="ui-art-empty-q">{question}</span>
        <span className="ui-art-empty-dots">
          <i />
          <i />
          <i />
        </span>
      </div>
      <h2>{title}</h2>
      {body && <p>{body}</p>}
      {actions}
    </div>
  );
}
