'use client';

import { useState } from 'react';
import { PublishDialog } from '@/components/ree-create/publish-dialog';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { Button, type ButtonLook } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/client/upload';
import { reeState } from '@/lib/domain/my-rees';
import { useKeepPublic } from '@/components/my-rees/keep-public-dialog';

/**
 * 发布 / 暂停发布. It uses the saved settings and is apart from saving them;
 * only a public Ree that is not taken down has it, and the server checks
 * both again. 发布 opens the publish check (docs/design/self-test.md §1.1);
 * 暂停发布 is done at once. What went wrong is said in a toast: the button
 * may sit in a table row.
 */
export function PublishButton({ ree, look = 'secondary', small = true }: {
  ree: { id: string; name: string; isPublic: boolean; isPublished: boolean; moderatedAt?: Date | string | null };
  look?: ButtonLook;
  small?: boolean;
}) {
  const { t } = useI18n();
  const p = t.rees.publication;
  const router = useNavigationRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const keep = useKeepPublic('unpublish');
  const state = reeState(ree);
  if (state !== 'published' && state !== 'unpublished') return null;
  const published = state === 'published';

  async function unpublish(confirmKeepPublic = false) {
    setBusy(true);
    const result = await api<{ error?: string }>(`/api/rees/${ree.id}/publication`, { method: 'POST', json: { isPublished: false, ...(confirmKeepPublic ? { confirmKeepPublic } : {}) } });
    setBusy(false);
    /* A bounty winner inside its keep-public period: warn first, then send it again if the owner goes on. */
    if (keep.check(result, () => unpublish(true))) return;
    if (!result.ok) {
      toast(result.data.error === 'not_public' ? p.notPublic : result.data.error === 'moderated' ? p.moderated : t.common.errors.generic);
      return;
    }
    toast(p.unpublishedDone);
    router.refresh();
  }

  return (
    <>
      <Button look={look} small={small} icon={published ? 'pause' : 'globe'} busy={busy} aria-label={`${published ? p.unpublish : p.publish}: ${ree.name}`} onClick={() => (published ? void unpublish() : setChecking(true))}>
        {busy ? p.saving : published ? p.unpublish : p.publish}
      </Button>
      {keep.dialog}
      {!published && (
        <PublishDialog
          open={checking}
          reeId={ree.id}
          name={ree.name}
          onClose={() => setChecking(false)}
          onPublished={() => {
            setChecking(false);
            toast(p.publishedDone);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
