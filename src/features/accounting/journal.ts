// The double-entry mapping (FR-12.3, ADR-008, Unit 4.7): folio postings in, balanced journal lines out.
// Pure, so every case is a unit test. Each posting is two equal sides: the guest ledger moves by the
// posting's signed amount (+ owed is a debit), and its counter account by the opposite:
//   charge / adjustment  Dr Guest ledger   Cr the charge code's revenue account
//   tax                  Dr Guest ledger   Cr the tax code's liability (VAT, service charge payable)
//   payment (−)          Dr cash / bank / card or wallet clearing   Cr Guest ledger
//   refund (+)           Dr Guest ledger   Cr the account the money left from
//   transfer (−)         Dr City ledger    Cr Guest ledger (a window's balance billed to a company, Unit 11.3)
// A reversal or a line moved out is negative, so its sides swap. Lines are then summed per account and
// side, so an entry shows a day's gross debits and credits on each account.

export type PaymentMethod = 'cash' | 'card_terminal' | 'bank' | 'khalti' | 'fonepay' | 'other' | 'stripe' | 'razorpay';

export type JournalPosting = {
  id: string;
  kind: 'charge' | 'tax' | 'payment' | 'refund' | 'adjustment' | 'transfer';
  amountMinor: bigint;
  chargeCodeId: string | null;
  taxCodeId: string | null;
  /** For payment and refund postings: how the money moved. */
  method: PaymentMethod | null;
};

export type AccountMap = {
  guestLedger: string;
  /** The account each payment method's money sits in. */
  methods: Readonly<Partial<Record<PaymentMethod, string>>>;
  /** Revenue account by charge code id. */
  revenue: ReadonlyMap<string, string>;
  /** Liability account by tax code id (each version of a code). */
  taxes: ReadonlyMap<string, string>;
  /** Where an adjustment without a charge code goes. */
  rounding: string;
  /** Where a `transfer` posting's balance goes: what companies owe (Unit 11.3). */
  cityLedger?: string;
};

export type JournalLineDraft = { accountId: string; debitMinor: bigint; creditMinor: bigint };

/** A posting the map can't place: its charge code, tax code or method has no account. */
export class JournalMappingError extends Error {
  constructor(readonly postingId: string, readonly missing: string) {
    super(`Posting ${postingId} has no account for ${missing}`);
    this.name = 'JournalMappingError';
  }
}

/** Which account takes the other side of a posting. */
function counterAccount(posting: JournalPosting, map: AccountMap): string {
  const need = (account: string | undefined, missing: string) => {
    if (!account) {
      throw new JournalMappingError(posting.id, missing);
    }
    return account;
  };
  switch (posting.kind) {
    case 'charge':
      return need(posting.chargeCodeId ? map.revenue.get(posting.chargeCodeId) : undefined, `charge code ${posting.chargeCodeId}`);
    case 'adjustment':
      return posting.chargeCodeId ? need(map.revenue.get(posting.chargeCodeId), `charge code ${posting.chargeCodeId}`) : map.rounding;
    case 'tax':
      return need(posting.taxCodeId ? map.taxes.get(posting.taxCodeId) : undefined, `tax code ${posting.taxCodeId}`);
    case 'payment':
    case 'refund':
      return need(posting.method ? map.methods[posting.method] : undefined, `payment method ${posting.method}`);
    case 'transfer':
      // A window's balance moved to the city ledger (Unit 11.3); Unit 4.3's moves post charge and tax lines
      return need(map.cityLedger, 'the city ledger account');
    default:
      return posting.kind satisfies never;
  }
}

/**
 * The balanced lines for a set of postings: per account, one debit line and/or one credit line (gross,
 * not netted). Zero-amount postings add nothing. Σ debits = Σ credits always.
 */
export function buildJournal(postings: readonly JournalPosting[], map: AccountMap): JournalLineDraft[] {
  const sides = new Map<string, { debit: bigint; credit: bigint }>();
  const add = (accountId: string, signed: bigint) => {
    const side = sides.get(accountId) ?? { debit: 0n, credit: 0n };
    if (signed > 0n) {
      side.debit += signed;
    } else {
      side.credit -= signed;
    }
    sides.set(accountId, side);
  };
  for (const posting of postings) {
    if (posting.amountMinor === 0n) {
      continue;
    }
    const counter = counterAccount(posting, map);
    add(map.guestLedger, posting.amountMinor);
    add(counter, -posting.amountMinor);
  }
  const lines: JournalLineDraft[] = [];
  for (const [accountId, side] of sides) {
    if (side.debit > 0n) {
      lines.push({ accountId, debitMinor: side.debit, creditMinor: 0n });
    }
    if (side.credit > 0n) {
      lines.push({ accountId, debitMinor: 0n, creditMinor: side.credit });
    }
  }
  return lines;
}
