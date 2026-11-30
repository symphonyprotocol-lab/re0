/**
 * Whether a key press belongs to an input method (Chinese, Japanese,
 * Korean) and not to the form: while a word is being composed, and the
 * press that ends it. Some browsers send that last Enter after
 * `compositionend`, when `isComposing` is already false; its `keyCode` is
 * still 229, the code for a key the input method took. Ask this before
 * Enter, or Cmd/Ctrl+Enter, sends anything.
 */
export function isImeKey(event: { keyCode: number; nativeEvent: { isComposing?: boolean } }): boolean {
  return event.nativeEvent.isComposing === true || event.keyCode === 229;
}

type Press = { key: string; keyCode: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; nativeEvent: { isComposing?: boolean } };

/** Cmd or Ctrl+Enter: sends from a box where Enter is a new line. */
export function isSendKey(event: Press): boolean {
  return event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !isImeKey(event);
}

/** Enter alone: sends from a box where Shift+Enter is a new line. */
export function isEnterKey(event: Press): boolean {
  return event.key === 'Enter' && !event.shiftKey && !isImeKey(event);
}
