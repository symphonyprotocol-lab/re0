'use client';

import { useTransition } from 'react';
import { BOUNTY_SUBJECTS, type BountySubject } from '@/lib/domain/bounty';
import type { BountySort, PublicBountyCard } from '@/lib/services/bounties';
import { textIn, creditsWords, deadlineWords, placesWords } from '@/components/bounties/words';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { BountyCard, SubjectTag } from '@/components/ui/kit/bounty';
import { LinkTabs } from '@/components/ui/kit/choices';
import { ChipBar, SortPill } from '@/components/ui/kit/discover';
import { PageHead } from '@/components/ui/kit/page';
import { Badge, buttonClass, StateCard } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { localePath } from '@/i18n/paths';
import { postsHref } from '@/lib/domain/posts-view';
import './bounties.css';

/** The six subjects v47 draws; 其他 joins them when a listed bounty has it. */
const DRAWN: readonly BountySubject[] = BOUNTY_SUBJECTS.filter((subject) => subject !== 'other');
const HOW_ICONS: readonly IconName[] = ['book', 'plus', 'camera', 'trophy'];

/** `/bounties` with this subject and order; the defaults stay out of the address. */
export function bountiesPath(subject: BountySubject | null, sort: BountySort): string {
  const query = new URLSearchParams();
  if (subject) query.set('subject', subject);
  if (sort !== 'deadline') query.set('sort', sort);
  const search = query.toString();
  return search ? `/bounties?${search}` : '/bounties';
}

/** A card's status as its badge: 进行中, 名额已满, 已结束. */
export function StatusBadge({ status }: { status: PublicBountyCard['status'] }) {
  const { t } = useI18n();
  const words = t.bounties.status;
  if (status === 'live') return <Badge tone="ok" icon="sparkle">{words.live}</Badge>;
  if (status === 'full') return <Badge tone="warn" icon="users">{words.full}</Badge>;
  if (status === 'paused') return <Badge tone="warn" icon="pause">{words.paused}</Badge>;
  return <Badge tone="mute" icon="clock">{status === 'cancelled' ? words.cancelled : words.ended}</Badge>;
}

/**
 * 悬赏 (v47 `list`, `list-out`; docs/design/bounties.md §7.1): Explore's
 * three tabs, the heading and 我的悬赏 (登录 when signed out), the subjects
 * and the order (both the address), the cards -- live, then full, then
 * ended -- and 怎么参加.
 */
export function BountyList({ items, live, subjects, subject, sort, signedIn, now }: {
  items: readonly PublicBountyCard[];
  live: number;
  subjects: readonly BountySubject[];
  subject: BountySubject | null;
  sort: BountySort;
  signedIn: boolean;
  now: number;
}) {
  const { t, locale } = useI18n();
  const b = t.bounties;
  const router = useRouter();
  const [pending, startList] = useTransition();
  const chips = [...DRAWN, ...(subjects.includes('other') || subject === 'other' ? (['other'] as const) : [])];
  const tabs = [
    { href: '/explore', label: t.posts.explore.rees, current: false },
    { href: postsHref('for_you'), label: t.posts.explore.posts, current: false },
    { href: '/bounties', label: t.explore.bounties, count: live, current: true },
  ];
  const loginHref = `/login?returnTo=${encodeURIComponent(localePath(locale, bountiesPath(subject, sort)))}`;
  return (
    <main className={`${UI_ROOT} ui-page bt-page`}>
      <div className="bt-bg" aria-hidden="true" />
      <div className="ui-page-in is-wide bt-in">
        <div className="bt-tabs">
          <LinkTabs toTop label={b.tabs} items={tabs} />
        </div>
        <PageHead
          title={b.title}
          lede={b.lede}
          aside={
            signedIn ? (
              <Link href="/rees?tab=bounties" className={buttonClass('secondary', { small: true })}>
                <Icon name="trophy" className="" />
                {b.mine}
              </Link>
            ) : (
              <Link rel="nofollow" href={loginHref} className={buttonClass('primary', { small: true })}>
                <Icon name="door" className="" />
                {b.login}
              </Link>
            )
          }
        />
        <div className="bt-fbar">
          <ChipBar label={b.subjectsLabel}>
            {[null, ...chips].map((key) => (
              <Link key={key ?? 'all'} href={bountiesPath(key, sort)} scroll={false} className="ui-chip" aria-current={subject === key ? 'page' : undefined}>
                {key ? b.subjects[key] : b.all}
              </Link>
            ))}
          </ChipBar>
          <SortPill
            label={b.sort}
            value={sort}
            options={(['deadline', 'reward', 'fee'] as const).map((key) => ({ key, label: b.sorts[key] }))}
            onChange={(next) => startList(() => router.push(bountiesPath(subject, next), { scroll: false }))}
          />
        </div>
        {items.length > 0 ? (
          <div className="bt-grid" aria-busy={pending || undefined}>
            {items.map((item) => (
              <BountyCard
                key={item.id}
                href={`/bounties/${item.slug}`}
                ended={item.status === 'ended'}
                subject={<SubjectTag subject={item.subject}>{b.subjects[item.subject]}</SubjectTag>}
                badge={<StatusBadge status={item.status} />}
                title={textIn(item.title, locale)}
                scope={textIn(item.scope, locale)}
                reward={formatNumber(item.rewardCredits, locale)}
                rewardNote={b.perWin}
                figures={[
                  { label: b.fee, value: creditsWords(item.runFeeCredits, b, locale) },
                  { label: b.places, value: item.status === 'ended' ? '—' : placesWords(item, b, locale) },
                  { label: b.ends, value: deadlineWords(item.deadlineAt, now, locale) },
                ]}
                foot={
                  <>
                    <Icon name="eyeOff" className="" />
                    {fill(b.questionsHidden, { n: formatNumber(item.questionCount, locale) })}
                  </>
                }
                more={b.view}
              />
            ))}
          </div>
        ) : (
          <StateCard
            icon="trophy"
            title={subject ? b.empty : b.emptyAll}
            actions={
              subject ? (
                <Link href={bountiesPath(null, sort)} scroll={false} className={buttonClass('secondary', { small: true })}>
                  {b.emptyReset}
                </Link>
              ) : undefined
            }
          />
        )}
        <section className="bt-how" aria-labelledby="bt-how-title">
          <h2 id="bt-how-title">{b.how.title}</h2>
          <ol>
            {b.how.steps.map(([title, body], index) => (
              <li key={title}>
                <span className="bt-how-n">
                  <Icon name={HOW_ICONS[index]!} className="" />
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
      </div>
    </main>
  );
}
