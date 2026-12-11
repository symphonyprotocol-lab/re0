import { failureLabel } from '@/components/knowledge/failure-label';
import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import type { ReactNode } from 'react';
import { ADMIN_SOURCE_PAGE_SIZE, PREVIEW_CHILDREN_PAGE_SIZE } from '@/lib/constants';
import { param } from '@/lib/domain/list';
import { adminRee, adminReeSource, sourceFilter } from '@/lib/services/admin-rees';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatBytes, formatDateTime, formatNumber } from '@/i18n/format';
import { Badge, Note, StateCard } from '@/components/ui/kit/parts';
import { BackLink, KeyValues, PageHead, Panel, SearchField, TextAction, textActionClass } from '@/components/ui/kit/records';
import { CI } from '@/components/admin/console-icon';
import { ConsolePage } from '@/components/admin/console-topbar';
import { NotFoundCard, reeBackPath, reeDetailHref, reeSourceHref, sourceParams } from '@/components/admin/ree-detail';
import '@/components/admin/cn-rees.css';

type Props = { params: Promise<{ id: string; kid: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The preview shows this much of a source's text; the rest stays in the database. */
const PREVIEW_CHARS = 200_000;
/** Marks drawn in one preview; the count above the text still covers every match. */
const MARKS_MAX = 1000;

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: `${t.consoleRees.ree.tabs.sources} · ${t.consoleRees.rees.title}` };
}

function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** How often `query` occurs in `text`, ignoring case (prototype admin-ree-source.js `matches`). */
function countMatches(text: string, query: string): number {
  if (!query) return 0;
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  let total = 0;
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + needle.length)) total += 1;
  return total;
}

/**
 * `text` with the matches of `query` marked (prototype `marked`); `budget`
 * counts the marks left for the whole preview.
 */
function marked(text: string, query: string, budget: { left: number }): ReactNode {
  if (!query) return text;
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  const parts: ReactNode[] = [];
  let at = 0;
  for (let hit = lower.indexOf(needle); hit !== -1 && budget.left > 0; hit = lower.indexOf(needle, at)) {
    budget.left -= 1;
    parts.push(text.slice(at, hit), <mark key={hit}>{text.slice(hit, hit + needle.length)}</mark>);
    at = hit + needle.length;
  }
  parts.push(text.slice(at));
  return parts;
}

/** The saved text as the prototype's reader shows it (`body`): code as one block, else `#` headings, paragraphs and gaps. */
function ContentBody({ text, query, code }: { text: string; query: string; code: boolean }) {
  const budget = { left: MARKS_MAX };
  if (code) return <pre className="cn-rees-codetext">{marked(text, query, budget)}</pre>;
  return text.split('\n').map((line, index) => {
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) {
      const Tag = `h${heading[1]!.length + 1}` as 'h2' | 'h3' | 'h4';
      return <Tag key={index}>{marked(heading[2]!, query, budget)}</Tag>;
    }
    return line.trim() ? <p key={index}>{marked(line, query, budget)}</p> : <div key={index} className="cn-rees-gap" />;
  });
}

/**
 * `/admin/rees/[id]/sources/[kid]` (the mockup's src-d and its states): a
 * read-only look at one source's saved text, with previous / next through
 * the sources list as it was filtered (in the head's actions). Find-in-text (`contentQ`) marks and
 * counts matches; a site's pages or a repository's files are searchable
 * (`childQ`), 30 to a page (`childPage`), and picking one (`child`) shows
 * only its part of the text. All of it lives in the URL. Every load sends the
 * text again, so each is a recorded view; links here are never prefetched.
 */
