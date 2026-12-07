import type { ReactNode } from 'react';
import type { Messages } from '@/i18n';
import { fill, plural } from '@/i18n/format';
import type { OverlapFlag } from '@/lib/services/bounty-overlap';
import { Badge } from '@/components/ui/kit/parts';
import { QaRows, type QaRow } from '@/components/ui/kit/review-queue';

/** A reference-answer share as a whole percent. */
export const overlapPercent = (share: number) => Math.round(share * 100);

/** 查重 (docs/design/bounties.md §11.2): one row per flagged source, its reasons below its title. */
export function overlapRows(flags: OverlapFlag[], t: Messages): QaRow[] {
  const o = t.consoleBountyReview.overlap;
  return flags.map((flag) => ({
    label: o.label,
    title: flag.title,
    sub: [
      flag.reference && fill(o.reference, { n: flag.reference.ordinal, pct: overlapPercent(flag.reference.share) }),
      flag.entrants > 0 && fill(plural(flag.entrants, o.entrants), { n: flag.entrants }),
      flag.rees > 0 && fill(plural(flag.rees, o.rees), { n: flag.rees }),
    ]
      .filter(Boolean)
      .join(' · '),
    asideLabel: '',
    aside: <Badge tone="info">{o.badge}</Badge>,
  }));
}

/** The review note's second half: how many new sources overlap a reference answer, and by how much at most. */
export function overlapAdded(flags: OverlapFlag[], t: Messages): string | null {
  const hits = flags.filter((flag) => flag.reference);
  if (hits.length === 0) return null;
  const top = Math.max(...hits.map((flag) => flag.reference!.share));
  return fill(plural(hits.length, t.consoleBountyReview.overlap.added), { n: hits.length, pct: overlapPercent(top) });
}

/** How many flagged sources show before the rest fold away. */
const SHOWN = 5;

/** The 查重 rows, `lead` rows first; past five, the rest fold away like a run's questions. */
export function OverlapList({ flags, t, lead = [] }: { flags: OverlapFlag[]; t: Messages; lead?: QaRow[] }) {
  const rows = [...lead, ...overlapRows(flags, t)];
  if (rows.length === 0) return null;
  const rest = rows.slice(SHOWN);
  const more: ReactNode =
    rest.length > 0 ? (
      <details className="cn-rv-more">
        <summary>{fill(t.consoleBountyReview.overlap.more, { n: rest.length })}</summary>
        <QaRows rows={rest} />
      </details>
    ) : undefined;
  return <QaRows rows={rows.slice(0, SHOWN)} more={more} />;
}
