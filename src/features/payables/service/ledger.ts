import type { CancelBillData, RecordBillData, RecordVendorCreditData, RecordVendorPaymentData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { postJournalEntry, purchaseVatBps } from '@/features/accounting';
import { checkStockLine, inventoryAccount, receiveOnBill, returnBillStock } from '@/features/stores';
import { account, expenseCategory, journalLine, tdsType } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { isOwnKey } from '@/server/storage';
import { agingOf, allocateOldestFirst } from '@/utils/aging';
import { addDays } from '@/utils/BusinessDate';
import { minorDigits, toDecimalString, toMinor } from '@/utils/money';
import { billJournal, lineAmount, reversed, tdsOf, toMilli, vatProblem } from '../bills';
import { apAllocation, billCancellation, purchaseBill, purchaseBillLine, vendor, vendorCredit, vendorPayment } from '../schema';
import { checkEvent, lineAccount, methodAccount, payablesAccounts } from './accounts';
import { lockVendor } from './vendors';
import 'server-only';

// Accounts payable (Unit 15.1, ADR-043, FR-28.1): the mirror of the city ledger. Each change locks the
// vendor first, so two of them on one vendor queue and a bill is never over-paid; each is journaled at
// once on the business date (source `payables`). Nothing is edited: a credit note reduces a bill, and a
// bill with nothing paid or credited can be cancelled, which reverses its journal entry.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION_ERROR', ...detail: string[]) =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason, ...detail] } });

function minorOf(amount: string, currency: string, name: string) {
  try {
    return toMinor(amount, currency);
  } catch {
    throw field(name, 'decimals', `${currency} has ${minorDigits(currency)} decimal places.`);
  }
}

/** Σ allocations and Σ credits per bill, and whether it is cancelled, as of a business date (null: now). */
function settledSql(asOf: string | null) {
  const paid = asOf
    ? sql`(select coalesce(sum(a.amount_minor), 0) from ap_allocation a join vendor_payment p on p.id = a.payment_id where a.bill_id = ${purchaseBill.id} and p.business_date <= ${asOf})`
    : sql`(select coalesce(sum(a.amount_minor), 0) from ap_allocation a where a.bill_id = ${purchaseBill.id})`;
  const credited = asOf
    ? sql`(select coalesce(sum(c.amount_minor + c.vat_minor), 0) from vendor_credit c where c.bill_id = ${purchaseBill.id} and c.business_date <= ${asOf})`
    : sql`(select coalesce(sum(c.amount_minor + c.vat_minor), 0) from vendor_credit c where c.bill_id = ${purchaseBill.id})`;
  const cancelled = asOf
    ? sql<boolean>`exists (select 1 from bill_cancellation x where x.bill_id = ${purchaseBill.id} and x.business_date <= ${asOf})`
    : sql<boolean>`exists (select 1 from bill_cancellation x where x.bill_id = ${purchaseBill.id})`;
  return { paid, credited, cancelled };
}

/** A bill with what it still owes: total − paid − credited, or 0 once cancelled. */
export type OpenBill = {
  id: string;
  billNumber: string;
  billDate: string;
  businessDate: string;
  dueDate: string;
  subtotalMinor: bigint;
  vatMinor: bigint;
  totalMinor: bigint;
  paidMinor: bigint;
  creditedMinor: bigint;
  openMinor: bigint;
  cancelled: boolean;
  note: string | null;
  attachmentKey: string | null;
};

/**
 * A vendor's bills with what is still open on each, oldest bill date first; as of a business date (bills
 * recorded by then, less what was paid or credited by then) or now. `openOnly` drops the settled ones.
 */
export async function billsOf(tx: DbExecutor, scope: Scope, vendorId: string, options: { asOf?: string; openOnly?: boolean } = {}): Promise<OpenBill[]> {
  const { paid, credited, cancelled } = settledSql(options.asOf ?? null);
  const rows = await tx
    .select({
      id: purchaseBill.id,
      billNumber: purchaseBill.billNumber,
      billDate: purchaseBill.billDate,
      businessDate: purchaseBill.businessDate,
      dueDate: purchaseBill.dueDate,
      subtotalMinor: purchaseBill.subtotalMinor,
      vatMinor: purchaseBill.vatMinor,
      totalMinor: purchaseBill.totalMinor,
      note: purchaseBill.note,
      attachmentKey: purchaseBill.attachmentKey,
      paid: sql<string>`${paid}::text`,
      credited: sql<string>`${credited}::text`,
      cancelled,
    })
    .from(purchaseBill)
    .where(and(
      eq(purchaseBill.orgId, scope.orgId),
      eq(purchaseBill.propertyId, scope.propertyId),
      eq(purchaseBill.vendorId, vendorId),
      options.asOf ? lte(purchaseBill.businessDate, options.asOf) : undefined,
    ))
    .orderBy(asc(purchaseBill.billDate), asc(purchaseBill.createdAt), asc(purchaseBill.id));
  const bills = rows.map(({ paid: p, credited: c, ...row }) => {
    const paidMinor = BigInt(p);
    const creditedMinor = BigInt(c);
    return { ...row, paidMinor, creditedMinor, openMinor: row.cancelled ? 0n : row.totalMinor - paidMinor - creditedMinor };
  });
  return options.openOnly ? bills.filter(bill => bill.openMinor > 0n) : bills;
}

/** What each vendor is owed now, for a list of vendors (those owed nothing are left out). */
export async function balancesByVendor(tx: DbExecutor, scope: Scope, vendorIds: readonly string[]): Promise<Map<string, bigint>> {
  if (vendorIds.length === 0) {
    return new Map();
  }
  const { paid, credited, cancelled } = settledSql(null);
  const rows = await tx
    .select({
      vendorId: purchaseBill.vendorId,
      open: sql<string>`coalesce(sum(case when ${cancelled} then 0 else ${purchaseBill.totalMinor} - ${paid} - ${credited} end), 0)::text`,
    })
    .from(purchaseBill)
    .where(and(eq(purchaseBill.orgId, scope.orgId), eq(purchaseBill.propertyId, scope.propertyId), inArray(purchaseBill.vendorId, [...vendorIds])))
    .groupBy(purchaseBill.vendorId);
  return new Map(rows.map(row => [row.vendorId, BigInt(row.open)] as const).filter(([, open]) => open !== 0n));
}

/**
 * Records a vendor's bill (FR-28.1): each line's amount from its quantity and price, its VAT checked
 * against the market's purchase rate (or none for a vendor who isn't VAT registered), and one journal entry:
 * Dr the lines' accounts and Input VAT, Cr Accounts payable. The bill date can't be after the business date;
 * a vendor's bill number is recorded once.
 */
export async function recordBill(ctx: TenantContext, tx: DbExecutor, input: RecordBillData, audit: Audit) {
  const seller = await lockVendor(tx, ctx, input.vendorId);
  if (!seller.isActive) {
    throw field('vendorId', 'inactive', 'This vendor is switched off.', 'CONFLICT');
  }
  if (input.billDate > ctx.businessDate) {
    throw field('billDate', 'future', 'A bill can\'t be dated after the business date.');
  }
  const dueDate = input.dueDate ?? addDays(input.billDate, seller.paymentTermsDays);
  if (dueDate < input.billDate) {
    throw field('dueDate', 'before_bill', 'The due date can\'t be before the bill date.');
  }
  const [taken] = await tx
    .select({ id: purchaseBill.id })
    .from(purchaseBill)
    .where(and(eq(purchaseBill.orgId, ctx.orgId), eq(purchaseBill.propertyId, ctx.propertyId), eq(purchaseBill.vendorId, seller.id), sql`lower(${purchaseBill.billNumber}) = lower(${input.billNumber})`));
  if (taken) {
    throw field('billNumber', 'taken', 'This vendor\'s bill with that number is already recorded.', 'CONFLICT');
  }
  if (input.attachmentKey && !isOwnKey(ctx, 'receipt', input.attachmentKey)) {
    throw field('attachmentKey', 'invalid', 'The bill\'s photo didn\'t upload to this property.');
  }
  const vatBps = purchaseVatBps(ctx.country);
  const lines = [];
  // Stock lines (Unit 15.4) are charged to Inventory and received into their store once the bill is written
  const inventory = input.lines.some(line => line.stockItemId) ? await inventoryAccount(tx, ctx) : null;
  for (const [index, line] of input.lines.entries()) {
    const stock = line.stockItemId && line.storeId ? { stockItemId: line.stockItemId, storeId: line.storeId } : null;
    if (stock) {
      await checkStockLine(tx, ctx, stock, index);
    } else {
      await lineAccount(tx, ctx, line.accountId, `lines.${index}.accountId`);
    }
    await checkEvent(tx, ctx, line.eventId, `lines.${index}.eventId`);
    if (line.expenseCategoryId && !stock) {
      const [category] = await tx
        .select({ accountId: expenseCategory.accountId, isActive: expenseCategory.isActive })
        .from(expenseCategory)
        .where(and(eq(expenseCategory.orgId, ctx.orgId), eq(expenseCategory.propertyId, ctx.propertyId), eq(expenseCategory.id, line.expenseCategoryId)));
      if (!category || !category.isActive || category.accountId !== line.accountId) {
        throw field(`lines.${index}.accountId`, 'category', 'This category isn\'t active or goes to another account.');
      }
    }
    const quantityMilli = toMilli(line.quantity);
    const unitPriceMinor = minorOf(line.unitPrice, ctx.currency, `lines.${index}.unitPrice`);
    const amountMinor = lineAmount(quantityMilli, unitPriceMinor);
    if (amountMinor <= 0n) {
      throw field(`lines.${index}.unitPrice`, 'zero', 'A line needs an amount.');
    }
    const vatMinor = minorOf(line.vat, ctx.currency, `lines.${index}.vat`);
    const problem = vatProblem({ amountMinor, vatMinor }, { vatRegistered: seller.vatRegistered, vatBps, currency: ctx.currency });
    if (problem) {
      const message = problem === 'not_registered' ? 'This vendor isn\'t VAT registered, so its bills carry no VAT.' : problem === 'off_rate' ? 'The VAT doesn\'t match the VAT rate on this line.' : 'The VAT can\'t be more than the line.';
      throw field(`lines.${index}.vat`, problem, message);
    }
    lines.push({
      lineNo: index + 1,
      accountId: stock ? inventory! : line.accountId,
      expenseCategoryId: stock ? null : line.expenseCategoryId,
      stockItemId: stock?.stockItemId ?? null,
      storeId: stock?.storeId ?? null,
      eventId: stock ? null : line.eventId,
      description: line.description,
      quantityMilli,
      unitPriceMinor,
      amountMinor,
      vatMinor,
    });
  }
  const subtotalMinor = lines.reduce((sum, line) => sum + line.amountMinor, 0n);
  const vatMinor = lines.reduce((sum, line) => sum + line.vatMinor, 0n);
  const accounts = await payablesAccounts(tx, ctx);
  const entryId = await postJournalEntry(tx, ctx, {
    businessDate: ctx.businessDate,
    source: 'payables',
    memo: `Bill ${input.billNumber} · ${seller.name}`,
    createdBy: ctx.userId,
    lines: billJournal(lines, accounts),
  });
  const [bill] = await tx
    .insert(purchaseBill)
    .values({
      orgId: ctx.orgId,
      propertyId: ctx.propertyId,
      vendorId: seller.id,
      billNumber: input.billNumber,
      billDate: input.billDate,
      businessDate: ctx.businessDate,
      dueDate,
      subtotalMinor,
      vatMinor,
      totalMinor: subtotalMinor + vatMinor,
      currency: ctx.currency,
      note: input.note,
      attachmentKey: input.attachmentKey,
      journalEntryId: entryId,
      createdBy: ctx.userId,
    })
    .returning({ id: purchaseBill.id });
  await tx.insert(purchaseBillLine).values(lines.map(line => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, billId: bill!.id, ...line })));
  await receiveOnBill(ctx, tx, { id: bill!.id, journalEntryId: entryId }, lines.flatMap(line => (line.stockItemId && line.storeId ? [{ storeId: line.storeId, itemId: line.stockItemId, quantityMilli: line.quantityMilli, valueMinor: line.amountMinor }] : [])));
  await audit({
    action: 'payables.bill.record',
    entityType: 'purchase_bill',
    entityId: bill!.id,
    after: {
      vendorId: seller.id,
      billNumber: input.billNumber,
      billDate: input.billDate,
      dueDate,
      subtotal: toDecimalString(subtotalMinor, ctx.currency),
      vat: toDecimalString(vatMinor, ctx.currency),
      lines: lines.length,
      stockLines: lines.filter(line => line.stockItemId).length,
    },
  });
  return { id: bill!.id, totalMinor: (subtotalMinor + vatMinor).toString(), dueDate };
}

