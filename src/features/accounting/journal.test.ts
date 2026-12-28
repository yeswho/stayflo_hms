import type { AccountMap, JournalLineDraft, JournalPosting } from './journal';
import { describe, expect, it } from 'vitest';
import { buildJournal, JournalMappingError } from './journal';

// The posting → journal mapping (Unit 4.7): every kind of posting, reversals, transfers, and balance.

const map: AccountMap = {
  guestLedger: 'GL',
  methods: { cash: 'CASH', card_terminal: 'CARD', bank: 'BANK', khalti: 'WALLET', fonepay: 'WALLET', other: 'BANK' },
  revenue: new Map([['room', 'REV_ROOM'], ['food', 'REV_FOOD']]),
  taxes: new Map([['sc', 'SC_PAY'], ['vat', 'VAT_PAY'], ['vat_old', 'VAT_PAY']]),
  rounding: 'ROUND',
};
let n = 0;
const p = (kind: JournalPosting['kind'], amount: bigint, extra: Partial<JournalPosting> = {}): JournalPosting =>
  ({ id: `p${++n}`, kind, amountMinor: amount, chargeCodeId: null, taxCodeId: null, method: null, ...extra });
const charge = (amount: bigint, code = 'room') => p('charge', amount, { chargeCodeId: code });
const tax = (amount: bigint, code: string) => p('tax', amount, { chargeCodeId: 'room', taxCodeId: code });
/** Lines as { account: signed } (+ debit, − credit) for compact expectations. */
const net = (lines: JournalLineDraft[]) => {
  const out: Record<string, bigint> = {};
  for (const line of lines) {
    out[line.accountId] = (out[line.accountId] ?? 0n) + line.debitMinor - line.creditMinor;
  }
  return out;
};
const balanced = (lines: JournalLineDraft[]) => {
  const debit = lines.reduce((sum, l) => sum + l.debitMinor, 0n);
  const credit = lines.reduce((sum, l) => sum + l.creditMinor, 0n);

  expect(debit).toBe(credit);

  for (const line of lines) {
    expect((line.debitMinor === 0n) !== (line.creditMinor === 0n)).toBe(true);
  }
};

describe('buildJournal', () => {
  it('charges a room night with service charge and VAT to the guest ledger (FR-12.3 example)', () => {
    const lines = buildJournal([charge(10_000_00n), tax(1_000_00n, 'sc'), tax(1_430_00n, 'vat')], map);

    balanced(lines);

    expect(lines).toEqual([
      { accountId: 'GL', debitMinor: 12_430_00n, creditMinor: 0n },
      { accountId: 'REV_ROOM', debitMinor: 0n, creditMinor: 10_000_00n },
      { accountId: 'SC_PAY', debitMinor: 0n, creditMinor: 1_000_00n },
      { accountId: 'VAT_PAY', debitMinor: 0n, creditMinor: 1_430_00n },
    ]);
  });

  it('debits where payments land and credits where refunds leave from', () => {
    const lines = buildJournal([
      p('payment', -5_000_00n, { method: 'cash' }),
      p('payment', -2_000_00n, { method: 'card_terminal' }),
      p('payment', -1_000_00n, { method: 'khalti' }),
      p('payment', -500_00n, { method: 'fonepay' }),
      p('payment', -300_00n, { method: 'bank' }),
      p('refund', 400_00n, { method: 'khalti' }),
    ], map);

    balanced(lines);

    expect(net(lines)).toEqual({ GL: -8_400_00n, CASH: 5_000_00n, CARD: 2_000_00n, WALLET: 1_100_00n, BANK: 300_00n });
    // Gross, not netted: the wallet shows the money in and the refund out
    expect(lines.filter(l => l.accountId === 'WALLET')).toEqual([
      { accountId: 'WALLET', debitMinor: 1_500_00n, creditMinor: 0n },
      { accountId: 'WALLET', debitMinor: 0n, creditMinor: 400_00n },
    ]);
  });

  it('swaps the sides of a reversal, so a charge and its reversal cancel out per account', () => {
    const lines = buildJournal([charge(500_00n, 'food'), tax(65_00n, 'vat'), charge(-500_00n, 'food'), tax(-65_00n, 'vat')], map);

    balanced(lines);

    expect(net(lines)).toEqual({ GL: 0n, REV_FOOD: 0n, VAT_PAY: 0n });
    expect(lines).toContainEqual({ accountId: 'REV_FOOD', debitMinor: 500_00n, creditMinor: 0n });
  });

  it('nets a transfer between windows to nothing on revenue and tax (out-line −, in-line +)', () => {
    const lines = buildJournal([charge(-1_000_00n), tax(-130_00n, 'vat'), charge(1_000_00n), tax(130_00n, 'vat')], map);

    expect(net(lines)).toEqual({ GL: 0n, REV_ROOM: 0n, VAT_PAY: 0n });
  });

  it('takes an adjustment to its charge code\'s revenue, or to rounding without one; any tax version maps', () => {
    const lines = buildJournal([p('adjustment', -1n), p('adjustment', 200n, { chargeCodeId: 'food' }), tax(26n, 'vat_old')], map);

    balanced(lines);

    expect(net(lines)).toEqual({ GL: 225n, ROUND: 1n, REV_FOOD: -200n, VAT_PAY: -26n });
  });

  it('gives nothing for nothing, and names a posting it can\'t place', () => {
    expect(buildJournal([], map)).toEqual([]);
    expect(buildJournal([charge(0n)], map)).toEqual([]);
    expect(() => buildJournal([charge(100n, 'spa')], map)).toThrow(JournalMappingError);
    expect(() => buildJournal([p('payment', -100n)], map)).toThrow(/payment method/);
    expect(() => buildJournal([p('transfer', -100n)], map)).toThrow(/city ledger/);
  });

  it('bills a window\'s balance to the city ledger: Dr City ledger, Cr Guest ledger (Unit 11.3)', () => {
    const lines = buildJournal([charge(5_000_00n), p('transfer', -5_000_00n)], { ...map, cityLedger: 'CITY' });
    balanced(lines);

    expect(net(lines)).toEqual({ GL: 0n, REV_ROOM: -5_000_00n, CITY: 5_000_00n });
  });

  it('stays balanced over a busy day of random postings', () => {
    const kinds = ['charge', 'tax', 'payment', 'refund', 'adjustment'] as const;
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed;
    };
    const day = Array.from({ length: 500 }, () => {
      const kind = kinds[rand() % kinds.length]!;
      const amount = BigInt(rand() % 2_000_000) * (rand() % 4 === 0 ? -1n : 1n);
      return p(kind, amount, { chargeCodeId: rand() % 2 ? 'room' : 'food', taxCodeId: rand() % 2 ? 'sc' : 'vat', method: (['cash', 'bank', 'khalti'] as const)[rand() % 3]! });
    });

    balanced(buildJournal(day, map));
  });
});
