/**
 * USDT (TRC20) payouts without the database: the address (base58check,
 * `T`, 34 characters, checksum), the transaction hash (64 hex digits), the
 * method a request names, the tax declaration it carries, the masked
 * address, and where a user stands by each method: USDT needs no identity
 * verification, PayPal still does, and every other gate applies to both.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  maskWalletAddress,
  methodStage,
  parsePayoutMethod,
  parseTaxDeclaration,
  payoutStage,
  STAGE_REFUSALS,
  tronscanTxUrl,
  usdtHoldUntil,
  usdtOnHold,
  type PayoutStageInput,
} from '@/lib/domain/payouts';
import { base58Decode, base58Encode, normalizeTronAddress, parseTronTxHash, tronAddressOf } from '@/lib/domain/tron';
import { summarizeFunding, type FundingPayerRow } from '@/lib/domain/payout-funding';

const DAY = 24 * 60 * 60 * 1000;
/** Tether's own TRC20 contract address: a real, checksummed Tron address. */
const KNOWN = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

describe('TRC20 addresses', () => {
  it('accepts checksummed Tron addresses, trimmed, case kept', () => {
    expect(normalizeTronAddress(KNOWN)).toBe(KNOWN);
    expect(normalizeTronAddress(`  ${KNOWN}\n`)).toBe(KNOWN);
    for (let i = 0; i < 20; i++) {
      const address = tronAddressOf(randomBytes(20));
      expect(address).toMatch(/^T[1-9A-HJ-NP-Za-km-z]{33}$/);
      expect(normalizeTronAddress(address)).toBe(address);
    }
  });

  it('refuses a wrong checksum, shape, length, prefix or type', () => {
    /* One character changed: the shape still fits, the checksum does not. */
    const swapped = KNOWN.slice(0, 10) + (KNOWN[10] === 'a' ? 'b' : 'a') + KNOWN.slice(11);
    expect(swapped).toMatch(/^T[1-9A-HJ-NP-Za-km-z]{33}$/);
    expect(normalizeTronAddress(swapped)).toBeNull();
    expect(normalizeTronAddress(KNOWN.toLowerCase())).toBeNull();
    expect(normalizeTronAddress(KNOWN.slice(0, 33))).toBeNull();
    expect(normalizeTronAddress(`${KNOWN}a`)).toBeNull();
    /* Characters base58 leaves out. */
    expect(normalizeTronAddress(`T0${KNOWN.slice(2)}`)).toBeNull();
    expect(normalizeTronAddress(`Tl${KNOWN.slice(2)}`)).toBeNull();
    /* Another chain's address, an Ethereum one, and not a string at all. */
    expect(normalizeTronAddress('1BoatSLRHtKNngkdXEeobR76b53LETtpyT')).toBeNull();
    expect(normalizeTronAddress('0x' + 'ab'.repeat(20))).toBeNull();
    expect(normalizeTronAddress(null)).toBeNull();
    expect(normalizeTronAddress(12345)).toBeNull();
    expect(normalizeTronAddress('')).toBeNull();
  });

  it('refuses a checksummed payload that is not a Tron account', () => {
    /* A right checksum over a different network byte (0x42): base58check alone is not enough. */
    const account = randomBytes(20);
    const good = base58Decode(tronAddressOf(account))!;
    expect(good[0]).toBe(0x41);
    const other = base58Encode(Uint8Array.from([0x42, ...good.subarray(1)]));
    expect(normalizeTronAddress(other)).toBeNull();
  });

  it('encodes and decodes base58 both ways, leading zero bytes too', () => {
    const bytes = Uint8Array.from([0, 0, 1, 2, 255]);
    expect(base58Decode(base58Encode(bytes))).toEqual(bytes);
    expect(base58Decode('0OIl')).toBeNull();
  });
});

describe('transaction hashes', () => {
  const hash = 'a'.repeat(32) + '0123456789abcdef'.repeat(2);
  it('takes 64 hex digits and stores them in lower case', () => {
    expect(parseTronTxHash(hash)).toBe(hash);
    expect(parseTronTxHash(` ${hash.toUpperCase()} `)).toBe(hash);
  });
  it('refuses anything else', () => {
    expect(parseTronTxHash(hash.slice(1))).toBeNull();
    expect(parseTronTxHash(`${hash}0`)).toBeNull();
    expect(parseTronTxHash(`0x${hash.slice(2)}`)).toBeNull();
    expect(parseTronTxHash('g'.repeat(64))).toBeNull();
    expect(parseTronTxHash('')).toBeNull();
    expect(parseTronTxHash(undefined)).toBeNull();
  });
  it('links to Tronscan', () => {
    expect(tronscanTxUrl(hash)).toBe(`https://tronscan.org/#/transaction/${hash}`);
  });
});