/**
 * Records money paid to a vendor (FR-28.1): to its oldest open bills first, never more than it is owed.
 * With a TDS type, TDS on the base is withheld. One journal entry: Dr Accounts payable the amount, Cr the
 * method's account what the vendor receives and the TDS type's account the TDS.
 */
export async function recordVendorPayment(ctx: TenantContext, tx: DbExecutor, input: RecordVendorPaymentData, audit: Audit) {
  const payee = await lockVendor(tx, ctx, input.vendorId);
  if (input.method === 'bank' && !input.reference) {
    throw field('reference', 'required', 'Enter the bank transfer or cheque reference.');
  }
  const amountMinor = minorOf(input.amount, ctx.currency, 'amount');
  const open = await billsOf(tx, ctx, payee.id, { openOnly: true });
  const owed = open.reduce((sum, bill) => sum + bill.openMinor, 0n);
  if (amountMinor > owed) {
    throw field('amount', 'over_balance', 'That is more than the vendor is owed.', 'VALIDATION_ERROR', toDecimalString(owed, ctx.currency));
  }
  let tds: { id: string; name: string; accountId: string; baseMinor: bigint; amountMinor: bigint } | null = null;
  if (input.tdsTypeId) {
    const [type] = await tx
      .select()
      .from(tdsType)
      .where(and(eq(tdsType.orgId, ctx.orgId), eq(tdsType.propertyId, ctx.propertyId), eq(tdsType.id, input.tdsTypeId), eq(tdsType.isActive, true)));
    if (!type) {
      throw field('tdsTypeId', 'not_found', 'Choose an active TDS type.');
    }
    const baseMinor = input.tdsBase ? minorOf(input.tdsBase, ctx.currency, 'tdsBase') : amountMinor;
    if (baseMinor > amountMinor) {
      throw field('tdsBase', 'over_amount', 'TDS is worked out on at most the amount paid.');
    }
    const withheld = tdsOf(baseMinor, type.rateBps);
    if (withheld === 0n) {
      throw field('tdsBase', 'zero', 'The TDS on this amount rounds to nothing.');
    }
    tds = { id: type.id, name: type.name, accountId: type.accountId, baseMinor, amountMinor: withheld };
  }
  const allocations = allocateOldestFirst(open, amountMinor);
  const { payable } = await payablesAccounts(tx, ctx);
  const paidFrom = await methodAccount(tx, ctx, input.method);
  const withheld = tds?.amountMinor ?? 0n;
  const entryId = await postJournalEntry(tx, ctx, {
    businessDate: ctx.businessDate,
    source: 'payables',
    memo: `Payment · ${payee.name}`,
    createdBy: ctx.userId,
    lines: [
      { accountId: payable, debitMinor: amountMinor, creditMinor: 0n },
      { accountId: paidFrom, debitMinor: 0n, creditMinor: amountMinor - withheld },
      ...(tds ? [{ accountId: tds.accountId, debitMinor: 0n, creditMinor: withheld }] : []),
    ],
  });
  const [paid] = await tx
    .insert(vendorPayment)
    .values({
      orgId: ctx.orgId,
      propertyId: ctx.propertyId,
      vendorId: payee.id,
      method: input.method,
      amountMinor,
      tdsTypeId: tds?.id ?? null,
      tdsBaseMinor: tds?.baseMinor ?? 0n,
      tdsMinor: withheld,
      currency: ctx.currency,
      reference: input.reference,
      businessDate: ctx.businessDate,
      journalEntryId: entryId,
      createdBy: ctx.userId,
    })
    .returning({ id: vendorPayment.id });
  await tx.insert(apAllocation).values(allocations.map(a => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, paymentId: paid!.id, billId: a.itemId, amountMinor: a.amountMinor })));
  await audit({
    action: 'payables.payment.record',
    entityType: 'vendor',
    entityId: payee.id,
    after: {
      paymentId: paid!.id,
      method: input.method,
      amount: toDecimalString(amountMinor, ctx.currency),
      reference: input.reference,
      ...(tds && { tds: { type: tds.name, base: toDecimalString(tds.baseMinor, ctx.currency), amount: toDecimalString(withheld, ctx.currency) } }),
      allocations: allocations.map(a => ({ billId: a.itemId, amount: toDecimalString(a.amountMinor, ctx.currency) })),
    },
  });
  return { id: paid!.id, amountMinor: amountMinor.toString(), tdsMinor: withheld.toString(), paidOutMinor: (amountMinor - withheld).toString(), allocated: allocations.length };
}

