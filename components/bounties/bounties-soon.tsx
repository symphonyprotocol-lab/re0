'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';
import './bounties.css';

const STEP_ICONS: IconName[] = ['book', 'plus', 'camera', 'trophy'];

/** 悬赏 while it is coming (app/(product)/(site)/bounties/page.tsx): the mock-up's head and 怎么参加, a notice in place of the list, and the rules as designed. */
export function BountiesSoon({ signedIn }: { signedIn: boolean }) {
  const { t } = useI18n();
  const b = t.bounties;
  return (
    <main className={`${UI_ROOT} ui-page bt-page`}>
      <div className="bt-bg" aria-hidden="true" />
      <div className="ui-page-in bt-in">
        <div className="bt-head">
          <h1>
            {b.title}
            <span className="bt-soon">{b.soon}</span>
          </h1>
          <p>{b.lede}</p>
        </div>
        <section className="bt-notice" aria-labelledby="bt-notice-title">
          <span className="bt-notice-icon">
            <Icon name="trophy" className="" />
          </span>
          <div>
            <h2 id="bt-notice-title">{b.notice.title}</h2>
            <p>{b.notice.body}</p>
          </div>
          <div className="bt-notice-acts">
            <Link href={signedIn ? '/rees/new' : `/login?returnTo=${encodeURIComponent('/rees/new')}`} className="ui-btn is-primary">
              <Icon name="plus" className="" />
              {b.notice.build}
            </Link>
            <Link href="/explore" className="ui-btn is-secondary">
              <Icon name="compass" className="" />
              {b.notice.explore}
            </Link>
          </div>
        </section>
        <section className="bt-how" aria-labelledby="bt-how-title">
          <h2 id="bt-how-title">{b.how.title}</h2>
          <ol>
            {b.how.steps.map(([title, body], index) => (
              <li key={title}>
                <span className="bt-how-n">
                  <Icon name={STEP_ICONS[index]!} className="" />
                </span>
                <div>
                  <b>
                    {index + 1} · {title}
                  </b>
                  <p>{body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
        <section className="bt-rules" aria-labelledby="bt-rules-title">
          <h2 id="bt-rules-title">{b.rules.title}</h2>
          <p className="bt-rules-note">{b.rules.note}</p>
          <ul>
            {b.rules.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
