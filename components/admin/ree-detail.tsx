/**
 * The console's Ree pieces in the mockup's 管理后台 look: a list row's
 * actions, the record's head (name, badges, actions, notes, figures), its
 * tabs, and the overview and sources tabs. Server components; the dialogs
 * behind the actions are the console's `ReasonAction` (list-client.tsx).
 */
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import type { ReactNode } from 'react';
import { QUERY_BASE_FEE } from '@/lib/constants';
import type { ReeVisibility } from '@/lib/domain/admin-lists';
import type { AdminReeDetail, SourceFilter } from '@/lib/services/admin-rees';
import { ADMIN_SOURCE_STATES } from '@/lib/services/admin-rees';
import type { AdminPublicQa } from '@/lib/services/public-qa';
import type { Locale, Messages } from '@/i18n';
import { fill, formatDateTime, formatDay, formatNumber } from '@/i18n/format';
import { Badge, Field, Input, Note, StateCard, buttonClass, type Tone } from '@/components/ui/kit/parts';
import { CodeBlock, KeyValues, PageHead, Panel, StatGrid, textActionClass } from '@/components/ui/kit/records';
import { CI } from '@/components/admin/console-icon';
import { ConsoleTabs } from '@/components/admin/console-topbar';
import { LinkPager, OpenLink, RecordsTable } from '@/components/admin/list-kit';
import { SourceFilters } from '@/components/admin/ree-source-filters';
import { ReasonAction } from '@/components/admin/list-client';
import { WinnerTakedownAction, type WinnerTakedown } from '@/components/admin/bounty-takedown-action';
import { ReePublicQaTable } from '@/components/admin/ree-public-qa';
import '@/components/admin/cn-rees.css';

/** Badge tones: public green, taken down red, the rest plain. */
export const VISIBILITY_TONES: Record<ReeVisibility, Tone | undefined> = { public: 'ok', unpublished: undefined, private: undefined, moderated: 'err' };
export const STATE_TONES: Record<'ready' | 'processing' | 'failed' | 'paused', Tone | undefined> = { ready: 'ok', processing: 'info', failed: 'err', paused: undefined };

export const REE_TABS = ['overview', 'sources', 'statistics', 'qa', 'audit'] as const;
export type ReeTab = (typeof REE_TABS)[number];

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? '';

export function reeTab(params: Params): ReeTab {
  const tab = first(params.tab);
  return (REE_TABS as readonly string[]).includes(tab) ? (tab as ReeTab) : 'overview';
}

/**
 * Where "back" goes: the list (or a user's Rees tab, or the verification
 * request whose public Ree was opened) the administrator came from, taken
 * only when it is one of those console pages.
 */
export function reeBackPath(params: Params): { href: string; from: string | null } {
  const raw = first(params.from).slice(0, 2000);
  const allowed = raw === '/admin/rees' || raw.startsWith('/admin/rees?') || raw.startsWith('/admin/users/') || /^\/admin\/verifications(?:[/?]|$)/.test(raw);
  if (allowed && !raw.includes('\\') && !raw.includes('//')) return { href: raw, from: raw };
  return { href: '/admin/rees', from: null };
}

/** The name of that way back: Rees, a user's Rees, or the verification requests. */
export function reeBackLabel(t: Messages, href: string): string {
  if (href.startsWith('/admin/users/')) return t.consoleRees.ree.ownerRees;
  if (href.startsWith('/admin/verifications')) return t.console.nav.verifications;
  return t.consoleRees.rees.title;
}

type Extra = Record<string, string | number | null | undefined>;

function withQuery(path: string, params: Extra, from: string | null): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== null && value !== undefined && value !== '') query.set(key, String(value));
  if (from) query.set('from', from);
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

/** The source list's filter as URL params, defaults left out. */
export function sourceParams(filter: { q: string; status: string; page?: number }): Extra {
  return { sourceQ: filter.q || null, sourceStatus: filter.status !== 'all' ? filter.status : null, sourcePage: filter.page && filter.page > 1 ? filter.page : null };
}

export function reeDetailHref(id: string, from: string | null, tab: ReeTab = 'overview', params: Extra = {}): string {
  return withQuery(`/admin/rees/${id}`, { tab: tab === 'overview' ? null : tab, ...params }, from);
}

export function reeSourceHref(id: string, kid: string, from: string | null, params: Extra = {}): string {
  return withQuery(`/admin/rees/${id}/sources/${kid}`, params, from);
}

/* ------------------------------------------------------------- actions */

