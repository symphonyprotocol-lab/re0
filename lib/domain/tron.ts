/**
 * TRC20 payout addresses and transaction hashes, checked in full. A Tron
 * address is base58check: 25 bytes, the network byte 0x41, the 20-byte
 * account, then the first four bytes of SHA-256(SHA-256(the first 21)).
 * In base58 that is 34 characters starting with `T`. Server-only (node:crypto);
 * the browser checks only the shape (`TRON_ADDRESS_SHAPE`).
 */
import { createHash } from 'node:crypto';
import { TRON_ADDRESS_SHAPE, TRON_TX_HASH_SHAPE } from '@/lib/constants';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const TRON_PREFIX = 0x41;

function sha256(bytes: Uint8Array): Buffer {
  return createHash('sha256').update(bytes).digest();
}

/** Base58 to bytes, leading `1`s as zero bytes; null on a character outside the alphabet. */
export function base58Decode(text: string): Uint8Array | null {
  let value = 0n;
  for (const char of text) {
    const digit = ALPHABET.indexOf(char);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (value > 0n) {
    bytes.unshift(Number(value % 256n));
    value /= 256n;
  }
  for (const char of text) {
    if (char !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

export function base58Encode(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = value * 256n + BigInt(byte);
  let text = '';
  while (value > 0n) {
    text = ALPHABET[Number(value % 58n)] + text;
    value /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    text = `1${text}`;
  }
  return text;
}

/** The checksummed address of a 20-byte account (tests, and nothing else, make addresses). */
export function tronAddressOf(account: Uint8Array): string {
  if (account.length !== 20) throw new Error('a Tron account is 20 bytes');
  const payload = Uint8Array.from([TRON_PREFIX, ...account]);
  const check = sha256(sha256(payload)).subarray(0, 4);
  return base58Encode(Uint8Array.from([...payload, ...check]));
}

/** A TRC20 address as stored (trimmed, case kept: base58 is case-sensitive), or null unless its shape and checksum are right. */
export function normalizeTronAddress(raw: unknown): string | null {
  const address = typeof raw === 'string' ? raw.trim() : '';
  if (!TRON_ADDRESS_SHAPE.test(address)) return null;
  const bytes = base58Decode(address);
  if (!bytes || bytes.length !== 25 || bytes[0] !== TRON_PREFIX) return null;
  const check = sha256(sha256(bytes.subarray(0, 21))).subarray(0, 4);
  return check.every((byte, index) => byte === bytes[21 + index]) ? address : null;
}

/** A Tron transaction hash as an administrator pasted it: 64 hex digits, stored in lower case; null otherwise. */
export function parseTronTxHash(raw: unknown): string | null {
  const hash = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return TRON_TX_HASH_SHAPE.test(hash) ? hash : null;
}
