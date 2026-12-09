import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { serverMessages } from '@/i18n/server';
import { ConsolePage } from '@/components/admin/console-topbar';
import { ConsoleState } from '@/components/admin/govern-kit';
import { buttonClass } from '@/components/ui/kit/parts';

/**
 * An unknown console record (`notFound()` from any console page): the
 * mockup's not-found card (aud-nf, r-nf) inside the console frame, and the
 * way back to the overview.
 */
export default async function ConsoleNotFound() {
  const { t } = await serverMessages();
  const p = t.console.notFound;
  return (
    <ConsolePage>
      <ConsoleState
        icon="search"
        title={p.title}
        body={p.body}
        actions={
          <Link href="/admin/overview" className={buttonClass('primary', { small: true })}>
            {p.back}
          </Link>
        }
      />
    </ConsolePage>
  );
}
