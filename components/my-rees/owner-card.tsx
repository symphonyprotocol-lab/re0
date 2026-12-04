'use client';

import type { ReactNode } from 'react';
import { McpButton, type McpConnect } from '@/components/my-rees/mcp-dialog';
import { PublishButton } from '@/components/my-rees/publish-button';
import { ReeStateBadge } from '@/components/my-rees/state-badge';
import { CoverImage } from '@/components/ree-form/cover-image';
import { DefaultCover } from '@/components/rees/default-cover';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Menu } from '@/components/ui/kit/menu';
import { Button, buttonClass, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { reeReadiness, reeState } from '@/lib/domain/my-rees';
import type { ReeFigures } from '@/lib/services/my-rees';
import type { ReeListItem } from '@/lib/services/rees';

/*
 * The owner's variant of a Ree card (mock-up `.rcard.ocard`). The cover
 * badges (`OwnerCoverBadges`) and the foot (`OwnerCardFoot`) are their own
 * parts so they can go into the kit's ReeTile `coverBadges` / `foot` slots
 * when it lands (Explore session); the rest of the card is ReeTile's.
 */

/** On the cover: who can see it. (来自 MCP · client: no record of which client made a Ree yet.) */
export function OwnerCoverBadges({ ree }: { ree: ReeListItem }) {
  const { t } = useI18n();
  return (
    <span className="myr-cov-tags">
      <ReeStateBadge state={reeState(ree)} t={t} />
    </span>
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
  const text = fill(c[readiness], { ready: n(ree.readySources), total: n(ree.sources), n: n(waiting) });
  const href = `/rees/${ree.id}/knowledge${readiness === 'failed' ? '?status=failed' : readiness === 'processing' ? '?status=processing' : ''}`;
  const label = `${fill(t.rees.rowLabels.knowledge, { name: ree.name })}: ${text}`;
  if (readiness === 'failed') {
    return (
      <Link href={href} className="myr-kr is-bad" aria-label={label}>
        {/* TODO: the account session's `alert` icon, as the mock-up has. */}
        <Icon name="info" className="" />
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

/** The card's buttons: 发布 for a public Ree not yet published, 知识库, 统计, settings and the rest in 更多. */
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
    <div className="myr-card-foot">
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
      <Menu label={fill(c.more, { name: ree.name })} trigger={<Icon name="dots" className="" />} triggerClassName="ui-icon-btn is-flat" className="myr-card-menu">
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
    </div>
  );
}

/** A Ree of the owner's, in the grid. */
export function OwnerReeCard({ ree, figures }: { ree: ReeListItem; figures: ReeFigures }) {
  const { t, locale } = useI18n();
  const category = t.common.categories[ree.category as keyof typeof t.common.categories] ?? ree.category;
  return (
    <article className="ui-card is-link myr-card" aria-label={ree.name}>
      <Link href={`/rees/${ree.id}/settings`} className="myr-cover" aria-label={fill(t.rees.openLabel, { name: ree.name })}>
        <CoverImage src={ree.coverBlob ? `/media/${ree.coverBlob}` : null} lazy>
          <DefaultCover id={ree.id} name={ree.name} color={ree.color} />
        </CoverImage>
      </Link>
      <OwnerCoverBadges ree={ree} />
      <div className="myr-card-body">
        <div className="myr-card-id">
          <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={44} />
          <div>
            <h2>{ree.name}</h2>
            <p>
              <span>{category}</span>
              <span aria-hidden="true">·</span>
              <span>{fill(t.myRees.card.price, { n: formatNumber(QUERY_BASE_FEE + ree.queryFee, locale) })}</span>
            </p>
          </div>
        </div>
        <OwnerStatusLine ree={ree} figures={figures} />
        <OwnerFigures ree={ree} figures={figures} />
        <OwnerCardFoot ree={ree} />
      </div>
    </article>
  );
}

/** A dashed card in the grid: an icon, what it is, and its buttons. */
function GridNote({ icon, title, body, coral = false, children }: { icon: 'pen' | 'terminal'; title: string; body: string; coral?: boolean; children: ReactNode }) {
  return (
    <section className={`myr-gnote${coral ? ' is-coral' : ''}`}>
      <div className="myr-gnote-h">
        <span className="myr-gnote-ic">
          <Icon name={icon} className="" />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{body}</p>
        </div>
      </div>
      <div className="myr-gnote-foot">{children}</div>
    </section>
  );
}

/** The unfinished new Ree (one per account): 继续 opens it again, 丢弃 asks first. */
export function DraftCard({ draft, onDiscard }: { draft: { name: string; step: number }; onDiscard: () => void }) {
  const { t } = useI18n();
  const d = t.myRees.draft;
  return (
    <GridNote icon="pen" title={d.title} body={fill(draft.name ? d.named : d.step, { step: draft.step, name: draft.name })}>
      <Link href="/rees/new" className={buttonClass('secondary', { small: true })}>
        <Icon name="arrow" className="" />
        {d.resume}
      </Link>
      <Button small look="secondary" icon="trash" className="myr-flat" onClick={onDiscard}>
        {d.discard}
      </Button>
    </GridNote>
  );
}

/** 用 Claude / Codex 创建, at the end of the grid. */
export function McpCard({ connect }: { connect: McpConnect | null }) {
  const { t } = useI18n();
  const m = t.myRees.mcpCard;
  return (
    <GridNote icon="terminal" title={m.title} body={m.body} coral>
      <McpButton connect={connect} className={buttonClass('secondary', { small: true })}>
        <Icon name="plug" className="" />
        {m.go}
      </McpButton>
    </GridNote>
  );
}
