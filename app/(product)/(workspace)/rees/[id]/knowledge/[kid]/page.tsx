import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SOURCE_ICONS } from '@/components/knowledge/kind-icons';
import { KnowledgePreviewPage } from '@/components/knowledge/knowledge-preview-page';
import { ReeHeader } from '@/components/my-rees/ree-header';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { NotFoundCard } from '@/components/site/not-found-card';
import { buttonClass } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { knowledgeQuery } from '@/lib/http/knowledge';
import { currentUser } from '@/lib/http/session';
import { db } from '@/lib/infra/db';
import { knowledgeHeader, matchingIds } from '@/lib/services/knowledge';
import { reeBounty, RUNS_AHEAD } from '@/lib/services/my-bounties';
import { ownedRee } from '@/lib/services/rees';
import '@/components/knowledge/ree-knowledge.css';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'knowledge.audio', 'knowledge.busyTitle', 'knowledge.chunk', 'knowledge.chunksTitle',
  'knowledge.contentEmpty', 'knowledge.details', 'knowledge.failedTitle', 'knowledge.find',
  'knowledge.findLabel', 'knowledge.matches', 'knowledge.nextMatch', 'knowledge.page',
  'knowledge.preview', 'knowledge.previewTabs',
];

type Props = { params: Promise<{ id: string; kid: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.knowledge.page.title };
}

/**
 * `/rees/[id]/knowledge/[kid]`: one source on its own page. The library's
 * filters ride along in the query, so previous / next walk the same list
 * the owner came from; `?t=` starts audio at a citation's second.
 */
export default async function KnowledgeSourcePage({ params, searchParams }: Props) {
  const { id, kid } = await params;
  const raw = await searchParams;
  const user = (await currentUser())!;
  const ree = await ownedRee(db(), user.id, id);
  if (!ree) notFound();
  const { t, locale } = await serverMessages();
  const k = t.knowledge;
  const [header, bounty] = await Promise.all([knowledgeHeader(ree.id, kid), reeBounty(ree.id)]);

  const filters = new URLSearchParams();
  for (const name of ['q', 'kind', 'folder', 'status', 'sort', 'size', 'page', 'view']) {
    const value = raw[name];
    if (typeof value === 'string' && value) filters.set(name, value);
  }
  const listHref = `/rees/${ree.id}/knowledge${filters.size ? `?${filters}` : ''}`;
  const sourceHref = (other: string) => `/rees/${ree.id}/knowledge/${other}${filters.size ? `?${filters}` : ''}`;

  if (!header) {
    return (
      <I18nScope t={t} locale={locale} names={MESSAGES}>
        <main className={`${UI_ROOT} ui-page is-glow`}>
          <div className="ui-page-in">
            <ReeHeader ree={ree} active="knowledge" bounty={bounty} />
            {/* v48 nf-source: the site's narrow not-found card. */}
            <NotFoundCard icon="book" title={k.page.missingTitle} body={k.page.missingBody}>
              <Link href={listHref} className={buttonClass('primary')}>
                {k.page.back}
                <Icon name="arrow" className="" />
              </Link>
            </NotFoundCard>
          </div>
        </main>
      </I18nScope>
    );
  }

  const ids = await matchingIds(ree.id, knowledgeQuery(filters));
  const index = ids.indexOf(kid);
  const previous = index > 0 ? sourceHref(ids[index - 1]!) : null;
  const next = index >= 0 && index < ids.length - 1 ? sourceHref(ids[index + 1]!) : null;
  const time = Number(typeof raw.t === 'string' ? raw.t : NaN);
  const child = Number(typeof raw.child === 'string' ? raw.child : 0);

  const step = (href: string | null, label: string, icon: 'arrowLeft' | 'arrow') =>
    href ? (
      <Link href={href} className="rkn-ib" aria-label={label} title={label}>
        <Icon name={icon} className="" />
      </Link>
    ) : (
      <button type="button" className="rkn-ib" aria-label={label} title={label} disabled>
        <Icon name={icon} className="" />
      </button>
    );

  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <main className={`${UI_ROOT} ui-page is-glow`}>
        <div className="ui-page-in">
          <ReeHeader ree={ree} active="knowledge" bounty={bounty} />
          <div className="rkn-pv">
            <nav className="rkn-pv-h" aria-label={k.page.title}>
              <Link href={listHref} className="rkn-back">
                <Icon name="arrowLeft" className="" />
                {k.pv.back}
              </Link>
              <span className="rkn-grow" />
              <span className="rkn-fine">
                {index < 0 ? '—' : index + 1} / {ids.length}
              </span>
              {step(previous, k.pv.previous, 'arrowLeft')}
              {step(next, k.pv.next, 'arrow')}
            </nav>
            <h1 className="rkn-h1">
              <span>
                <Icon name={SOURCE_ICONS[header.kind]} className="" />
              </span>
              {header.title}
            </h1>
            <KnowledgePreviewPage
              reeId={ree.id}
              knowledgeId={kid}
              initialTime={Number.isFinite(time) && time >= 0 ? time : null}
              initialChild={Number.isInteger(child) && child >= 0 ? child : 0}
              previousHref={previous}
              nextHref={next}
              inBounty={bounty?.kind === 'entered' && RUNS_AHEAD.has(bounty.state)}
            />
          </div>
        </div>
      </main>
    </I18nScope>
  );
}
