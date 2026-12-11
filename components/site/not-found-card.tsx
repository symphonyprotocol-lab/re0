import type { ReactNode } from 'react';
import { NotFoundMark } from '@/components/shell/page-view';
import { Icon, type IconName } from '@/components/ui/icons';
import './not-found-card.css';

/**
 * A whole page that is one card: what happened, and in `children` where
 * to go instead. Its title is the page's `h1`, which the kit's StateCard,
 * for a part of a page, does not have. `error`: the page failed, in the
 * kit's error colours.
 */
export function PageCard({ title, body, icon = 'compass', error = false, children }: { title: string; body: string; icon?: IconName; error?: boolean; children: ReactNode }) {
  return (
    <div className={`ui-card ui-state missing-card${error ? ' is-error' : ''}`} role={error ? 'alert' : undefined}>
      <span className="ui-state-icon">
        <Icon name={icon} className="" />
      </span>
      <h1>{title}</h1>
      <p>{body}</p>
      <div className="ui-state-actions">{children}</div>
    </div>
  );
}

/** A whole page that is not there: the card, marked so the page-view beacon does not count the path. */
export function NotFoundCard(props: { title: string; body: string; icon?: IconName; children: ReactNode }) {
  return (
    <>
      <NotFoundMark />
      <PageCard {...props} />
    </>
  );
}
