/** The payout destination change notice: its params hold the destination masked, and read back into the same words in either language. */
import { describe, expect, it } from 'vitest';
import { messages } from '@/i18n';
import { formatDateTime } from '@/i18n/format';
import { describeNotice, type NoticeItem } from '@/components/settings/notice-lines';
import { groupOf } from '@/lib/domain/notice-groups';
import { destinationChangeLines, destinationChangeParams, maskDestination, maskEmail, readDestinationChange } from '@/lib/domain/payout-destination';

const AT = new Date('2026-12-16T02:00:00.000Z');
const HOLD = new Date('2026-12-23T02:00:00.000Z');
const WALLET = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const notice = (params: Record<string, string | number | null>): NoticeItem => ({ id: 'n1', kind: 'payout_destination', text: '', params, refId: null, readAt: null, createdAt: AT.toISOString() });

describe('a payout destination change', () => {
  it('is stored masked, never the whole address', () => {
    expect(maskDestination('usdt', WALLET)).toBe('TRC20 · TR7NHq•••gjLj6t');
    expect(maskDestination('paypal', 'lin.wei@example.com')).toBe('lin•••i@example.com');
    expect(maskEmail('nobody')).toBe('•••');
    /* Two names with the same start read differently, and a short name is never shown whole. */
    expect(maskEmail('lin.x@example.com')).toBe('l•••x@example.com');
    expect(maskEmail('lin.wix@example.com')).toBe('lin•••x@example.com');
    expect(maskEmail('abc@example.com')).toBe('a•••c@example.com');
    expect(maskEmail('ab@example.com')).toBe('a•@example.com');
    expect(maskEmail('a@example.com')).toBe('•@example.com');
    const params = destinationChangeParams({ method: 'usdt', destination: maskDestination('usdt', WALLET), first: true, changedAt: AT, usableFrom: HOLD });
    expect(JSON.stringify(params)).not.toContain(WALLET);
    expect(params).toEqual({ method: 'usdt', destination: 'TRC20 · TR7NHq•••gjLj6t', first: 1, changedAt: AT.toISOString(), usableFrom: HOLD.toISOString() });
    expect(readDestinationChange(params, AT)).toEqual({ method: 'usdt', destination: 'TRC20 · TR7NHq•••gjLj6t', first: true, changedAt: AT, usableFrom: HOLD });
  });

  it('reads nothing from params it does not know', () => {
    expect(readDestinationChange({ method: 'bank', destination: 'x' }, AT)).toBeNull();
    expect(readDestinationChange({ method: 'paypal' }, AT)).toBeNull();
  });

  it('is a money notice', () => {
    expect(groupOf('payout_destination')).toBe('money');
  });

  it('says what changed, when, from when it can be used, and what to do if it was not the reader', () => {
    for (const locale of ['zh', 'en'] as const) {
      const t = messages(locale);
      const w = t.payouts.notices.destination;
      const usdt = describeNotice(t, locale, notice({ method: 'usdt', destination: 'TRC20 · TR7NHq•••gjLj6t', first: 0, changedAt: AT.toISOString(), usableFrom: HOLD.toISOString() }), false, AT.getTime());
      expect(usdt.line).toContain('TRC20 · TR7NHq•••gjLj6t');
      expect(usdt.line).toContain(`${formatDateTime(AT, locale)}${w.zone}`);
      expect(usdt.line).toContain(`${formatDateTime(HOLD, locale)}${w.zone}`);
      expect(w.zone).toContain('UTC+8');
      /* A change says plainly that the destination is a new one. */
      expect(usdt.line).toContain(locale === 'zh' ? '与之前的地址不同' : 'different from the previous one');
      expect(usdt.line).toContain(w.notYou);
      expect(usdt).toMatchObject({ icon: 'wallet', href: '/settings?tab=payouts', reason: null });
      /* A first PayPal email starts no hold: no date to wait for. */
      const lines = destinationChangeLines(w, { method: 'paypal', destination: 'lin•••i@example.com', first: true, changedAt: AT, usableFrom: null }, (value) => formatDateTime(value, locale));
      expect(lines).toHaveLength(2);
      expect(lines[0]).toBe(w.paypalSet.replace('{destination}', 'lin•••i@example.com').replace('{at}', `${formatDateTime(AT, locale)}${w.zone}`));
      expect(lines[1]).toBe(w.notYou);
    }
  });

  it('falls back to the plain account notice line for params it cannot read', () => {
    const t = messages('en');
    expect(describeNotice(t, 'en', notice({}), false, AT.getTime()).line).toBe(t.notices.lines.other);
  });
});
