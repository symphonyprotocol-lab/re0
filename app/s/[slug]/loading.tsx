import { serverMessages } from '@/i18n/server';
import { Loading, SkeletonCard } from '@/components/ui/kit/parts';
import { ShareFrame } from '@/components/share/share-frame';

/** The share page while it loads: its frame, and the first screen's two halves as shapes. */
export default async function ShareLoading() {
  const { t } = await serverMessages();
  return (
    <ShareFrame powered={t.share.page.powered} signedIn={false}>
      <div className="shp-hero" aria-busy="true">
        <SkeletonCard />
        <SkeletonCard />
      </div>
      <div className="ui-sr">
        <Loading>{t.common.actions.loading}</Loading>
      </div>
    </ShareFrame>
  );
}
