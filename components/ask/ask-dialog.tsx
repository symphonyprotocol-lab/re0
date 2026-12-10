'use client';

import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { PRIVATE_POST_MAX_REES } from '@/lib/domain/post';
import { loadAskBox, takeAskOpener } from '@/components/ask/compose-link';
import { handoffLost, windowDraft, type AskOwner } from '@/components/ask/drafts';
import { composerExit } from '@/components/ask/rules';
import { useI18n } from '@/i18n/client';
import { Icon } from '@/components/ui/icons';
import { IconButton, Note, SkeletonCard } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';

/* Usually ready by the time the window opens (`preloadsAskBox`); otherwise its shape until it is, when it takes the focus (`autoFocus`). */
const AskBox = dynamic(() => loadAskBox().then((module) => module.AskBox), { ssr: false, loading: () => <SkeletonCard /> });

/** Everything the window reads from the address; closing it drops them all. */
const PARAMS = ['compose', 'ree', 'name', 'quote', 'qa', 'rees', 'ask', 'draft'] as const;

/**
 * The post window: `?compose=public` or `private` on any page opens it for
 * a signed-in user; closing it drops its parameters and leaves the page as
 * it was. `&ree=<id>&name=` names a Ree (发帖问它), `&quote=<post>&qa=`
 * quotes a post or an answer, `&rees=<id>,<id>` chooses a private question's
 * Rees. With none of them it is the same question as 首页's box: what was
 * typed there is here, and stays for next time. A draft saved as private
 * opens as private even with `compose=public` (`windowVisibility`).
 *
 * `&draft=handoff` opens on the question another page passed on (一起问,
 * 换个说法再问), kept in this tab (`handOffAsk`). When that could not be
 * kept, the window opens without it and says so. `&ask=<text>` fills in the
 * question for links made before that; a handoff goes before it.
 */
function AskDialogInner({ owner }: { owner: AskOwner }) {
  const { t } = useI18n();
  const c = t.posts.composer;
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const exit = useRef(composerExit()).current;

  const compose = params.get('compose');
  const open = compose === 'public' || compose === 'private';
  const mentionId = params.get('ree');
  const mention = mentionId ? { id: mentionId, name: params.get('name') ?? '' } : null;
  const quotePostId = params.get('quote');
  const quoteAnswerId = params.get('qa');
  const quote = useMemo(() => (quotePostId ? { postId: quotePostId, answerId: quoteAnswerId } : null), [quotePostId, quoteAnswerId]);
  const rees = params.get('rees') ?? '';
  const reeIds = useMemo(() => (rees ? rees.split(',').filter(Boolean).slice(0, PRIVATE_POST_MAX_REES) : null), [rees]);
  const { key: draftKey, ask, handoff } = windowDraft(params, Boolean(mention || quote || reeIds));
  /* Known only in the browser, once the window opens. */
  const [lost, setLost] = useState(false);
  useEffect(() => setLost(open && handoff && handoffLost()), [open, handoff]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      /*
       * The question takes the first focus, not the close button: the box
       * mounted (and React's autoFocus ran) while the window was still
       * closed, so it is marked for showModal's own focusing steps. Going
       * straight there keeps the keyboard a tap raised (`openingAsk`).
       */
      element.querySelector('textarea')?.setAttribute('autofocus', '');
      exit.opened();
      element.showModal();
    }
    if (!open && element.open) element.close();
  }, [open, exit]);

  function close() {
    const next = new URLSearchParams(params.toString());
    for (const key of PARAMS) next.delete(key);
    const query = next.toString();
    router.replace(`${pathname}${query ? `?${query}` : ''}`, { scroll: false });
  }

  /**
   * Closed in place: focus goes back to what opened it when the browser did
   * not put it there -- the tap focused the keyboard field, or a click left
   * no focus at all -- and it is still on the closed window.
   */
  function closed() {
    exit.closed(() => {
      if (open) close();
      const opener = takeAskOpener();
      const active = document.activeElement;
      if ((!active || active === document.body || dialog.current?.contains(active)) && opener?.isConnected) opener.focus({ preventScroll: true });
    });
  }

  return (
    <dialog ref={dialog} className={`${UI_ROOT} ui-dialog`} aria-label={c.label} onClose={closed} onClick={(event) => event.target === dialog.current && close()}>
      {open && (
        <>
          <header className="ui-dialog-head">
            <span className="ui-dialog-icon">
              <Icon name="chat" className="" />
            </span>
            <div>
              <h2>{c.label}</h2>
            </div>
            <IconButton icon="close" flat label={c.close} onClick={close} />
          </header>
          <div className="ui-dialog-body">
            {lost && (
              <Note tone="warn" role="status">
                {t.ui.handoffLost}
              </Note>
            )}
            <AskBox
              key={[compose, mentionId, quotePostId, quoteAnswerId, rees, ask, handoff].join(':')}
              owner={owner}
              visibility={compose}
              mention={mention}
              quote={quote}
              reeIds={reeIds}
              question={ask}
              draftKey={draftKey}
              autoFocus
              leave={exit.leave}
            />
          </div>
        </>
      )}
    </dialog>
  );
}

/** `owner`: the signed-in account, whose drafts these are. */
export function AskDialog({ owner }: { owner: AskOwner }) {
  return (
    <Suspense fallback={null}>
      <AskDialogInner owner={owner} />
    </Suspense>
  );
}
