import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import './stat-tiles.css';

export interface StatTile {
  /** Already formatted: "1,230", "90 / 96". */
  value: ReactNode;
  label: ReactNode;
  /** A short line under the label (a period, a note); muted. */
  hint?: ReactNode;
  /** Where the figure comes from; the tile is then a link. */
  href?: string;
}

/**
 * A row of figures, each a value over its label (the mock-up's `.rp-stats`):
 * four across, two on a phone. `label` names the row for a screen reader.
 * Show only figures that have a source: leave a tile out rather than invent it.
 * Page-neutral: any page's figures, no page's words.
 */
export function StatTiles({ label, items, className }: { label: string; items: readonly StatTile[]; className?: string }) {
  return (
    <nav className={`ui-stat-tiles is-${Math.min(items.length, 4)}${className ? ` ${className}` : ''}`} aria-label={label}>
      {items.map((item, index) =>
        item.href ? (
          <Link key={index} href={item.href} className="ui-stat-tile is-link">
            <b>{item.value}</b>
            <span>{item.label}</span>
            {item.hint ? <small>{item.hint}</small> : null}
          </Link>
        ) : (
          <div key={index} className="ui-stat-tile">
            <b>{item.value}</b>
            <span>{item.label}</span>
            {item.hint ? <small>{item.hint}</small> : null}
          </div>
        ),
      )}
    </nav>
  );
}

/** A tile's value while it loads: a shimmering bar in place of a number (never a made-up one). */
export function StatSkeleton() {
  return <i className="ui-stat-skel" aria-hidden="true" />;
}
