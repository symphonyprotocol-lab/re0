'use client';

import { McpButton, type McpConnect } from '@/components/my-rees/mcp-dialog';
import { PublishButton } from '@/components/my-rees/publish-button';
import { ReeStateBadge } from '@/components/my-rees/state-badge';
import { CoverImage } from '@/components/ree-form/cover-image';
import { DefaultCover } from '@/components/rees/default-cover';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { BountyMark } from '@/components/ui/kit/bounty';
import { ReeTile, TileNote } from '@/components/ui/kit/discover';
import { Menu } from '@/components/ui/kit/menu';
import { Button, buttonClass, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { reeReadiness, reeState } from '@/lib/domain/my-rees';
import type { ReeFigures } from '@/lib/services/my-rees';
import type { ReeListItem } from '@/lib/services/rees';

/*
 * The owner's Ree card (mock-up `.rcard.ocard`): the kit's ReeTile in its
 * owner variant, filled with the cover badges, the status line, the figures
 * and the owner's buttons. The draft and 用 Claude / Codex 创建 cards are the
 * kit's TileNote.
 */

/** On the cover: who can see it, and its bounty mark (v47 「参加悬赏中」/「拿过悬赏奖励」). (来自 MCP · client: no record of which client made a Ree yet.) */
export function OwnerCoverBadges({ ree }: { ree: ReeListItem }) {
  const { t } = useI18n();
  return (
    <>
      <ReeStateBadge state={reeState(ree)} t={t} />
      {ree.bounty && <BountyMark kind={ree.bounty}>{t.myBounties.mark[ree.bounty]}</BountyMark>}
    </>
  );
}

/** The one line about its sources, or that it was taken down. */
function OwnerStatusLine({ ree, figures }: { ree: ReeListItem; figures: ReeFigures }) {
  const { t, locale } = useI18n();
  const c = t.myRees.card;
  const n = (value: number) => formatNumber(value, locale);
  if (reeState(ree) === 'moderated') {
    return (
      <p className="myr-kr is-mod">
        <Icon name="shield" className="" />
        {c.moderated}
      </p>
    );
  }
  const readiness = reeReadiness({ sources: ree.sources, ready: ree.readySources, processing: figures.processing, failed: figures.failed });
  const waiting = readiness === 'failed' ? figures.failed : readiness === 'processing' ? figures.processing : ree.sources;
  const text = fill(readiness === 'ready' ? plural(waiting, c.ready) : c[readiness], { ready: n(ree.readySources), total: n(ree.sources), n: n(waiting) });
  const href = `/rees/${ree.id}/knowledge${readiness === 'failed' ? '?status=failed' : readiness === 'processing' ? '?status=processing' : ''}`;
  const label = `${fill(t.rees.rowLabels.knowledge, { name: ree.name })}: ${text}`;
  if (readiness === 'failed') {
    return (
      <Link href={href} className="myr-kr is-bad" aria-label={label}>
        <Icon name="alert" className="" />
        {text}
      </Link>
    );
  }
  return (
    <Link href={href} className={`myr-kr ${readiness === 'ready' ? 'is-ok' : readiness === 'processing' ? 'is-busy' : 'is-mute'}`} aria-label={label}>
      {readiness === 'processing' ? <i className="ui-spinner" aria-hidden="true" /> : <Icon name={readiness === 'ready' ? 'check' : readiness === 'partial' ? 'pause' : 'file'} className="" />}
      {text}
    </Link>
  );
}

/** This week's answers, how helpful they were, and this month's income (or that it asks no fee). */
function OwnerFigures({ ree, figures }: { ree: ReeListItem; figures: ReeFigures }) {
  const { t, locale } = useI18n();
  const c = t.myRees.card;
  const n = (value: number) => formatNumber(value, locale);
  const href = `/rees/${ree.id}/statistics`;
  const cell = (value: string, label: string) => (
    <Link href={href} aria-label={`${label}: ${value} · ${fill(t.rees.rowLabels.statistics, { name: ree.name })}`}>
      <b>{value}</b>
      <small>{label}</small>
    </Link>
  );
  return (
    <div className="myr-om">
      {cell(figures.weekAnswers ? n(figures.weekAnswers) : '—', c.week)}
      {cell(ree.positiveRate === null ? '—' : `${ree.positiveRate}%`, c.helpful)}
      {ree.queryFee > 0 ? cell(figures.monthIncome === null ? '—' : n(figures.monthIncome), c.income) : cell('—', c.noFee)}
    </div>
  );
}

/** The card's buttons (ReeTile's `foot`): 发布 for a public Ree not yet published, 知识库, 统计, settings and the rest in 更多. */
export function OwnerCardFoot({ ree }: { ree: ReeListItem }) {
  const { t } = useI18n();
  const c = t.myRees.card;
  const state = reeState(ree);
  const base = `/rees/${ree.id}`;
  const knowledge = (
    <Link href={`${base}/knowledge`} className={buttonClass('secondary', { small: true })} aria-label={fill(t.rees.rowLabels.knowledge, { name: ree.name })}>
      <Icon name="book" className="" />
      {c.knowledge}
    </Link>
  );
  return (
    <>
      {state === 'unpublished' ? (
        <PublishButton ree={ree} look="primary" />
      ) : null}
      {knowledge}
      {state !== 'unpublished' && (
        <Link href={`${base}/statistics`} className={buttonClass('secondary', { small: true })} aria-label={fill(t.rees.rowLabels.statistics, { name: ree.name })}>
          <Icon name="barChart" className="" />
          {c.stats}
        </Link>
      )}
      <span className="myr-grow" />
      <Link href={`${base}/settings`} className="ui-icon-btn is-flat" aria-label={fill(c.settingsOf, { name: ree.name })} title={fill(c.settingsOf, { name: ree.name })}>
        <Icon name="pen" className="" />
      </Link>
      <Menu label={fill(c.more, { name: ree.name })} trigger={<Icon name="dots" className="" />} triggerClassName="ui-icon-btn is-flat">
        <Link role="menuitem" className="ui-menu-item" href={`${base}/chat`}>
          <Icon name="chat" className="" />
          <span>{c.tryIt}</span>
        </Link>
        {state === 'published' && (
          <Link role="menuitem" className="ui-menu-item" href={`/r/${ree.slug}`}>
            <Icon name="globe" className="" />
            <span>{t.rees.publicPage}</span>
          </Link>
        )}
        <Link role="menuitem" className="ui-menu-item" href={`${base}/preview`}>
          <Icon name="user" className="" />
          <span>{c.preview}</span>
        </Link>
        {state === 'unpublished' && (
          <Link role="menuitem" className="ui-menu-item" href={`${base}/statistics`}>
            <Icon name="barChart" className="" />
            <span>{c.stats}</span>
          </Link>
        )}
      </Menu>
    </>
  );
}

/** A Ree of the owner's, in the grid. The cover and the name open its settings. */
export function OwnerReeCard({ ree, figures }: { ree: ReeListItem; figures: ReeFigures }) {
  const { t, locale } = useI18n();
  const category = t.common.categories[ree.category as keyof typeof t.common.categories] ?? ree.category;
  return (
    <ReeTile
      variant="owner"
      label={ree.name}
      href={`/rees/${ree.id}/settings`}
      cover={
        <CoverImage src={ree.coverBlob ? `/media/${ree.coverBlob}` : null} lazy>
          <DefaultCover id={ree.id} name={ree.name} color={ree.color} />
        </CoverImage>
      }
      coverBadges={<OwnerCoverBadges ree={ree} />}
      avatar={<ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={44} />}
      name={<span title={fill(t.rees.openLabel, { name: ree.name })}>{ree.name}</span>}
      owner={
        <>
          <span>{category}</span>
          <span aria-hidden="true">·</span>
          <span>{fill(t.myRees.card.price, { n: formatNumber(QUERY_BASE_FEE + ree.queryFee, locale) })}</span>
        </>
      }
      foot={<OwnerCardFoot ree={ree} />}
    >
      <OwnerStatusLine ree={ree} figures={figures} />
      <OwnerFigures ree={ree} figures={figures} />
    </ReeTile>
  );
}

/** The unfinished new Ree (one per account): 继续 opens it again, 丢弃 asks first. */
export function DraftCard({ draft, onDiscard }: { draft: { name: string; step: number }; onDiscard: () => void }) {
  const { t } = useI18n();
  const d = t.myRees.draft;
  return (
    <TileNote icon="pen" title={d.title} body={fill(draft.name ? d.named : d.step, { step: draft.step, name: draft.name })}>
      <Link href="/rees/new" className={buttonClass('secondary', { small: true })}>
        <Icon name="arrow" className="" />
        {d.resume}
      </Link>
      <Button small look="secondary" icon="trash" className="ui-tile-note-flat" onClick={onDiscard}>
        {d.discard}
      </Button>
    </TileNote>
  );
}

/** 用 Claude / Codex 创建, at the end of the grid. */
export function McpCard({ connect }: { connect: McpConnect | null }) {
  const { t } = useI18n();
  const m = t.myRees.mcpCard;
  return (
    <TileNote icon="term" title={m.title} body={m.body} coral>
      <McpButton connect={connect} className={buttonClass('secondary', { small: true })}>
        <Icon name="plug" className="" />
        {m.go}
      </McpButton>
    </TileNote>
  );
}