/** 下架 (public, or public but not yet published) or 恢复 (taken down), behind its dialog: a text action in a row, a button on the record. */
function ModerateAction({ t, ree, head = false, winner }: { t: Messages; ree: { id: string; visibility: ReeVisibility }; head?: boolean; winner?: WinnerTakedown | null }) {
  const r = t.consoleRees.ree;
  if ((ree.visibility === 'public' || ree.visibility === 'unpublished') && head && winner) return <WinnerTakedownAction reeId={ree.id} winner={winner} label={r.takedown.label} />;
  if (ree.visibility === 'public' || ree.visibility === 'unpublished')
    return (
      <ReasonAction
        errors={{ category_required: t.consoleBountyReview.takedown.fromDetail }}
        endpoint={`/api/admin/rees/${ree.id}/takedown`}
        label={head ? r.takedown.label : t.consoleRees.rees.takedown}
        look={head ? 'danger' : 'text'}
        triggerDanger={false}
        title={r.takedown.title}
        subtitle={r.takedown.body}
        dialogIcon="eyeoff"
        danger
        footStart
        reason={{ min: 3, max: 300, required: true, label: r.takedown.reason, note: r.takedown.reasonNote }}
        confirmLabel={r.takedown.confirm}
      />
    );
  if (ree.visibility === 'moderated')
    return (
      <ReasonAction
        endpoint={`/api/admin/rees/${ree.id}/restore`}
        label={head ? r.restore.label : t.consoleRees.rees.restore}
        look={head ? 'primary' : 'text'}
        title={r.restore.title}
        subtitle={r.restore.body}
        dialogIcon="undo"
        footStart
        reason={{ min: 3, max: 300, required: true, label: r.restore.reason, note: r.restore.reasonNote }}
        confirmLabel={r.restore.confirm}
      />
    );
  return null;
}

/** 置顶 / 改置顶 (a position, an optional note) and, while pinned, 取消置顶: both behind a dialog. */
function PinActions({ t, ree }: { t: Messages; ree: { id: string; pinOrder: number | null } }) {
  const r = t.consoleRees.ree;
  const errors = { pin_order: r.pin.invalid };
  const note = { min: 3, max: 300, required: false, label: r.pin.reason, note: r.pin.reasonNote };
  const orderId = `pin-order-${ree.id}`;
  const label = ree.pinOrder === null ? r.pin.label : r.pin.edit;
  return (
    <>
      <ReasonAction
        endpoint={`/api/admin/rees/${ree.id}/pin`}
        label={label}
        look="text"
        title={label}
        dialogIcon="pen"
        footStart
        reason={{ ...note, rows: 2 }}
        fine={r.pin.fine}
        confirmLabel={r.pin.confirm}
        errors={errors}
      >
        <Field id={orderId} label={r.pin.order} note={r.pin.orderNote}>
          <Input id={orderId} name="order" type="number" inputMode="numeric" min={1} max={999} step={1} required defaultValue={ree.pinOrder ?? 1} />
        </Field>
      </ReasonAction>
      {ree.pinOrder !== null && (
        <ReasonAction
          endpoint={`/api/admin/rees/${ree.id}/pin`}
          label={r.unpin.label}
          look="text"
          title={r.unpin.title}
          dialogIcon="check"
          body={r.unpin.body}
          reason={{ ...note, rows: 2 }}
          payload={{ order: null }}
          confirmLabel={r.unpin.confirm}
          errors={errors}
        />
      )}
    </>
  );
}

/**
 * A Ree row's actions in the console's lists (the mockup's c-a): 详情, then
 * 下架 or 恢复 behind its dialog. Nothing to do on a deleted Ree.
 */
export function ReeRowActions({
  t,
  ree,
  detailHref,
}: {
  t: Messages;
  ree: { id: string; name: string; slug: string; visibility: ReeVisibility; deleted?: boolean };
  detailHref: string;
}) {
  return (
    <>
      <OpenLink href={detailHref}>{t.consoleRees.rees.details}</OpenLink>
      {!ree.deleted && <ModerateAction t={t} ree={ree} />}
    </>
  );
}

/* ---------------------------------------------------------------- head */

/**
 * The record's head (the mockup's adm-h): the name with its visibility and
 * pin, the owner (and the slug on the overview unless taken down or deleted), and on the overview the
 * public page, pin, unpin and takedown or restore; a note when it is taken
 * down or deleted; on the overview the four figures.
 */
