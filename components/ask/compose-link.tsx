'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, type MouseEvent, type ReactNode } from 'react';
import { composeHref } from '@/components/ask/rules';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';

/**
 * The ask box's code, loaded when it is first wanted: the post window is on
 * every page, and few visits open it. Whatever can open it calls this
 * first -- on hover, focus or the first touch -- so it is ready by the
 * click. (ask-dialog.tsx renders it.)
 */
export const loadAskBox = () => import('@/components/ask/ask-box');
const preload = () => void loadAskBox().catch(() => undefined);
export const preloadsAskBox = { onPointerEnter: preload, onFocus: preload, onTouchStart: preload };

/** What last opened the post window: where focus goes back when it closes. */
let opener: HTMLElement | null = null;

/** The opener, once: the window asks for it as it closes. */
export function takeAskOpener(): HTMLElement | null {
  const last = opener;
  opener = null;
  return last;
}

/**
 * A tap or click that opens the post window. iOS raises the keyboard only
 * for a focus() made inside the tap itself, and the window opens a render
 * later (the address changes first). So on a touch screen the tap focuses a
 * hidden text field at once; the window's question box takes the focus, and
 * the keyboard, from it as it opens. A field still holding the focus after a
 * while (the window never opened) lets it go.
 */
export function openingAsk(event: MouseEvent<HTMLElement>): void {
  openingAskFrom(event.currentTarget);
}

/** The same, for a press on something else: focus goes back to `element` when the window closes. */
export function openingAskFrom(element: HTMLElement): void {
  opener = element;
  if (!window.matchMedia('(pointer: coarse)').matches) return;
  const field = document.createElement('input');
  field.className = 'ask-keyboard';
  field.tabIndex = -1;
  field.setAttribute('aria-hidden', 'true');
  document.body.append(field);
  field.addEventListener('blur', () => field.remove(), { once: true });
  field.focus({ preventScroll: true });
  setTimeout(() => field.blur(), 2500);
}

type ComposeLinkProps = { className: string; label: string; children: ReactNode };

function ComposeLinkInner({ className, label, children }: ComposeLinkProps) {
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <Link href={composeHref(pathname, params)} className={className} aria-label={label} title={label} scroll={false} onClick={openingAsk} {...preloadsAskBox}>
      {children}
    </Link>
  );
}

/**
 * The frame's 发帖 link, with the page's parameters kept (S7). Reading them
 * suspends where the address is not known yet (a static render), so the
 * boundary shows the same link opening the window on the bare page.
 */
export function ComposeLink(props: ComposeLinkProps) {
  return (
    <Suspense
      fallback={
        <Link href="?compose=public" className={props.className} aria-label={props.label} title={props.label} scroll={false} onClick={openingAsk}>
          {props.children}
        </Link>
      }
    >
      <ComposeLinkInner {...props} />
    </Suspense>
  );
}
