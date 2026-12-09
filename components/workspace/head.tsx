import { OwnerBack } from '@/components/statistics/owner/detail';
import { PageHead } from '@/components/ui/kit/page';
import { Badge } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import './workspace-lists.css';

/** The way back to 我的 Ree and the title, with who can see it: the head of both lists. */
export function WorkspaceHead({ t, title, lede }: { t: Messages; title: string; lede: string }) {
  return (
    <>
      <OwnerBack t={t} />
      <div className="wsl-head">
        <PageHead
          title={
            <>
              {title}{' '}
              <Badge tone="mute" icon="lock">
                {t.statistics.workspace.mine}
              </Badge>
            </>
          }
          lede={lede}
        />
      </div>
    </>
  );
}
