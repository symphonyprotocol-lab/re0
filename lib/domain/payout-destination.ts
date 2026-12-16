/**
 * The payout destination change notice: what a user is told each time their
 * PayPal payout email or USDT (TRC20) payout address is set or changed.
 *
 * The params below are the whole message, apart from any one channel: the
 * method, the new destination already masked, when it changed and, while a
 * hold applies, from when it can be used. The in-app notice words them with
 * `destinationChangeLines`; another channel (an email, say) can word the same
 * params with the same function, so adding one needs no change here.
 */
import { fill } from '@/i18n/format';
import { maskWalletAddress, type PayoutMethod } from '@/lib/domain/payouts';

export interface DestinationChange {
  method: PayoutMethod;
  /** Masked: never the whole address. */
  destination: string;
  /** No destination for this method before. */
  first: boolean;
  changedAt: Date;
  /** The end of the seven-day hold, or null when none applies (a first PayPal email). */
  usableFrom: Date | null;
}

/**
 * `lin.wei@example.com` → `lin•••i@example.com`, `lin.x@…` → `l•••x@…`,
 * `ab@…` → `a•@…`, `a@…` → `•@…`: the first and last characters of the
 * name, fewer the shorter it is, so that two addresses with the same start
 * read differently and a short name is never shown whole.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '•••';
  const name = email.slice(0, at);
  const domain = email.slice(at);
  if (name.length === 1) return `•${domain}`;
  if (name.length === 2) return `${name[0]}•${domain}`;
  const head = name.length >= 6 ? 3 : 1;
  return `${name.slice(0, head)}•••${name.slice(-1)}${domain}`;
}

/** A destination as the notice shows it: the email or the TRC20 address, masked. */
export function maskDestination(method: PayoutMethod, destination: string): string {
  return method === 'usdt' ? `TRC20 · ${maskWalletAddress(destination)}` : maskEmail(destination);
}

/** The notice's stored params. */
export function destinationChangeParams(change: DestinationChange): Record<string, string | number | null> {
  return {
    method: change.method,
    destination: change.destination,
    first: change.first ? 1 : 0,
    changedAt: change.changedAt.toISOString(),
    usableFrom: change.usableFrom ? change.usableFrom.toISOString() : null,
  };
}

const validDate = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Stored params back as a change; null for params this version cannot read. */
export function readDestinationChange(params: Record<string, unknown>, createdAt: Date | string): DestinationChange | null {
  if (params.method !== 'paypal' && params.method !== 'usdt') return null;
  if (typeof params.destination !== 'string' || !params.destination) return null;
  return {
    method: params.method,
    destination: params.destination,
    first: Number(params.first) === 1,
    changedAt: validDate(params.changedAt) ?? new Date(createdAt),
    usableFrom: validDate(params.usableFrom),
  };
}

export interface DestinationWords {
  paypalSet: string;
  paypalChanged: string;
  usdtSet: string;
  usdtChanged: string;
  usableFrom: string;
  notYou: string;
  /** After each time: the zone it is in. */
  zone: string;
}

/**
 * The message in the reader's words, a sentence each: what changed and to
 * what (a change says it is a new address, not the one before), when, with
 * its zone; from when it can be used, while a hold applies; and what to do
 * if the reader did not make the change.
 */
export function destinationChangeLines(
  words: DestinationWords,
  change: DestinationChange,
  dateTime: (value: Date) => string,
): string[] {
  const time = (value: Date) => `${dateTime(value)}${words.zone}`;
  const what = change.method === 'usdt' ? (change.first ? words.usdtSet : words.usdtChanged) : change.first ? words.paypalSet : words.paypalChanged;
  return [
    fill(what, { destination: change.destination, at: time(change.changedAt) }),
    change.usableFrom ? fill(words.usableFrom, { date: time(change.usableFrom) }) : '',
    words.notYou,
  ].filter(Boolean);
}
