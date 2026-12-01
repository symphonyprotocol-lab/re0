'use client';

import { useOptimistic, useTransition } from 'react';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';

/** Saves or unsaves a Ree; for a visitor (`favorite` undefined), signs in and comes back. What the old pages' ReeFavoriteButton does, in the new look. */
export function SaveRee({ ree, favorite, returnTo }: { ree: { id: string; name: string }; favorite?: boolean; returnTo: string }) {
  const { t } = useI18n();
  const f = t.rees.favorite;
  const toast = useToast();
  const router = useRouter();
  const [saved, setSaved] = useOptimistic(Boolean(favorite));
  const [pending, start] = useTransition();
  const loginHref = `/login?returnTo=${encodeURIComponent(returnTo)}`;

  if (favorite === undefined) {
    const label = fill(f.signIn, { name: ree.name });
    return (
      <Link rel="nofollow" href={loginHref} className="ui-icon-btn" aria-label={label} title={label}>
        <Icon name="bookmark" className="" />
      </Link>
    );
  }

  const toggle = () =>
    start(async () => {
      const next = !saved;
      setSaved(next);
      try {
        const response = await fetch(`/api/rees/${ree.id}/favorite`, { method: next ? 'PUT' : 'DELETE' });
        if (response.status === 401) return router.push(loginHref);
        if (response.status === 404) return toast(f.unavailable);
        if (!response.ok) return toast(f.failed);
        toast(next ? f.added : f.removed);
        router.refresh();
      } catch {
        toast(f.failed);
      }
    });

  return (
    <button type="button" className="ui-icon-btn about-save" aria-label={fill(f.toggle, { name: ree.name })} aria-pressed={saved} aria-busy={pending || undefined} title={saved ? f.remove : f.add} disabled={pending} onClick={toggle}>
      <Icon name="bookmark" className="" />
    </button>
  );
}