/** The bill of this property with its vendor locked; refuses a missing one. */
async function lockedBill(tx: DbExecutor, scope: Scope, billId: string) {
  const [row] = await tx
    .select({ id: purchaseBill.id, vendorId: purchaseBill.vendorId })
    .from(purchaseBill)
    .where(and(eq(purchaseBill.orgId, scope.orgId), eq(purchaseBill.propertyId, scope.propertyId), eq(purchaseBill.id, billId)));
  if (!row) {
    throw field('billId', 'not_found', 'There is no such bill at this property.', 'NOT_FOUND');
  }
  const seller = await lockVendor(tx, scope, row.vendorId);
  const bill = (await billsOf(tx, scope, seller.id)).find(b => b.id === billId)!;
  return { seller, bill };
}

/**
 * Records a vendor's credit note against one of its bills (FR-28.1), at most what the bill still owes. One
 * journal entry: Dr Accounts payable, Cr the account and Input VAT.
 */
export async function recordVendorCredit(ctx: TenantContext, tx: DbExecutor, input: RecordVendorCreditData, audit: Audit) {
  const { seller, bill } = await lockedBill(tx, ctx, input.billId);
  await lineAccount(tx, ctx, input.accountId, 'accountId');
  const amountMinor = minorOf(input.amount, ctx.currency, 'amount');
  const vatMinor = minorOf(input.vat, ctx.currency, 'vat');
  if (!seller.vatRegistered && vatMinor > 0n) {
    throw field('vat', 'not_registered', 'This vendor isn\'t VAT registered, so its credit notes carry no VAT.');
  }
  if (vatMinor > bill.vatMinor) {
    throw field('vat', 'over_bill_vat', 'That is more VAT than the bill carries.');
  }
  if (amountMinor + vatMinor > bill.openMinor) {
    throw field('amount', 'over_open', 'That is more than the bill still owes.', 'VALIDATION_ERROR', toDecimalString(bill.openMinor, ctx.currency));
  }
  const { inputTax, payable } = await payablesAccounts(tx, ctx);
  const entryId = await postJournalEntry(tx, ctx, {
    businessDate: ctx.businessDate,
    source: 'payables',
    memo: `Credit note on bill ${bill.billNumber} · ${seller.name}`,
    createdBy: ctx.userId,
    lines: [
      { accountId: payable, debitMinor: amountMinor + vatMinor, creditMinor: 0n },
      { accountId: input.accountId, debitMinor: 0n, creditMinor: amountMinor },
      ...(vatMinor > 0n ? [{ accountId: inputTax, debitMinor: 0n, creditMinor: vatMinor }] : []),
    ],
  });
  const [credit] = await tx
    .insert(vendorCredit)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, billId: bill.id, accountId: input.accountId, creditNumber: input.creditNumber, amountMinor, vatMinor, reason: input.reason, businessDate: ctx.businessDate, journalEntryId: entryId, createdBy: ctx.userId })
    .returning({ id: vendorCredit.id });
  await audit({
    action: 'payables.credit.record',
    entityType: 'purchase_bill',
    entityId: bill.id,
    after: { creditId: credit!.id, creditNumber: input.creditNumber, amount: toDecimalString(amountMinor, ctx.currency), vat: toDecimalString(vatMinor, ctx.currency), reason: input.reason },
  });
  return { id: credit!.id };
}

