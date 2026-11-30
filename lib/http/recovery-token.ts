/**
 * How `/admin/recover` takes its token from the address. `TAKE_TOKEN` runs
 * while the page is being parsed, before the router starts and reads the
 * address: it keeps the fragment in memory and takes it off the address, so
 * the token does not get into the router's state, the browser's history or
 * any request's address or headers. The form then takes it, once.
 */
const HOLDER = '__re0Recovery';

export const TAKE_TOKEN = `(function(){var f=location.hash.slice(1);if(!f)return;Object.defineProperty(window,'${HOLDER}',{value:f,configurable:true});history.replaceState(null,'',location.pathname)})()`;

/** The token this page was opened with, once; '' if there is none. */
export function heldToken(): string {
  const held = (window as unknown as Record<string, unknown>)[HOLDER];
  delete (window as unknown as Record<string, unknown>)[HOLDER];
  return typeof held === 'string' ? held : '';
}

/** A link opened over this page changes only the fragment: takes that token and clears the address. */
export function takeFragment(): string {
  const fragment = window.location.hash.slice(1);
  if (fragment) window.history.replaceState(null, '', window.location.pathname);
  return fragment;
}