export default async function AdminSourcePage({ params, searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const s = t.consoleRees.source;
  const states = t.consoleRees.ree.states;
  const { id, kid } = await params;
  const query = await searchParams;
  const back = reeBackPath(query);
  const filter = sourceFilter(query);
  const valid = UUID.test(id) && UUID.test(kid);
  const detail = valid ? await adminRee(administrator, id) : null;
  /* One call per render: it records the view. */
  const found = detail ? await adminReeSource(administrator, id, kid, filter, param(query, 'child')) : null;
  const sourcesHref = reeDetailHref(id, back.from, 'sources', sourceParams(filter));
  if (!detail || !found) {
    const href = detail ? sourcesHref : back.href;
    const label = detail ? s.back : t.consoleRees.ree.back;
    return (
      <I18nScope t={t} locale={locale} names={['consoleBountyReview.errors', 'consoleBountyReview.takedown', 'consoleRees.ree']}>
        <ConsolePage>
          <BackLink href={href}>{label}</BackLink>
          <NotFoundCard title={s.notFound} href={href} label={label} />
        </ConsolePage>
      </I18nScope>
    );
  }
  const { source } = found;
  const n = (value: number) => formatNumber(value, locale);
  const contentQ = param(query, 'contentQ').trim().slice(0, 200);
  const childQ = param(query, 'childQ').trim().slice(0, 200);
  const children = source.children;
  const childIndex = found.child;
  const selected = childIndex === null ? null : children[childIndex]!;
  const needle = childQ.toLowerCase();
  const filteredChildren = children
    .map((child, index) => ({ child, index }))
    .filter(({ child }) => !needle || [child.path, child.label, child.url].filter(Boolean).join(' ').toLowerCase().includes(needle));
  const childPages = Math.max(1, Math.ceil(filteredChildren.length / PREVIEW_CHILDREN_PAGE_SIZE));
  const childPageParam = Number(param(query, 'childPage'));
  const childPage = Number.isInteger(childPageParam) && childPageParam > 1 ? Math.min(childPages, childPageParam) : 1;
  const childItems = filteredChildren.slice((childPage - 1) * PREVIEW_CHILDREN_PAGE_SIZE, childPage * PREVIEW_CHILDREN_PAGE_SIZE);
  /* Children's offsets are JS string offsets into the whole content, so the slice is taken here. */
  const full = source.content ?? '';
  const text = selected ? full.slice(selected.offset, selected.offset + selected.length) : full;
  const shown = text.length > PREVIEW_CHARS ? text.slice(0, PREVIEW_CHARS) : text;
  const matches = countMatches(shown, contentQ);
  const state = { contentQ, childQ, child: childIndex, childPage: childPage > 1 ? childPage : null };
  const previewHref = (changes: Partial<Record<keyof typeof state, string | number | null>>) =>
    reeSourceHref(id, kid, back.from, { ...sourceParams(filter), ...state, ...changes });
  /* The GET forms carry everything else on the page as hidden fields (after the visible ones). */
  const hidden = (omit: (keyof typeof state)[]) =>
    Object.entries({ ...sourceParams(filter), ...state, from: back.from })
      .filter(([key, value]) => value !== null && value !== undefined && value !== '' && !omit.includes(key as keyof typeof state))
      .map(([key, value]) => <input key={key} type="hidden" name={key} value={String(value)} />);
  const kinds = t.common.kinds as Record<string, string>;
  const neighbour = (kidOf: string | null, position: number) =>
    kidOf ? reeSourceHref(id, kidOf, back.from, sourceParams({ q: filter.q, status: filter.status, page: Math.ceil(position / ADMIN_SOURCE_PAGE_SIZE) })) : null;
  const previous = found.position ? neighbour(found.previous, found.position - 1) : null;
  const next = found.position ? neighbour(found.next, found.position + 1) : null;
  const childLabel = source.kind === 'site' || source.kind === 'github' || source.kind === 'audio' ? s.children[source.kind] : s.children.other;
  /* A failure says why, as the owner's knowledge page does. */
  const notice = source.state === 'failed' ? `${s.failed} ${failureLabel(t, source.error)}` : source.state === 'processing' ? s.processing : '';
  const origin = source.source;
  const adjacent = (href: string | null, label: string, direction: 'previous' | 'next') => {
    const content =
      direction === 'previous' ? (
        <>
          <CI name="back" />
          {label}
        </>
      ) : (
        <>
          {label}
          <CI name="arrow" />
        </>
      );
    return href ? (
      <Link href={href} prefetch={false} className={textActionClass()}>
        {content}
      </Link>
    ) : (
      <TextAction disabled>{content}</TextAction>
    );
  };
  const code = source.kind === 'github' && selected !== null && !/\.(md|txt|markdown)$/i.test(selected.path ?? '');
  const recorded = (value: ReactNode) => value || s.notRecorded;

  return (
    <I18nScope t={t} locale={locale} names={['consoleBountyReview.errors', 'consoleBountyReview.takedown', 'consoleRees.ree']}>
      <ConsolePage>
        <BackLink href={sourcesHref}>{s.back}</BackLink>
        <PageHead
          title={
            <>
              {source.title}
              <Badge tone="info">{s.readOnly}</Badge>
            </>
          }
          lede={`${detail.ree.name} / ${kinds[source.kind] ?? source.kind} / ${states[source.state]}`}
          actions={
            <div className="cn-acts" role="group" aria-label={s.sequence}>
              {adjacent(previous, s.previous, 'previous')}
              <span className="ui-fine" role="status" aria-label={found.position ? fill(s.position, { position: found.position, total: found.total }) : s.outside}>
                {found.position ? `${n(found.position)} / ${n(found.total)}` : s.outside}
              </span>
              {adjacent(next, s.next, 'next')}
            </div>
          }
        />
        {source.deletedAt && (
          <Note tone="warn" avatar={<CI name="trash" />}>
            {s.deleted}
          </Note>
        )}
        {notice && (
          <Note tone={source.state === 'failed' ? 'err' : 'info'} avatar={<CI name={source.state === 'failed' ? 'alert' : 'loader'} />}>
            {notice} {full ? s.saved : s.noText}
          </Note>
        )}
        <Panel>
          <KeyValues
            items={[
              [
                s.fields.location,
                origin ? (
                  /^https?:\/\//.test(origin) ? (
                    <a key="origin" href={origin} target="_blank" rel="noreferrer noopener" className="cn-rees-ext">
                      {origin.replace(/^https?:\/\//, '')}
                    </a>
                  ) : (
                    origin
                  )
                ) : (
                  s.notRecorded
                ),
              ],
              [s.fields.origin, recorded(source.fileName ? (source.fileSize ? `${source.fileName} · ${formatBytes(source.fileSize)}` : source.fileName) : null)],
              [s.fields.updated, formatDateTime(source.updatedAt, locale)],
              [s.fields.length, full ? `${fill(s.fields.chars, { n: n(full.length) })} · ${fill(s.fields.chunks, { n: n(found.chunks) })}` : '—'],
            ]}
          />
        </Panel>
        <div className={children.length ? 'cn-rees-ch' : undefined}>
          {children.length > 0 && (
            <Panel title={childLabel} small={n(children.length)} className="cn-rees-children">
              <form action={`/admin/rees/${id}/sources/${kid}`} method="get" id="admin-source-child-search" role="search">
                <SearchField name="childQ" defaultValue={childQ} maxLength={200} placeholder={s.childSearch} aria-label={s.childSearchLabel} />
                {hidden(['childQ', 'childPage'])}
              </form>
              <nav className="cn-rees-childlist" aria-label={childLabel}>
                {childItems.map(({ child, index }) => (
                  <Link key={index} href={previewHref({ child: index })} prefetch={false} aria-current={index === childIndex ? 'true' : undefined}>
                    {[child.time !== undefined ? clock(child.time) : '', child.path || child.label || (child.time === undefined ? s.untitled : '')].filter(Boolean).join(' ')}
                  </Link>
                ))}
                {filteredChildren.length === 0 && <p className="ui-fine">{s.childEmpty}</p>}
              </nav>
              <p className="ui-fine cn-rees-childpages">
                {childPage > 1 && (
                  <Link href={previewHref({ childPage: childPage - 1 > 1 ? childPage - 1 : null })} prefetch={false} aria-label={s.childPrevious} title={s.childPrevious}>
                    <CI name="back" />
                  </Link>
                )}
                {fill(s.childPages, { page: childPage, pages: childPages })}
                {childPage < childPages && (
                  <Link href={previewHref({ childPage: childPage + 1 })} prefetch={false} aria-label={s.childNext} title={s.childNext}>
                    <CI name="arrow" />
                  </Link>
                )}
              </p>
              <Link href={previewHref({ child: null })} prefetch={false} className={textActionClass({ className: 'cn-rees-all' })} aria-current={childIndex === null ? 'true' : undefined}>
                {s.allText}
              </Link>
            </Panel>
          )}
          {shown ? (
            <section className="cn-rees-reader">
              <form action={`/admin/rees/${id}/sources/${kid}`} method="get" id="admin-source-content-search" role="search" className="ui-row">
                <h3>{selected ? selected.path || selected.label || s.untitled : source.kind === 'audio' ? s.transcript : s.text}</h3>
                <span className="cn-rees-sp" />
                <SearchField name="contentQ" defaultValue={contentQ} maxLength={200} placeholder={s.contentSearch} aria-label={s.contentSearchLabel} />
                <TextAction type="submit">{s.find}</TextAction>
                {contentQ && (
                  <>
                    <span role="status">{fill(s.matches, { n: n(matches) })}</span>
                    <Link href={previewHref({ contentQ: null })} prefetch={false} className={textActionClass()}>
                      {s.clear}
                    </Link>
                  </>
                )}
                {hidden(['contentQ'])}
              </form>
              {selected?.url && <p className="ui-fine">{selected.url}</p>}
              {text.length > PREVIEW_CHARS && (
                <Note tone="warn" avatar={<CI name="alert" />}>
                  {fill(s.truncated, { shown: n(PREVIEW_CHARS), total: n(text.length) })}
                </Note>
              )}
              <article className="cn-rees-text">
                <ContentBody text={shown} query={contentQ} code={code} />
              </article>
              <p className="ui-fine">{s.footer}</p>
            </section>
          ) : (
            <StateCard icon="book" title={s.emptyTitle} body={s.emptyBody} />
          )}
        </div>
      </ConsolePage>
    </I18nScope>
  );
}