/**
 * Cancels a bill entered by mistake (FR-28.1): only one with nothing paid or credited on it. Its journal
 * entry is reversed line for line, on the business date.
 */
export async function cancelBill(ctx: TenantContext, tx: DbExecutor, input: CancelBillData, audit: Audit) {
  const { seller, bill } = await lockedBill(tx, ctx, input.billId);
  if (bill.cancelled) {
    throw field('billId', 'cancelled', 'This bill is already cancelled.', 'CONFLICT');
  }
  if (bill.paidMinor > 0n || bill.creditedMinor > 0n) {
    throw field('billId', 'settled', 'A bill with payments or credit notes on it can\'t be cancelled: record a credit note instead.', 'CONFLICT');
  }
  // Stock it brought in goes back out first, refused if a store no longer holds it (Unit 15.4)
  const returned = await returnBillStock(ctx, tx, { id: bill.id, billNumber: bill.billNumber });
  const [original] = await tx.select({ journalEntryId: purchaseBill.journalEntryId }).from(purchaseBill).where(eq(purchaseBill.id, bill.id));
  const lines = await tx
    .select({ accountId: journalLine.accountId, debitMinor: journalLine.debitMinor, creditMinor: journalLine.creditMinor })
    .from(journalLine)
    .where(and(eq(journalLine.orgId, ctx.orgId), eq(journalLine.entryId, original!.journalEntryId)))
    .orderBy(asc(journalLine.id));
  const entryId = await postJournalEntry(tx, ctx, {
    businessDate: ctx.businessDate,
    source: 'payables',
    memo: `Bill ${bill.billNumber} cancelled · ${seller.name}`,
    createdBy: ctx.userId,
    reversesEntryId: original!.journalEntryId,
    lines: reversed(lines),
  });
  await tx.insert(billCancellation).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, billId: bill.id, reason: input.reason, businessDate: ctx.businessDate, journalEntryId: entryId, createdBy: ctx.userId });
  await audit({ action: 'payables.bill.cancel', entityType: 'purchase_bill', entityId: bill.id, after: { billNumber: bill.billNumber, total: toDecimalString(bill.totalMinor, ctx.currency), reason: input.reason, stockReturned: returned } });
  return { id: bill.id };
}

