'use client';

import { useState } from 'react';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { IconButton } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/client/upload';

/** Takes a Ree off 我的收藏; the list reloads without it. Every Ree on that list is a favourite, so it never adds one. */
export function RemoveFavorite({ ree, returnTo }: { ree: { id: string; name: string }; returnTo: string }) {
  const { t } = useI18n();
  const f = t.rees.favorite;
  const toast = useToast();
  const router = useNavigationRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    const result = await api(`/api/rees/${ree.id}/favorite`, { method: 'DELETE' });
    setBusy(false);
    if (result.status === 401) return router.push(`/login?returnTo=${encodeURIComponent(returnTo)}`);
    if (!result.ok) return toast(f.failed);
    toast(f.removed);
    router.refresh();
  }

  return <IconButton icon="bookmark" flat className="myr-fav" label={`${f.remove}: ${ree.name}`} disabled={busy} aria-busy={busy || undefined} onClick={() => void remove()} />;
}
