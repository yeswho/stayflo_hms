import type { CountCashData, TransferCashData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, desc, eq, sql } from 'drizzle-orm';
import { postJournalEntry, roleAccounts } from '@/features/accounting';
import { cityLedgerCashSince } from '@/features/city-ledger';
import { folioCashSince } from '@/features/folio';
import { businessDayStatus } from '@/features/tenancy';
import { account } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { minorDigits, toDecimalString, toMinor } from '@/utils/money';
import { cashNotesOf } from '../model';
import { cashCount, cashTransfer } from '../schema';
import 'server-only';

// The cash drawer (Unit 15.3, FR-28.3, ADR-043): one per property, counted once a business date.
//
// What the drawer should hold is the last count's counted amount plus the cash every feature recorded after
// that count: folio payments less refunds (guests, house accounts, events), company payments, cash expenses
// (less those reversed), cash paid to vendors (less the TDS withheld), and what was banked or withdrawn.
// "After the count" is by the time each row was written, so a payment taken after the night's count belongs
// to the next one, and a day nobody counted rolls into the next count. The first count sets the starting cash.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

/** The template's Cash over and short account (5110), found by code like the other payables accounts. */
const OVER_SHORT_CODE = '5110';

/** Cash in and out since a moment, by where it came from; every amount is positive. */
type CashParts = {
  guestPaymentsMinor: bigint;
  companyPaymentsMinor: bigint;
  expensesReversedMinor: bigint;
  refundsMinor: bigint;
  expensesMinor: bigint;
  vendorPaymentsMinor: bigint;
  depositsMinor: bigint;
  withdrawalsMinor: bigint;
};

/** Cash expenses, their reversals, cash vendor payments and bank transfers written after `since`. */
async function payablesCashSince(tx: DbExecutor, scope: Scope, since: string | null) {
  const after = (column: string) => (since ? sql`and ${sql.raw(column)} > ${since}::timestamptz` : sql``);
  const result = await tx.execute(sql`
    select
      (select coalesce(sum(e.total_minor), 0) from expense e
        where e.org_id = ${scope.orgId} and e.property_id = ${scope.propertyId} and e.method = 'cash'
          and e.journal_entry_id is not null ${after('e.created_at')})
      + (select coalesce(sum(e.total_minor), 0) from expense e join expense_decision d on d.expense_id = e.id
        where e.org_id = ${scope.orgId} and e.property_id = ${scope.propertyId} and e.method = 'cash'
          and d.approved ${after('d.created_at')}) as expenses,
      (select coalesce(sum(e.total_minor), 0) from expense e join expense_reversal r on r.expense_id = e.id
        where e.org_id = ${scope.orgId} and e.property_id = ${scope.propertyId} and e.method = 'cash' ${after('r.created_at')}) as reversed,
      (select coalesce(sum(p.amount_minor - p.tds_minor), 0) from vendor_payment p
        where p.org_id = ${scope.orgId} and p.property_id = ${scope.propertyId} and p.method = 'cash' ${after('p.created_at')}) as vendors,
      (select coalesce(sum(t.amount_minor) filter (where t.direction = 'deposit'), 0) from cash_transfer t
        where t.org_id = ${scope.orgId} and t.property_id = ${scope.propertyId} ${after('t.created_at')}) as deposits,
      (select coalesce(sum(t.amount_minor) filter (where t.direction = 'withdrawal'), 0) from cash_transfer t
        where t.org_id = ${scope.orgId} and t.property_id = ${scope.propertyId} ${after('t.created_at')}) as withdrawals
  `);
  const [row] = (result as unknown as { rows: Record<'expenses' | 'reversed' | 'vendors' | 'deposits' | 'withdrawals', string | number>[] }).rows;
  return {
    expensesMinor: BigInt(row!.expenses),
    expensesReversedMinor: BigInt(row!.reversed),
    vendorPaymentsMinor: BigInt(row!.vendors),
    depositsMinor: BigInt(row!.deposits),
    withdrawalsMinor: BigInt(row!.withdrawals),
  };
}