/** What the hotel owed each vendor on a date, by the age of its open bills (report `ap_aging`). */
export async function agingByVendor(tx: DbExecutor, scope: Scope, asOf: string) {
  const vendors = await tx
    .select({ id: vendor.id, name: vendor.name, taxId: vendor.taxId })
    .from(vendor)
    .where(and(eq(vendor.orgId, scope.orgId), eq(vendor.propertyId, scope.propertyId)))
    .orderBy(asc(vendor.name));
  const out = [];
  for (const row of vendors) {
    const open = await billsOf(tx, scope, row.id, { asOf, openOnly: true });
    if (open.length === 0) {
      continue;
    }
    const aging = agingOf(open.map(bill => ({ businessDate: bill.billDate, openMinor: bill.openMinor })), asOf);
    const overdue = open.filter(bill => bill.dueDate < asOf).reduce((sum, bill) => sum + bill.openMinor, 0n);
    out.push({ name: row.name, taxId: row.taxId, aging, overdueMinor: overdue });
  }
  return out;
}

/**
 * Purchases over a period by vendor and account (report `purchases`): the lines of bills dated in it that
 * weren't cancelled by its end, less the credit notes recorded in it, before VAT and their VAT.
 */
export async function purchasesBetween(tx: DbExecutor, scope: Scope, from: string, to: string) {
  const lines = await tx
    .select({
      vendor: vendor.name,
      code: account.code,
      account: account.name,
      bills: sql<number>`count(distinct ${purchaseBill.id})::int`.mapWith(Number),
      net: sql<string>`sum(${purchaseBillLine.amountMinor})::text`,
      vat: sql<string>`sum(${purchaseBillLine.vatMinor})::text`,
    })
    .from(purchaseBillLine)
    .innerJoin(purchaseBill, and(eq(purchaseBill.orgId, purchaseBillLine.orgId), eq(purchaseBill.id, purchaseBillLine.billId)))
    .innerJoin(vendor, eq(vendor.id, purchaseBill.vendorId))
    .innerJoin(account, eq(account.id, purchaseBillLine.accountId))
    .where(and(
      eq(purchaseBillLine.orgId, scope.orgId),
      eq(purchaseBillLine.propertyId, scope.propertyId),
      gte(purchaseBill.billDate, from),
      lte(purchaseBill.billDate, to),
      sql`not exists (select 1 from bill_cancellation x where x.bill_id = ${purchaseBill.id} and x.business_date <= ${to})`,
    ))
    .groupBy(vendor.name, account.code, account.name);
  const credits = await tx
    .select({
      vendor: vendor.name,
      code: account.code,
      account: account.name,
      net: sql<string>`sum(${vendorCredit.amountMinor})::text`,
      vat: sql<string>`sum(${vendorCredit.vatMinor})::text`,
    })
    .from(vendorCredit)
    .innerJoin(purchaseBill, and(eq(purchaseBill.orgId, vendorCredit.orgId), eq(purchaseBill.id, vendorCredit.billId)))
    .innerJoin(vendor, eq(vendor.id, purchaseBill.vendorId))
    .innerJoin(account, eq(account.id, vendorCredit.accountId))
    .where(and(eq(vendorCredit.orgId, scope.orgId), eq(vendorCredit.propertyId, scope.propertyId), gte(vendorCredit.businessDate, from), lte(vendorCredit.businessDate, to)))
    .groupBy(vendor.name, account.code, account.name);
  const rows = new Map<string, { vendor: string; code: string; account: string; bills: number; netMinor: bigint; vatMinor: bigint }>();
  const key = (r: { vendor: string; code: string }) => `${r.vendor}\u0000${r.code}`;
  for (const line of lines) {
    rows.set(key(line), { vendor: line.vendor, code: line.code, account: line.account, bills: line.bills, netMinor: BigInt(line.net), vatMinor: BigInt(line.vat) });
  }
  for (const credit of credits) {
    const row = rows.get(key(credit)) ?? { vendor: credit.vendor, code: credit.code, account: credit.account, bills: 0, netMinor: 0n, vatMinor: 0n };
    row.netMinor -= BigInt(credit.net);
    row.vatMinor -= BigInt(credit.vat);
    rows.set(key(credit), row);
  }
  return [...rows.values()].sort((a, b) => a.vendor.localeCompare(b.vendor) || a.code.localeCompare(b.code));
}
