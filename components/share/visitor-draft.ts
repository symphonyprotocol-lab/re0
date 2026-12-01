import { hasPrivateDraft, keepAskDraft, readAskDraft } from '@/components/ask/drafts';

/*
 * The visitor box's text in this tab (visitor-ask-box.tsx). What it sends is
 * always public, so it uses only public drafts. Everything it keeps goes
 * through here, and each write checks what is kept right before.
 */

/** The text the box starts with. */
export function visitorText(key: string): string {
  const kept = readAskDraft(key, null);
  return kept?.visibility === 'public' ? kept.text : '';
}

/** Keeps what is in the box, or nothing once it is empty (typed away, or sent). */
export function keepVisitorText(key: string, text: string): void {
  if (hasPrivateDraft(key)) return;
  keepAskDraft(key, null, { text, visibility: 'public' });
}