/** The last count, the cash since it by source, and what the drawer should hold now. */
export async function cashPosition(tx: DbExecutor, scope: Scope) {
  const [last] = await tx
    // The time as text: a JS Date keeps milliseconds, Postgres microseconds, and a row a few microseconds
    // after the count would otherwise be counted twice
    .select({ id: cashCount.id, businessDate: cashCount.businessDate, countedMinor: cashCount.countedMinor, countedAt: sql<string>`${cashCount.countedAt}::text`, at: cashCount.countedAt })
    .from(cashCount)
    .where(and(eq(cashCount.orgId, scope.orgId), eq(cashCount.propertyId, scope.propertyId)))
    .orderBy(desc(cashCount.countedAt))
    .limit(1);
  const since = last?.countedAt ?? null;
  const folio = await folioCashSince(tx, scope, since);
  const payables = await payablesCashSince(tx, scope, since);
  const parts: CashParts = {
    guestPaymentsMinor: folio.takenMinor,
    companyPaymentsMinor: await cityLedgerCashSince(tx, scope, since),
    expensesReversedMinor: payables.expensesReversedMinor,
    refundsMinor: folio.refundedMinor,
    expensesMinor: payables.expensesMinor,
    vendorPaymentsMinor: payables.vendorPaymentsMinor,
    depositsMinor: payables.depositsMinor,
    withdrawalsMinor: payables.withdrawalsMinor,
  };
  const inMinor = parts.guestPaymentsMinor + parts.companyPaymentsMinor + parts.expensesReversedMinor;
  const outMinor = parts.refundsMinor + parts.expensesMinor + parts.vendorPaymentsMinor;
  const bankedMinor = parts.depositsMinor - parts.withdrawalsMinor;
  const openingMinor = last?.countedMinor ?? 0n;
  return { last: last ?? null, parts, openingMinor, inMinor, outMinor, bankedMinor, expectedMinor: openingMinor + inMinor - outMinor - bankedMinor };
}

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' = 'VALIDATION_ERROR', extra: Record<string, string[]> = {}) =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason], ...extra } });

function minorOf(amount: string, currency: string, name: string) {
  try {
    return toMinor(amount, currency);
  } catch {
    throw field(name, 'decimals', `${currency} has ${minorDigits(currency)} decimal places.`);
  }
}

async function requireOpenDay(tx: DbExecutor, ctx: TenantContext) {
  const status = await businessDayStatus(tx, ctx, ctx.businessDate);
  if (status !== 'open') {
    throw field('businessDate', status ?? 'missing', 'The business day isn\'t open: its audit has started.', 'CONFLICT');
  }
}

/** Cash on hand and Bank, the role accounts cash moves between. */
async function cashAccounts(tx: DbExecutor, scope: Scope) {
  const roles = await roleAccounts(tx, scope);
  const cash = roles.get('cash');
  const bank = roles.get('bank');
  if (!cash || !bank) {
    throw field('accounts', 'unmapped', 'The chart of accounts has no cash or bank account.', 'CONFLICT');
  }
  return { cash, bank };
}

/**
 * Counts the drawer for today's business date, once (FR-28.3). By note, only the market's notes, each once;
 * or as a total. The first count of a property is its opening count. Otherwise a difference from the expected
 * amount needs a reason and is journaled between Cash on hand and Cash over and short.
 */
export async function countCash(ctx: TenantContext, tx: DbExecutor, input: CountCashData, audit: Audit) {
  await requireOpenDay(tx, ctx);
  const [already] = await tx
    .select({ id: cashCount.id })
    .from(cashCount)
    .where(and(eq(cashCount.orgId, ctx.orgId), eq(cashCount.propertyId, ctx.propertyId), eq(cashCount.businessDate, ctx.businessDate)));
  if (already) {
    throw field('businessDate', 'counted', 'The drawer was already counted today.', 'CONFLICT');
  }

  let countedMinor: bigint;
  let notes: { valueMinor: string; quantity: number }[] | null = null;
  let coinsMinor: bigint | null = null;
  if (input.mode === 'notes') {
    const allowed = new Set(cashNotesOf(ctx.country));
    const seen = new Set<number>();
    for (const [i, line] of input.notes.entries()) {
      if (!allowed.has(line.valueMinor) || seen.has(line.valueMinor)) {
        throw field(`notes.${i}.valueMinor`, 'unknown_note', 'Count each of the market\'s notes once.');
      }
      seen.add(line.valueMinor);
    }
    coinsMinor = minorOf(input.coins, ctx.currency, 'coins');
    notes = input.notes.filter(line => line.quantity > 0).map(line => ({ valueMinor: String(line.valueMinor), quantity: line.quantity }));
    countedMinor = input.notes.reduce((sum, line) => sum + BigInt(line.valueMinor) * BigInt(line.quantity), coinsMinor);
  } else {
    countedMinor = minorOf(input.total, ctx.currency, 'total');
  }

  const position = await cashPosition(tx, ctx);
  const opening = position.last === null;
  const row = opening
    ? { previousCountId: null, openingMinor: 0n, cashInMinor: 0n, cashOutMinor: 0n, bankedMinor: 0n, expectedMinor: countedMinor }
    : { previousCountId: position.last!.id, openingMinor: position.openingMinor, cashInMinor: position.inMinor, cashOutMinor: position.outMinor, bankedMinor: position.bankedMinor, expectedMinor: position.expectedMinor };
  const differenceMinor = countedMinor - row.expectedMinor;
  if (differenceMinor !== 0n && !input.reason) {
    throw field('reason', 'required', 'Say why the drawer is over or short.', 'VALIDATION_ERROR', { difference: [toDecimalString(differenceMinor, ctx.currency)] });
  }

  let journalEntryId: string | null = null;
  if (differenceMinor !== 0n) {
    const { cash } = await cashAccounts(tx, ctx);
    const [overShort] = await tx
      .select({ id: account.id })
      .from(account)
      .where(and(eq(account.orgId, ctx.orgId), eq(account.propertyId, ctx.propertyId), eq(account.code, OVER_SHORT_CODE), eq(account.type, 'expense'), eq(account.isActive, true)));
    if (!overShort) {
      throw field('accounts', 'not_set_up', `The chart of accounts has no active Cash over and short account ${OVER_SHORT_CODE}.`, 'CONFLICT');
    }
    const over = differenceMinor > 0n;
    const size = over ? differenceMinor : -differenceMinor;
    journalEntryId = await postJournalEntry(tx, ctx, {
      businessDate: ctx.businessDate,
      source: 'cash',
      memo: `Cash count ${over ? 'over' : 'short'} · ${input.reason}`,
      createdBy: ctx.userId,
      lines: over
        ? [{ accountId: cash, debitMinor: size, creditMinor: 0n }, { accountId: overShort.id, debitMinor: 0n, creditMinor: size }]
        : [{ accountId: overShort.id, debitMinor: size, creditMinor: 0n }, { accountId: cash, debitMinor: 0n, creditMinor: size }],
    });
  }

  // Two people counting at once: the one-per-day index lets one insert through; the other's rolls back
  const [counted] = await tx
    .insert(cashCount)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, businessDate: ctx.businessDate, ...row, countedMinor, differenceMinor, notes, coinsMinor, reason: input.reason, journalEntryId, countedBy: ctx.userId })
    .onConflictDoNothing()
    .returning({ id: cashCount.id });
  if (!counted) {
    throw field('businessDate', 'counted', 'The drawer was already counted today.', 'CONFLICT');
  }
  const money = (v: bigint) => toDecimalString(v, ctx.currency);
  await audit({
    action: 'cash.count',
    entityType: 'cash_count',
    entityId: counted.id,
    after: { businessDate: ctx.businessDate, opening, expected: money(row.expectedMinor), counted: money(countedMinor), difference: money(differenceMinor), reason: input.reason },
  });
  return { id: counted.id, opening, expectedMinor: row.expectedMinor.toString(), countedMinor: countedMinor.toString(), differenceMinor: differenceMinor.toString() };
}

