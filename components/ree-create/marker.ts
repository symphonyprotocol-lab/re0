import { onSignOut } from '@/lib/client/sign-out';

/*
 * A note, in this tab only, that a request to make a Ree went out and its
 * result is not known. It outlives a reload. It holds the account and the
 * attempt, and nothing that was typed.
 */
const KEY = 're0:create-ree';

type Marker = { owner: string; attempt: string };

/** The tab's storage; null where the browser refuses it. */
function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function stored(): Marker | 'unreadable' | null {
  let text: string | null | undefined;
  try {
    text = storage()?.getItem(KEY);
  } catch {
    return 'unreadable';
  }
  if (!text) return null;
  try {
    const value = JSON.parse(text) as Partial<Marker> | null;
    return typeof value?.owner === 'string' && typeof value.attempt === 'string' ? (value as Marker) : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

export function forgetMarker(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    /* Nothing can be kept there either. */
  }
}

/** Writes the note and reads it back. False: it is not there, so nothing may be sent. */
export function writeMarker(owner: string, attempt: string): boolean {
  onSignOut(forgetMarker);
  try {
    storage()?.setItem(KEY, JSON.stringify({ owner, attempt }));
    const now = stored();
    return now !== null && now !== 'unreadable' && now.owner === owner && now.attempt === attempt;
  } catch {
    return false;
  }
}

/** This attempt has a result. Another attempt's note stays. */
export function clearMarker(owner: string, attempt: string): void {
  const now = stored();
  if (now && now !== 'unreadable' && now.owner === owner && now.attempt === attempt) forgetMarker();
}

/**
 * Whether this account has an attempt here with no known result. Another
 * account's note goes. One that cannot be read counts: it may be this
 * account's, and to say nothing could make a second Ree.
 */
export function hasMarker(owner: string): boolean {
  onSignOut(forgetMarker);
  const now = stored();
  if (now === 'unreadable') return true;
  if (now && now.owner !== owner) {
    forgetMarker();
    return false;
  }
  return now !== null;
}
