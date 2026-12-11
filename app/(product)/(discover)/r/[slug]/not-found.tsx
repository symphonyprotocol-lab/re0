import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { NotFoundCard } from '@/components/site/not-found-card';
import { PublicPage } from '@/components/site/public-page';
import { Icon } from '@/components/ui/icons';
import { buttonClass } from '@/components/ui/kit/parts';

/**
 * `/r/[slug]` for a slug that is unknown, private or taken down: the site's
 * not-found card and the way back to Explore, inside the product layout's
 * frame, signed in or not.
 */
export default async function PublicReeNotFound() {
  const { t, locale } = await serverMessages();
  const p = t.discover.public.notFound;
  return (
    <I18nScope t={t} locale={locale} names={['publicPages.loading']}>
      <PublicPage>
        <NotFoundCard title={p.title} body={p.body}>
          <Link href="/explore" className={buttonClass('primary')}>
            {p.back}
            <Icon name="arrow" className="" />
          </Link>
        </NotFoundCard>
      </PublicPage>
    </I18nScope>
  );
}