export function ReeHeader({ t, locale, detail, answers, full, winner }: { t: Messages; locale: Locale; detail: AdminReeDetail; answers: { others: number; own: number }; full: boolean; winner?: WinnerTakedown | null }) {
  const r = t.consoleRees.ree;
  const { ree, visibility, sources } = detail;
  const n = (value: number) => formatNumber(value, locale);
  const deleted = Boolean(ree.deletedAt);
  const live = !deleted && visibility === 'public';
  const title = (
    <>
      {ree.name}
      {deleted ? <Badge>{r.deletedBadge}</Badge> : <Badge tone={VISIBILITY_TONES[visibility]}>{t.consoleRees.rees.visibility[visibility]}</Badge>}
      {full && ree.pinOrder !== null && <Badge tone="info">{fill(r.pinned, { n: ree.pinOrder })}</Badge>}
      {detail.publishes.forced > 0 && <Badge tone="warn">{fill(r.forcedBadge, { n: n(detail.publishes.forced) })}</Badge>}
    </>
  );
  const actions =
    full && !deleted ? (
      <>
        {live && (
          <Link href={`/r/${ree.slug}`} className={textActionClass()} target="_blank" rel="noreferrer">
            <CI name="globe" />
            {r.publicPage}
          </Link>
        )}
        <PinActions t={t} ree={{ id: ree.id, pinOrder: ree.pinOrder }} />
        <ModerateAction t={t} ree={{ id: ree.id, visibility }} head winner={winner} />
      </>
    ) : undefined;
  return (
    <>
      <PageHead title={title} lede={[full && !deleted && visibility !== 'moderated' && ree.slug ? `${detail.ownerName} · ${ree.slug}` : detail.ownerName, winner && !deleted && visibility !== 'moderated' ? fill(t.consoleBountyReview.takedown.winnerLede, { date: winner.until }) : null].filter(Boolean).join(' · ')} actions={actions} />
      {deleted && (
        <Note tone="warn" avatar={<CI name="trash" />}>
          {fill(r.deleted, { date: formatDay(ree.deletedAt!) })}
        </Note>
      )}
      {!deleted && visibility === 'moderated' && ree.moderatedAt && (
        <Note tone="err" avatar={<CI name="eyeoff" />}>
          {ree.moderatedReason ? fill(r.moderatedReason, { time: formatDateTime(ree.moderatedAt, locale), reason: ree.moderatedReason }) : fill(r.moderated, { time: formatDateTime(ree.moderatedAt, locale) })}
        </Note>
      )}
      {full && (
        <StatGrid
          items={[
            { value: n(answers.others), label: r.metrics.answers, note: answers.own > 0 ? fill(t.consoleRees.rees.ownAnswers, { n: n(answers.own) }) : undefined },
            { value: n(sources.total), label: r.metrics.sources },
            { value: n(sources.ready), label: r.metrics.ready },
            { value: n(QUERY_BASE_FEE + ree.queryFee), label: r.metrics.price, note: fill(r.metrics.priceNote, { base: n(QUERY_BASE_FEE), fee: n(ree.queryFee) }) },
          ]}
        />
      )}
    </>
  );
}

/** The five tabs as addresses (the mockup's adm-tabs); `from` rides along. */
export function ReeTabsNav({ t, id, from, active }: { t: Messages; id: string; from: string | null; active: ReeTab }) {
  return <ConsoleTabs label={t.consoleRees.ree.tabsLabel} tabs={REE_TABS.map((tab) => ({ href: reeDetailHref(id, from, tab), label: t.consoleRees.ree.tabs[tab], active: tab === active }))} />;
}

/* ------------------------------------------------------------- overview */

/** A count that opens the sources tab filtered to it: "12 →". */
function CountLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="cn-rees-to">
      {children}
      <CI name="arrow" />
    </Link>
  );
}