describe('the request', () => {
  it('names PayPal by default and refuses an unknown method', () => {
    expect(parsePayoutMethod(undefined)).toBe('paypal');
    expect(parsePayoutMethod('paypal')).toBe('paypal');
    expect(parsePayoutMethod('usdt')).toBe('usdt');
    expect(parsePayoutMethod('btc')).toBeNull();
    expect(parsePayoutMethod('USDT')).toBeNull();
  });
  it('a USDT request carries a tax form and the declaration', () => {
    expect(parseTaxDeclaration({ taxForm: 'W-8BEN', declared: true })).toEqual({ taxForm: 'W-8BEN' });
    expect(parseTaxDeclaration({ taxForm: 'W-9', declared: true })).toEqual({ taxForm: 'W-9' });
    expect(parseTaxDeclaration({ taxForm: 'W-8', declared: true })).toEqual({ error: 'tax_form' });
    expect(parseTaxDeclaration({ declared: true })).toEqual({ error: 'tax_form' });
    expect(parseTaxDeclaration({ taxForm: 'W-9', declared: 'yes' })).toEqual({ error: 'declared' });
    expect(parseTaxDeclaration({ taxForm: 'W-9' })).toEqual({ error: 'declared' });
  });
  it('masks the address', () => {
    expect(maskWalletAddress(KNOWN)).toBe('TR7NHq•••gjLj6t');
    expect(maskWalletAddress('short')).toBe('•••');
  });
});

describe('where a user stands by each method', () => {
  const now = new Date('2026-12-16T00:00:00Z');
  const base: PayoutStageInput = {
    official: false,
    kyc: 'none',
    open: null,
    bountyBanned: false,
    paypalEmail: null,
    paypalChangedAt: null,
    usdtAddress: KNOWN,
    usdtChangedAt: new Date(now.getTime() - 8 * DAY),
    withdrawable: 500_000,
    minimum: 500_000,
    now,
  };

  it('USDT needs no identity verification; PayPal still does', () => {
    for (const kyc of ['none', 'pending', 'rejected', 'reset', 'verified'] as const) expect(methodStage({ ...base, kyc }, 'usdt')).toBe('eligible');
    expect(methodStage(base, 'paypal')).toBe('identity_required');
    expect(methodStage({ ...base, kyc: 'pending' }, 'paypal')).toBe('identity_pending');
    expect(methodStage({ ...base, paypalEmail: 'a@b.co', kyc: 'rejected' }, 'paypal')).toBe('identity_required');
    expect(STAGE_REFUSALS.identity_required).toBe('kyc_required');
    /* The better of the two decides the overall stage. */
    expect(payoutStage(base)).toBe('eligible');
  });

  it('a USDT address waits seven days after it is set, the first one too', () => {
    const setAt = new Date(now.getTime() - 3 * DAY);
    expect(usdtHoldUntil(setAt)).toEqual(new Date(setAt.getTime() + 7 * DAY));
    expect(usdtOnHold(setAt, now)).toBe(true);
    expect(usdtOnHold(setAt, new Date(setAt.getTime() + 7 * DAY))).toBe(false);
    expect(usdtOnHold(null, now)).toBe(false);
    expect(methodStage({ ...base, usdtChangedAt: setAt }, 'usdt')).toBe('wallet_hold');
    expect(methodStage({ ...base, usdtAddress: null, usdtChangedAt: null }, 'usdt')).toBe('wallet');
    expect(STAGE_REFUSALS.wallet).toBe('wallet_required');
    expect(STAGE_REFUSALS.wallet_hold).toBe('wallet_hold');
  });

  it('every other gate applies to USDT as it does to PayPal', () => {
    const verified = { ...base, kyc: 'verified' as const, paypalEmail: 'a@b.co' };
    for (const method of ['paypal', 'usdt'] as const) {
      expect(methodStage({ ...verified, official: true }, method)).toBe('official');
      expect(methodStage({ ...verified, open: 'pending' }, method)).toBe('review');
      expect(methodStage({ ...verified, open: 'approved' }, method)).toBe('payment');
      expect(methodStage({ ...verified, bountyBanned: true }, method)).toBe('bounty_banned');
      expect(methodStage({ ...verified, withdrawable: 499_999 }, method)).toBe('threshold');
      expect(methodStage({ ...verified, withdrawable: 100_000, minimum: 100_000 }, method)).toBe('eligible');
      expect(methodStage(verified, method)).toBe('eligible');
    }
  });

  it('with neither method ready, the overall stage asks for a payout method', () => {
    expect(payoutStage({ ...base, usdtAddress: null, usdtChangedAt: null })).toBe('wallet');
    expect(payoutStage({ ...base, usdtAddress: null, usdtChangedAt: null, kyc: 'verified' })).toBe('paypal');
    expect(payoutStage({ ...base, usdtAddress: null, usdtChangedAt: null, kyc: 'pending' })).toBe('identity_pending');
    /* PayPal on hold but USDT ready: ready wins. */
    expect(payoutStage({ ...base, kyc: 'verified', paypalEmail: 'a@b.co', paypalChangedAt: now })).toBe('eligible');
    expect(payoutStage({ ...base, usdtChangedAt: now })).toBe('wallet_hold');
  });

  it('ranks mixed stages: the nearer hold, a pending check over a missing address', () => {
    const verified = { ...base, kyc: 'verified' as const, paypalEmail: 'a@b.co' };
    const early = new Date(now.getTime() - 5 * DAY);
    const late = new Date(now.getTime() - 1 * DAY);
    /* Both on hold: whichever ends first, so the card shows the nearer date. */
    expect(payoutStage({ ...verified, paypalChangedAt: early, usdtChangedAt: late })).toBe('hold');
    expect(payoutStage({ ...verified, paypalChangedAt: late, usdtChangedAt: early })).toBe('wallet_hold');
    expect(payoutStage({ ...base, kyc: 'pending', usdtAddress: null, usdtChangedAt: null })).toBe('identity_pending');
    expect(payoutStage({ ...base, kyc: 'pending', usdtChangedAt: late })).toBe('wallet_hold');
    expect(payoutStage({ ...verified, paypalChangedAt: late, withdrawable: 1 })).toBe('threshold');
  });
});

