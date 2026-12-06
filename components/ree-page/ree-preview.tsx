'use client';

import { useParams, useRouter } from 'next/navigation';
import { startTransition, useEffect, type ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useRouteLoading } from '@/components/shell/navigation-provider';
import { ReeView } from '@/components/ree-page/ree-view';
import type { ReeTab } from '@/components/ree-page/rules';
import { Icon } from '@/components/ui/icons';
import { TileSkeleton } from '@/components/ui/kit/discover';
import { Button, buttonClass, Note, StateCard } from '@/components/ui/kit/parts';
import { Page } from '@/components/ui/kit/page';
import { useI18n } from '@/i18n/client';
import { useReePreviewDraft } from '@/lib/client/ree-preview';
import { QUERY_BASE_FEE } from '@/lib/constants';
import type { PublicRee } from '@/lib/services/public-rees';
import type { ReePageFigures } from '@/lib/services/ree-page';
import type { SourceMix } from '@/lib/services/share-landing';

/** 「← {name} / 预览」 over the page; without a name, 返回设置. */
function Crumb({ id, name }: { id: string; name?: string }) {
  const { t } = useI18n();
  const s = t.reeSetup.settings;
  return (
    <p className="rpv-crumb">
      <Link href={`/rees/${id}/settings`} className="ui-link">
        <Icon name="arrowLeft" className="" />
        {name ?? s.backToSettings}
      </Link>
      {name && <span aria-current="page"> / {s.preview}</span>}
    </p>
  );
}

function Frame({ busy, children }: { busy?: boolean; children: ReactNode }) {
  return (
    <Page className="reepg-page rpv-page" busy={busy}>
      {children}
    </Page>
  );
}

/**
 * The owner's preview, `/rees/[id]/preview` (design v47 访客预览): the Ree
 * page as visitors will see it, with nothing to press. Over it, what it
 * shows -- the saved settings, or the settings form as it was when the
 * preview opened (`draftId`, lib/client/ree-preview.ts) -- and 返回设置.
 * While that form is read, only the note shows; when it can no longer be
 * read, the note says so and the saved settings show.
 */
export function ReePreview({ saved, draftId, tab, now, mix, figures }: {
  saved: PublicRee;
  draftId?: string;
  tab: ReeTab;
  now: number;
  mix: readonly SourceMix[];
  figures: ReePageFigures;
}) {
  const { t } = useI18n();
  const s = t.reeSetup.settings;
  const result = useReePreviewDraft(draftId, saved);
  const draft = result === 'unavailable' ? null : result;
  const queryFee = draft?.fields.queryFee ?? saved.queryFee;
  const ree = draft ? { ...saved, ...draft.fields, queryFee, price: QUERY_BASE_FEE + queryFee } : saved;
  const reading = Boolean(draftId) && !result;
  const gone = result === 'unavailable';
  const note = draft ? s.draftPreviewNote : gone ? s.draftPreviewUnavailable : reading ? s.draftPreviewLoading : s.previewNote;

  return (
    <Frame>
      <Crumb id={saved.id} name={ree.name} />
      <div className="rpv-ban">
        <Note tone={gone ? 'warn' : 'info'} icon={reading ? 'loader' : gone ? 'alert' : 'eye'} role={draftId ? 'status' : undefined}>
          {note}
        </Note>
        <Link href={`/rees/${saved.id}/settings`} className={buttonClass('secondary', { small: true })}>
          <Icon name="arrowLeft" className="" />
          {s.backToSettings}
        </Link>
      </div>
      {!reading && (
        <ReeView
          key={draftId}
          ree={ree}
          tab={tab}
          viewerId={saved.ownerId}
          now={now}
          related={null}
          author={null}
          comments={null}
          posts={null}
          mix={mix}
          figures={figures}
          preview={{ coverSrc: draft ? draft.coverSrc : undefined }}
        />
      )}
    </Frame>
  );
}

/** While the preview loads: its skeletons. */
export function ReePreviewLoading() {
  useRouteLoading();
  const { t } = useI18n();
  const { id } = useParams<{ id: string }>();
  return (
    <Frame busy>
      <Crumb id={id} />
      <h1 className="ui-sr">{t.reeSetup.settings.preview}</h1>
      {/* The mock-up's two: a Ree's, then a post's. */}
      <TileSkeleton />
      <TileSkeleton post />
    </Frame>
  );
}

/** The preview failed: 加载失败, whose 重试 asks the server again. */
export function ReePreviewError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  useEffect(() => console.error(error), [error]);
  return (
    <Frame>
      <Crumb id={id} />
      <h1 className="ui-sr">{t.reeSetup.settings.preview}</h1>
      <StateCard
        error
        icon="alert"
        title={t.account.failed.title}
        body={t.account.failed.body}
        actions={
          <Button
            look="primary"
            small
            icon="refresh"
            onClick={() =>
              startTransition(() => {
                router.refresh();
                reset();
              })
            }
          >
            {t.common.actions.retry}
          </Button>
        }
      />
    </Frame>
  );
}
