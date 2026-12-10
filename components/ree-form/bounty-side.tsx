'use client';

import { momentWords, textIn } from '@/components/bounties/words';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Badge, Note } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatShortDate, plural } from '@/i18n/format';
import type { ReeBounty } from '@/lib/services/my-bounties';
import { entryBadgeWords } from '@/components/my-rees/my-bounties';

const DAY = 86_400_000;

/** 「2027 年 2 月 28 日」/ "28 Feb 2027": a keep-public date always says its year (v47). */
const fullDate = (value: string, locale: 'zh' | 'en') => formatShortDate(value, Date.now(), locale, { alwaysYear: true });

/**
 * Under 谁能看 (v47 settings `visNote`): a winner must stay public; a Ree in
 * a bounty must be public to collect. Once a winner's keep-public period is
 * over there is nothing to warn about, so nothing shows; with no period on
 * record, the warning without a date.
 */
export function BountyVisibilityNote({ bounty, published }: { bounty: ReeBounty | null; published: boolean }) {
  const { t, locale } = useI18n();
  const m = t.myBounties.ree;
  if (!bounty) return null;
  if (bounty.kind === 'won') {
    const title = textIn(bounty.title, locale);
    if (bounty.keepPublicUntil && new Date(bounty.keepPublicUntil).getTime() <= Date.now()) return null;
    return (
      <Note tone="warn" icon="trophy">
        {bounty.keepPublicUntil ? fill(m.won, { bounty: title, date: fullDate(bounty.keepPublicUntil, locale) }) : fill(m.wonShort, { bounty: title })}
      </Note>
    );
  }
  if (published) return null;
  return (
    <Note tone="info" icon="trophy">
      {m.entered}
    </Note>
  );
}

/** The right column's 悬赏 card (v47 settings `bt`): the reward won and how long to stay public, or how the entry stands. */
export function BountySideCard({ bounty }: { bounty: ReeBounty }) {
  const { t, locale } = useI18n();
  const m = t.myBounties;
  const c = m.ree.card;
  const now = Date.now();
  const title = textIn(bounty.title, locale);
  if (bounty.kind === 'won') {
    const until = bounty.keepPublicUntil ? new Date(bounty.keepPublicUntil).getTime() : null;
    return (
      <section className="rform-card rform-bounty" aria-labelledby="rform-bounty-title">
        <h3 id="rform-bounty-title">
          <Icon name="trophy" className="" />
          {c.title}
        </h3>
        <p>
          <b>{title}</b>
        </p>
        <Badge tone="ok" icon="check">
          {fill(c.won, { reward: formatNumber(bounty.reward, locale), date: formatShortDate(bounty.awardedAt, now, locale) })}
        </Badge>
        {until && until > now ? (
          <p className="rform-fine">{fill(plural(Math.ceil((until - now) / DAY), c.keep), { date: fullDate(bounty.keepPublicUntil!, locale), days: formatNumber(Math.ceil((until - now) / DAY), locale) })}</p>
        ) : (
          until && <p className="rform-fine">{c.kept}</p>
        )}
        <p className="rform-fine">{c.noMore}</p>
      </section>
    );
  }
  const last = bounty.last;
  const failed = bounty.state === 'failed' || bounty.state === 'no_runs';
  const words = failed && last ? (bounty.runsLeft === 0 ? c.noRuns : plural(bounty.runsLeft, c.failed)) : null;
  const waiting = bounty.cooldownEndsAt && new Date(bounty.cooldownEndsAt).getTime() > now ? bounty.cooldownEndsAt : null;
  return (
    <section className="rform-card rform-bounty" aria-labelledby="rform-bounty-title">
      <h3 id="rform-bounty-title">
        <Icon name="trophy" className="" />
        {c.title}
      </h3>
      <p>
        <b>{title}</b>
      </p>
      <Badge tone={failed ? 'err' : bounty.state === 'approved' ? 'ok' : bounty.state === 'joined' || bounty.state === 'running' ? 'info' : 'warn'} icon={failed ? 'close' : bounty.state === 'joined' ? 'trophy' : 'clock'}>
        {words && last ? fill(words, { passed: last.passedCount ?? 0, total: last.totalCount, n: formatNumber(bounty.runsLeft, locale) }) : entryBadgeWords({ state: bounty.state, runsLeft: bounty.runsLeft, reward: null }, m, locale)}
      </Badge>
      <p className="rform-fine">
        {/* v47: Chinese sentences run on without a space (「21:11 后可以再试。每次…」); English ones take one. */}
        {waiting && `${fill(c.retryAt, { when: momentWords(waiting, now, locale) })}${locale === 'zh' ? '' : ' '}`}
        {c.snapshot}
      </p>
      <Link className="ui-link" href={`/bounties/${bounty.slug}`}>
        {m.ree.view}
        <Icon name="arrow" className="" />
      </Link>
    </section>
  );
}
