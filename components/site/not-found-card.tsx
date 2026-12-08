import type { ReactNode } from 'react';
import { NotFoundMark } from '@/components/shell/page-view';
import { Icon, type IconName } from '@/components/ui/icons';
import './not-found-card.css';

/** A whole page that is not there: what happened, and in `children` where to go instead. Its title is the page's `h1`, which the kit's StateCard, for a part of a page, does not have. */
export function NotFoundCard({ title, body, icon = 'compass', children }: { title: string; body: string; icon?: IconName; children: ReactNode }) {
  return (
    <div className="ui-card ui-state missing-card">
      <NotFoundMark />
      <span className="ui-state-icon">
        <Icon name={icon} className="" />
      </span>
      <h1>{title}</h1>
      <p>{body}</p>
      <div className="ui-state-actions">{children}</div>
    </div>
  );
}
