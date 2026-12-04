import { NotFoundMark } from '@/components/shell/page-view';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { buttonClass } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { Icon } from '@/components/ui/icons';
import { serverMessages } from '@/i18n/server';

/** `/r/[slug]` for one that is unknown, private, unpublished, taken down or deleted: it never says which. */
export default async function PublicReeNotFound() {
  const { t } = await serverMessages();
  const p = t.discover.public.notFound;
  return (
    <main className={`${UI_ROOT} ui-page`}>
      <NotFoundMark />
      <div className="ui-page-in">
        <section className="ui-card ui-state">
          <span className="ui-state-icon">
            <Icon name="compass" className="" />
          </span>
          <h1 className="ui-h2">{p.title}</h1>
          <p>{p.body}</p>
          <div className="ui-state-actions">
            <Link href="/explore" className={buttonClass('primary')}>
              {p.back}
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