/**
 * Cash to the bank (a deposit, with its slip number, no more than the drawer should hold) or from it (a
 * withdrawal), journaled between Cash on hand and Bank.
 */
export async function transferCash(ctx: TenantContext, tx: DbExecutor, input: TransferCashData, audit: Audit) {
  await requireOpenDay(tx, ctx);
  const amountMinor = minorOf(input.amount, ctx.currency, 'amount');
  const deposit = input.direction === 'deposit';
  if (deposit && !input.reference) {
    throw field('reference', 'required', 'Enter the deposit slip number.');
  }
  if (deposit) {
    const { expectedMinor } = await cashPosition(tx, ctx);
    if (amountMinor > expectedMinor) {
      throw field('amount', 'over_cash', 'That is more than the drawer should hold.', 'VALIDATION_ERROR', { expected: [toDecimalString(expectedMinor < 0n ? 0n : expectedMinor, ctx.currency)] });
    }
  }
  const { cash, bank } = await cashAccounts(tx, ctx);
  const entryId = await postJournalEntry(tx, ctx, {
    businessDate: ctx.businessDate,
    source: 'cash',
    memo: [deposit ? 'Cash deposited to the bank' : 'Cash withdrawn from the bank', input.reference].filter(Boolean).join(' · '),
    createdBy: ctx.userId,
    lines: deposit
      ? [{ accountId: bank, debitMinor: amountMinor, creditMinor: 0n }, { accountId: cash, debitMinor: 0n, creditMinor: amountMinor }]
      : [{ accountId: cash, debitMinor: amountMinor, creditMinor: 0n }, { accountId: bank, debitMinor: 0n, creditMinor: amountMinor }],
  });
  const [row] = await tx
    .insert(cashTransfer)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, direction: input.direction, amountMinor, reference: input.reference, note: input.note, businessDate: ctx.businessDate, journalEntryId: entryId, createdBy: ctx.userId })
    .returning({ id: cashTransfer.id });
  await audit({ action: 'cash.transfer', entityType: 'cash_transfer', entityId: row!.id, after: { direction: input.direction, amount: toDecimalString(amountMinor, ctx.currency), reference: input.reference, note: input.note } });
  return { id: row!.id, amountMinor: amountMinor.toString() };
}

/** The day's count, if the drawer was counted (the night audit's pre-check and report). */
export async function cashCountOn(tx: DbExecutor, scope: Scope, date: string) {
  const [row] = await tx
    .select()
    .from(cashCount)
    .where(and(eq(cashCount.orgId, scope.orgId), eq(cashCount.propertyId, scope.propertyId), eq(cashCount.businessDate, date)));
  return row ?? null;
}