/** The overview (the mockup's ree): persona and samples, owner and sources, identity, and the public Q&A at a glance. */
export function ReeOverviewTab({ t, locale, detail, from, qa }: { t: Messages; locale: Locale; detail: AdminReeDetail; from: string | null; qa: AdminPublicQa[] }) {
  const r = t.consoleRees.ree;
  const { ree, sources } = detail;
  const n = (value: number) => formatNumber(value, locale);
  const category = (t.common.categories as Record<string, string>)[ree.category] ?? ree.category;
  const separator = locale === 'zh' ? '、' : ', ';
  return (
    <>
      <div className="cn-2">
        <Panel title={r.prompt.title}>
          <CodeBlock className="cn-rees-prompt">{ree.systemPrompt || r.prompt.empty}</CodeBlock>
          <p className={ree.sampleQuestions.length ? 'cn-rees-samples' : 'ui-fine'}>{ree.sampleQuestions.length ? ree.sampleQuestions.join(' · ') : r.prompt.noSamples}</p>
        </Panel>
        <Panel title={r.owner.title}>
          <KeyValues
            className="cn-rees-kv"
            items={[
              [
                r.owner.owner,
                <Link key="owner" href={`/admin/users/${ree.ownerId}`} className="cn-rees-to">
                  {[detail.ownerName, detail.ownerEmail].filter(Boolean).join(' · ')}
                </Link>,
              ],
              ...(['ready', 'processing', 'failed', 'paused'] as const).map(
                (state) => [r.states[state], <CountLink key={state} href={reeDetailHref(ree.id, from, 'sources', { sourceStatus: state })}>{n(sources[state])}</CountLink>] as const,
              ),
            ]}
          />
        </Panel>
      </div>
      <div className="cn-2">
        <Panel title={r.identity.title}>
          <KeyValues
            items={[
              [r.identity.idSlug, <span key="id" className="cn-rees-id">{[ree.id, ree.slug].filter(Boolean).join(' · ')}</span>],
              [r.identity.categoryTags, ree.tags.length ? `${category} · ${ree.tags.join(separator)}` : category],
              [r.identity.dates, `${formatDay(ree.createdAt)} · ${formatDay(ree.updatedAt)}`],
              [r.identity.knowledge, fill(r.identity.sources, { n: n(sources.total) })],
              ...(detail.publishes.latest
                ? [
                    [
                      r.identity.lastPublish,
                      fill(r.identity.publishLine, {
                        time: formatDateTime(detail.publishes.latest.createdAt, locale),
                        label: detail.publishes.latest.label,
                        result: detail.publishes.latest.forced ? r.identity.forced : r.identity.passed,
                        via: r.identity.via[detail.publishes.latest.via],
                      }),
                    ] as const,
                  ]
                : []),
            ]}
          />
        </Panel>
        <Panel title={r.qa.title}>{qa.length ? <ReePublicQaTable reeId={ree.id} rows={qa} compact /> : <p className="ui-fine">{r.qa.empty}</p>}</Panel>
      </div>
    </>
  );
}

/* -------------------------------------------------------------- sources */

/** The sources tab (the mockup's r-src): the filter, the table with 查看, and its pages; with none at all, 还没有来源. */
export function ReeSourcesTab({
  t,
  id,
  from,
  filter,
  data,
}: {
  t: Messages;
  locale: Locale;
  id: string;
  from: string | null;
  filter: SourceFilter;
  data: { items: { id: string; title: string; kind: string; state: keyof typeof STATE_TONES; updatedAt: Date }[]; total: number; page: number; size: number };
}) {
  const s = t.consoleRees.ree.sources;
  const states = t.consoleRees.ree.states;
  const filtered = Boolean(filter.q) || filter.status !== 'all';
  if (!data.total && !filtered) return <StateCard icon="book" title={s.none} />;
  const keep = { q: filter.q, status: filter.status };
  const kinds = t.common.kinds as Record<string, string>;
  return (
    <section className="cn-stack">
      <SourceFilters
        q={filter.q}
        status={filter.status}
        options={ADMIN_SOURCE_STATES.map((state) => [state, state === 'all' ? s.allStatuses : states[state]] as [string, string])}
        resetHref={reeDetailHref(id, from, 'sources')}
      />
      <RecordsTable
        t={t}
        label={t.consoleRees.ree.tabs.sources}
        empty={t.console.list.emptyBody}
        actions
        widths={[2, 0.8, 0.8, 0.6]}
        head={[s.columns.title, s.columns.kind, s.columns.state, '']}
        rows={data.items.map((source) => [
          source.title,
          kinds[source.kind] ?? source.kind,
          <Badge key="state" tone={STATE_TONES[source.state]}>
            {states[source.state]}
          </Badge>,
          <OpenLink key="view" href={reeSourceHref(id, source.id, from, sourceParams({ ...keep, page: data.page }))} prefetch={false}>
            {s.view}
          </OpenLink>,
        ])}
      />
      <LinkPager t={t} page={data.page} total={data.total} size={data.size} sizes={[]} href={(page) => reeDetailHref(id, from, 'sources', sourceParams({ ...keep, page }))} />
    </section>
  );
}

/** Nothing here (the mockup's r-nf, src-nf): the way back as a small primary button. */
export function NotFoundCard({ title, href, label }: { title: string; href: string; label: string }) {
  return (
    <StateCard
      icon="book"
      title={title}
      actions={
        <Link href={href} className={buttonClass('primary', { small: true })}>
          {label}
        </Link>
      }
    />
  );
}