describe('funding review', () => {
  const payer = (usdtAddress: string | null): FundingPayerRow => ({
    userId: 'u1',
    name: 'Asker',
    email: 'asker@example.com',
    paypalEmail: null,
    usdtAddress,
    createdAt: new Date('2026-01-01'),
    disabled: false,
    credits: 500_000,
    questions: 10,
    maxFeeQuestions: 0,
    firstAskedAt: new Date('2026-06-01'),
    activeElsewhere: true,
  });
  const sources = { paid: 500_000, invite: 0, bounty: 0, welcome: 0, redeemed: 0, console: 0, earnedFree: 0, refunded: 0 };
  it('an asker sharing the payout’s USDT address shares the identity', () => {
    const shared = summarizeFunding({ drawn: 500_000, payers: [payer(KNOWN)], sources, drawnRefunded: 0, ownerEmails: ['owner@example.com'], ownerWallets: [null, KNOWN] });
    expect(shared.sharedIdentity).toBe(1);
    expect(shared.flags).toContain('shared_identity');
    const apart = summarizeFunding({ drawn: 500_000, payers: [payer(tronAddressOf(randomBytes(20)))], sources, drawnRefunded: 0, ownerEmails: ['owner@example.com'], ownerWallets: [KNOWN, null] });
    expect(apart.sharedIdentity).toBe(0);
  });

  it('flags a USDT address that other accounts hold or were paid to', () => {
    const clear = summarizeFunding({ drawn: 500_000, payers: [], sources, drawnRefunded: 0, ownerEmails: [], walletShared: 0 });
    expect(clear.flags).not.toContain('shared_wallet');
    const shared = summarizeFunding({ drawn: 500_000, payers: [], sources, drawnRefunded: 0, ownerEmails: [], walletShared: 2 });
    expect(shared).toMatchObject({ walletShared: 2 });
    expect(shared.flags).toContain('shared_wallet');
  });
});
