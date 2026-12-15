'use client';

import { useOptimistic, useTransition } from 'react';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useOneAtATime } from '@/components/content/one-at-a-time';
import { favoriteRee } from '@/components/content/requests';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { buttonClass } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { safeReturnTo } from '@/lib/domain/auth';
import './favorite-button.css';

/** Where signing in to save a Ree comes back to: a long address loses its parameters, and anything off the site is dropped. */
const favoriteLoginHref = (returnTo: string) => `/login?returnTo=${encodeURIComponent(safeReturnTo(returnTo.length <= 512 ? returnTo : returnTo.split('?')[0]))}`;

/**
 * Saves or unsaves a Ree. It shows at once, goes back if it failed, and then
 * refreshes the page, so lists of saved Rees follow. `favorite` undefined is
 * a visitor: the button signs in and comes back to `returnTo`. Leave it out
 * on the viewer's own Ree.
 *
 * `look`: an icon (`icon`), the same on a cover (`cover`), or with its words
 * (`button`).
 */
export function FavoriteButton({ ree, favorite, returnTo, look = 'icon', onChange, onSay }: {
  ree: { id: string; name: string };
  favorite?: boolean;
  returnTo: string;
  look?: 'icon' | 'cover' | 'button';
  /** Saved or unsaved, once the server has it: for a list whose `favorite` the refresh does not reach. */
  onChange?: (favorite: boolean) => void;
  /** For a list that says what happened above itself (收藏): it gets the words, and there is no toast. */
  onSay?: (said: { ok: boolean; text: string }) => void;
}) {
  const { t } = useI18n();
  const f = t.rees.favorite;
  const toast = useToast();
  const router = useRouter();
  const [selected, setSelected] = useOptimistic(Boolean(favorite));
  const [pending, start] = useTransition();
  const { run } = useOneAtATime();
  const loginHref = favoriteLoginHref(returnTo);
  const named = look === 'button';
  const className = named ? buttonClass('white', { small: true, className: 'fav-btn' }) : `ui-icon-btn is-flat fav-btn${look === 'cover' ? ' is-on-cover' : ''}`;

  if (favorite === undefined) {
    const label = fill(f.signIn, { name: ree.name });
    return (
      <Link rel="nofollow" href={loginHref} className={className} aria-label={label} title={label}>
        <Icon name="bookmark" className="" />
        {named && f.add}
      </Link>
    );
  }

  async function save(next: boolean) {
    setSelected(next);
    const result = await favoriteRee(ree.id, next);
    /* Any but `done`: nothing has changed, and it goes back by itself. */
    if (result === 'signIn') return router.push(loginHref);
    const said = result === 'done' ? { ok: true, text: next ? f.added : f.removed } : { ok: false, text: f[result] };
    if (onSay) onSay(said);
    else toast(said.text);
    if (!said.ok) return;
    start(() => onChange?.(next));
    router.refresh();
  }

  function toggle() {
    /* Still refreshing after the last one. */
    if (pending) return;
    void run(() => new Promise<void>((done) => start(() => save(!selected).finally(done))));
  }

  return (
    /* aria-disabled, not disabled: a disabled button would lose the focus while it saves. */
    /* The one with words says them, and the Ree's name only to a screen reader: a label would have to start with 收藏 / 已收藏 (label-content-name-mismatch). */
    <button type="button" className={className} aria-label={named ? undefined : fill(f.toggle, { name: ree.name })} aria-pressed={selected} aria-busy={pending || undefined} aria-disabled={pending || undefined} title={selected ? f.remove : f.add} onClick={toggle}>
      <Icon name="bookmark" className="" />
      {named && (
        <>
          {selected ? f.saved : f.add}
          <span className="ui-sr">{fill(f.named, { name: ree.name })}</span>
        </>
      )}
    </button>
  );
}
