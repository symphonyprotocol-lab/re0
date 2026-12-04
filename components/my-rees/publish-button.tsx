'use client';

import { useState } from 'react';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { Button, type ButtonLook } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/client/upload';
import { reeState } from '@/lib/domain/my-rees';

/**
 * 发布 / 暂停发布. It uses the saved settings and is apart from saving them;
 * only a public Ree that is not taken down has it, and the server checks
 * both again. What went wrong is said in a toast: the button may sit in a
 * table row.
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
  const state = reeState(ree);
  if (state !== 'published' && state !== 'unpublished') return null;
  const published = state === 'published';

  async function toggle() {
    setBusy(true);
    const result = await api<{ error?: string }>(`/api/rees/${ree.id}/publication`, { method: 'POST', json: { isPublished: !published } });
    setBusy(false);
    if (!result.ok) {
      toast(result.data.error === 'not_public' ? p.notPublic : result.data.error === 'moderated' ? p.moderated : t.common.errors.generic);
      return;
    }
    toast(published ? p.unpublishedDone : p.publishedDone);
    router.refresh();
  }

  return (
    <Button look={look} small={small} icon={published ? 'pause' : 'globe'} busy={busy} aria-label={`${published ? p.unpublish : p.publish}: ${ree.name}`} onClick={() => void toggle()}>
      {busy ? p.saving : published ? p.unpublish : p.publish}
    </Button>
  );
}
