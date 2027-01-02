import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import type { AgingBucket } from '@/utils/aging';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { purchaseVatBps } from '@/features/accounting';
import { stockChoices } from '@/features/stores';
import { account, event, eventDay, expenseCategory, orgMember, property, tdsType } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { agingOf } from '@/utils/aging';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { fromMilli } from './bills';
import { cashNotesOf } from './model';
import { apAllocation, cashCount, cashTransfer, expense, expenseDecision, expenseReversal, purchaseBillLine, vendor, vendorCredit, vendorPayment } from './schema';
import { PAYABLES_ACCOUNT_CODES } from './service/accounts';
import { cashPosition } from './service/cash';
import { approvalLimitOf } from './service/expenses';
import { balancesByVendor, billsOf } from './service/ledger';
import 'server-only';

// Payables reads (Unit 15.1, FR-28.1). Money crosses to the page as minor units in strings (bigint isn't
// JSON); quantities as short decimals.

type Aging = Record<AgingBucket | 'total', string>;
const asStrings = (aging: ReturnType<typeof agingOf>): Aging => ({
  days_0_30: aging.days_0_30.toString(),
  days_31_60: aging.days_31_60.toString(),
  days_61_90: aging.days_61_90.toString(),
  days_90_plus: aging.days_90_plus.toString(),
  total: aging.total.toString(),
});
/** Bills age from their bill date, the date the vendor's paper carries. */
const byBillDate = <T extends { billDate: string; openMinor: bigint }>(bills: readonly T[]) => bills.map(bill => ({ businessDate: bill.billDate, openMinor: bill.openMinor }));

export type VendorRow = {
  id: string;
  name: string;
  taxId: string | null;
  vatRegistered: boolean;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  paymentTermsDays: number;
  defaultAccountId: string | null;
  isActive: boolean;
  balanceMinor: string;
  /** What is past its due date today. */
  overdueMinor: string;
};

type VendorRecord = typeof vendor.$inferSelect;
const rowOf = (row: VendorRecord, balance: bigint, overdue: bigint): VendorRow => ({
  id: row.id,
  name: row.name,
  taxId: row.taxId,
  vatRegistered: row.vatRegistered,
  contactName: row.contactName,
  phone: row.phone,
  email: row.email,
  address: row.address,
  paymentTermsDays: row.paymentTermsDays,
  defaultAccountId: row.defaultAccountId,
  isActive: row.isActive,
  balanceMinor: balance.toString(),
  overdueMinor: overdue.toString(),
});

/** An account a bill line can go to: active expense accounts, then asset accounts no posting relies on. */
export type LineAccountOption = { id: string; code: string; name: string; type: 'expense' | 'asset' };
type CategoryOption = { id: string; name: string; nameNe: string | null; accountId: string };
type TdsTypeOption = { id: string; name: string; rateBps: number };
export type BillFormOptions = {
  accounts: LineAccountOption[];
  /** The market's purchase VAT rate, for the suggestion; null where rates vary. */
  vatBps: number | null;
  tdsTypes: TdsTypeOption[];
  /** Active expense categories (Unit 15.2): a line can be picked by category, which sets its account. */
  categories: CategoryOption[];
  /** Stock items and the stores they can be received into (Unit 15.4); empty without a store. */
  stockItems: Array<{ id: string; name: string; nameNe: string | null; unit: string }>;
  stores: Array<{ id: string; name: string; nameNe: string | null }>;
  /** Inventory (1300), the account a stock line is charged to; null without one. */
  inventoryAccountId: string | null;
  /** Events a line's cost can belong to (Unit 15.6). */
  events: EventChoice[];
};

/** An event a cost can be recorded for (Unit 15.6): open ones, and those whose last day was in the last 60 days. */
type EventChoice = { id: string; eventNo: number; name: string; firstDay: string };

async function eventChoices(tx: DbExecutor, ctx: TenantContext): Promise<EventChoice[]> {
  const rows = await tx
    .select({ id: event.id, eventNo: event.eventNo, name: event.name, firstDay: sql<string>`min(${eventDay.date})`, lastDay: sql<string>`max(${eventDay.date})`, status: event.status })
    .from(event)
    .innerJoin(eventDay, eq(eventDay.eventId, event.id))
    .where(and(eq(event.orgId, ctx.orgId), eq(event.propertyId, ctx.propertyId), ne(event.status, 'lost')))
    .groupBy(event.id)
    .orderBy(sql`min(${eventDay.date}) desc`);
  const since = addDays(ctx.businessDate, -60);
  return rows
    .filter(r => r.status === 'enquiry' || r.status === 'tentative' || r.status === 'confirmed' || r.lastDay >= since)
    .map(r => ({ id: r.id, eventNo: r.eventNo, name: r.name, firstDay: r.firstDay }));
}

async function categoriesOf(tx: DbExecutor, ctx: TenantContext): Promise<CategoryOption[]> {
  return tx
    .select({ id: expenseCategory.id, name: expenseCategory.name, nameNe: expenseCategory.nameNe, accountId: expenseCategory.accountId })
    .from(expenseCategory)
    .innerJoin(account, and(eq(account.id, expenseCategory.accountId), eq(account.isActive, true)))
    .where(and(eq(expenseCategory.orgId, ctx.orgId), eq(expenseCategory.propertyId, ctx.propertyId), eq(expenseCategory.isActive, true)))
    .orderBy(asc(expenseCategory.sortOrder), asc(expenseCategory.name));
}

async function formOptions(tx: DbExecutor, ctx: TenantContext): Promise<BillFormOptions> {
  const rows = await tx
    .select({ id: account.id, code: account.code, name: account.name, type: account.type })
    .from(account)
    .where(and(
      eq(account.orgId, ctx.orgId),
      eq(account.propertyId, ctx.propertyId),
      eq(account.isActive, true),
      isNull(account.systemKey),
      ne(account.code, PAYABLES_ACCOUNT_CODES.inputTax),
      or(eq(account.type, 'expense'), eq(account.type, 'asset')),
    ))
    .orderBy(asc(account.code));
  const tds = await tx
    .select({ id: tdsType.id, name: tdsType.name, rateBps: tdsType.rateBps })
    .from(tdsType)
    .where(and(eq(tdsType.orgId, ctx.orgId), eq(tdsType.propertyId, ctx.propertyId), eq(tdsType.isActive, true)))
    .orderBy(asc(tdsType.name));
  // Expense accounts first: most bills are spending, a few are stock or prepaid
  const accounts = [...rows.filter(r => r.type === 'expense'), ...rows.filter(r => r.type === 'asset')] as LineAccountOption[];
  const stock = await stockChoices(tx, ctx);
  const inventoryAccountId = accounts.find(a => a.code === '1300' && a.type === 'asset')?.id ?? null;
  return {
    accounts,
    vatBps: purchaseVatBps(ctx.country),
    tdsTypes: tds,
    categories: await categoriesOf(tx, ctx),
    stockItems: inventoryAccountId ? stock.items : [],
    stores: inventoryAccountId ? stock.stores : [],
    inventoryAccountId,
    events: await eventChoices(tx, ctx),
  };
}

/** Every vendor of the property, what each is owed now and how much of it is overdue, with the ageing. */
export function getVendors(ctx: TenantContext): Promise<{ vendors: VendorRow[]; aging: Aging; options: BillFormOptions }> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select()
      .from(vendor)
      .where(and(eq(vendor.orgId, ctx.orgId), eq(vendor.propertyId, ctx.propertyId)))
      .orderBy(desc(vendor.isActive), asc(vendor.name));
    const balances = await balancesByVendor(tx, ctx, rows.map(r => r.id));
    const all: Array<{ businessDate: string; openMinor: bigint }> = [];
    const vendors: VendorRow[] = [];
    for (const row of rows) {
      const balance = balances.get(row.id) ?? 0n;
      let overdue = 0n;
      if (balance !== 0n) {
        const open = await billsOf(tx, ctx, row.id, { openOnly: true });
        all.push(...byBillDate(open));
        overdue = open.filter(bill => bill.dueDate < ctx.businessDate).reduce((sum, bill) => sum + bill.openMinor, 0n);
      }
      vendors.push(rowOf(row, balance, overdue));
    }
    return { vendors, aging: asStrings(agingOf(all, ctx.businessDate)), options: await formOptions(tx, ctx) };
  });
}

type BillLineView = { lineNo: number; accountId: string; account: string; description: string; quantity: string; unitPriceMinor: string; amountMinor: string; vatMinor: string };
export type BillView = {
  id: string;
  billNumber: string;
  billDate: string;
  dueDate: string;
  subtotalMinor: string;
  vatMinor: string;
  totalMinor: string;
  paidMinor: string;
  creditedMinor: string;
  openMinor: string;
  cancelled: boolean;
  overdue: boolean;
  ageDays: number;
  note: string | null;
  /** The paper bill's photo (Unit 15.2), opened through `openReceipt`. */
  attachmentKey: string | null;
  lines: BillLineView[];
};
type PaymentView = { id: string; businessDate: string; method: 'cash' | 'bank' | 'other' | 'card_terminal' | 'khalti' | 'fonepay' | 'stripe' | 'razorpay'; reference: string | null; amountMinor: string; tdsMinor: string; bills: number };
type CreditView = { id: string; businessDate: string; billNumber: string; creditNumber: string | null; account: string; amountMinor: string; vatMinor: string; reason: string };
export type VendorDetail = {
  vendor: VendorRow;
  aging: Aging;
  bills: BillView[];
  payments: PaymentView[];
  credits: CreditView[];
  /**
   * Expenses paid to it on the spot (Finance → Expenses): nothing owed, so apart from its balance. The
   * newest, and what was spent in all (recorded or approved, not reversed).
   */
  spot: { rows: ExpenseView[]; more: boolean; count: number; totalMinor: string };
  options: BillFormOptions;
};

/** How many of a vendor's on-the-spot expenses its page lists. */
const SPOT_SHOWN = 20;

/** One vendor: its bills newest first (open ones with what they still owe), its payments and credit notes. */
export function getVendor(ctx: TenantContext, id: string): Promise<VendorDetail | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select()
      .from(vendor)
      .where(and(eq(vendor.orgId, ctx.orgId), eq(vendor.propertyId, ctx.propertyId), eq(vendor.id, id)));
    if (!row) {
      return null;
    }
    const bills = await billsOf(tx, ctx, row.id);
    const lines = bills.length === 0
      ? []
      : await tx
          .select({ billId: purchaseBillLine.billId, lineNo: purchaseBillLine.lineNo, accountId: purchaseBillLine.accountId, account: account.name, description: purchaseBillLine.description, quantityMilli: purchaseBillLine.quantityMilli, unitPriceMinor: purchaseBillLine.unitPriceMinor, amountMinor: purchaseBillLine.amountMinor, vatMinor: purchaseBillLine.vatMinor })
          .from(purchaseBillLine)
          .innerJoin(account, eq(account.id, purchaseBillLine.accountId))
          .where(and(eq(purchaseBillLine.orgId, ctx.orgId), inArray(purchaseBillLine.billId, bills.map(b => b.id))))
          .orderBy(asc(purchaseBillLine.lineNo));
    const payments = await tx
      .select({ payment: vendorPayment, billId: apAllocation.billId })
      .from(vendorPayment)
      .leftJoin(apAllocation, eq(apAllocation.paymentId, vendorPayment.id))
      .where(and(eq(vendorPayment.orgId, ctx.orgId), eq(vendorPayment.propertyId, ctx.propertyId), eq(vendorPayment.vendorId, row.id)))
      .orderBy(desc(vendorPayment.businessDate), desc(vendorPayment.createdAt));
    const paymentViews = new Map<string, PaymentView>();
    for (const { payment } of payments) {
      const view = paymentViews.get(payment.id) ?? { id: payment.id, businessDate: payment.businessDate, method: payment.method, reference: payment.reference, amountMinor: payment.amountMinor.toString(), tdsMinor: payment.tdsMinor.toString(), bills: 0 };
      view.bills++;
      paymentViews.set(payment.id, view);
    }
    const numberOf = new Map(bills.map(b => [b.id, b.billNumber]));
    const credits = bills.length === 0
      ? []
      : await tx
          .select({ id: vendorCredit.id, businessDate: vendorCredit.businessDate, billId: vendorCredit.billId, creditNumber: vendorCredit.creditNumber, account: account.name, amountMinor: vendorCredit.amountMinor, vatMinor: vendorCredit.vatMinor, reason: vendorCredit.reason })
          .from(vendorCredit)
          .innerJoin(account, eq(account.id, vendorCredit.accountId))
          .where(and(eq(vendorCredit.orgId, ctx.orgId), inArray(vendorCredit.billId, bills.map(b => b.id))))
          .orderBy(desc(vendorCredit.businessDate), desc(vendorCredit.createdAt));
    const open = bills.filter(bill => bill.openMinor > 0n);
    const balance = open.reduce((sum, bill) => sum + bill.openMinor, 0n);
    const overdue = open.filter(bill => bill.dueDate < ctx.businessDate).reduce((sum, bill) => sum + bill.openMinor, 0n);
    return {
      vendor: rowOf(row, balance, overdue),
      aging: asStrings(agingOf(byBillDate(open), ctx.businessDate)),
      bills: [...bills].reverse().map(bill => ({
        id: bill.id,
        billNumber: bill.billNumber,
        billDate: bill.billDate,
        dueDate: bill.dueDate,
        subtotalMinor: bill.subtotalMinor.toString(),
        vatMinor: bill.vatMinor.toString(),
        totalMinor: bill.totalMinor.toString(),
        paidMinor: bill.paidMinor.toString(),
        creditedMinor: bill.creditedMinor.toString(),
        openMinor: bill.openMinor.toString(),
        cancelled: bill.cancelled,
        overdue: bill.openMinor > 0n && bill.dueDate < ctx.businessDate,
        ageDays: daysBetween(bill.billDate, ctx.businessDate),
        note: bill.note,
        attachmentKey: bill.attachmentKey,
        lines: lines.filter(line => line.billId === bill.id).map(line => ({
          lineNo: line.lineNo,
          accountId: line.accountId,
          account: line.account,
          description: line.description,
          quantity: fromMilli(line.quantityMilli),
          unitPriceMinor: line.unitPriceMinor.toString(),
          amountMinor: line.amountMinor.toString(),
          vatMinor: line.vatMinor.toString(),
        })),
      })),
      payments: [...paymentViews.values()],
      credits: credits.map(c => ({ id: c.id, businessDate: c.businessDate, billNumber: numberOf.get(c.billId) ?? '', creditNumber: c.creditNumber, account: c.account, amountMinor: c.amountMinor.toString(), vatMinor: c.vatMinor.toString(), reason: c.reason })),
      spot: await spotExpenses(tx, ctx, row.id),
      options: await formOptions(tx, ctx),
    };
  });
}

async function spotExpenses(tx: DbExecutor, ctx: TenantContext, vendorId: string): Promise<VendorDetail['spot']> {
  const [spent] = await tx
    .select({
      count: sql<number>`count(*)::int`.mapWith(Number),
      totalMinor: sql<string>`coalesce(sum(${expense.totalMinor}), 0)::text`,
    })
    .from(expense)
    .leftJoin(expenseDecision, eq(expenseDecision.expenseId, expense.id))
    .where(and(
      eq(expense.orgId, ctx.orgId),
      eq(expense.propertyId, ctx.propertyId),
      eq(expense.vendorId, vendorId),
      sql`(${expense.journalEntryId} is not null or ${expenseDecision.approved})`,
      sql`not exists (select 1 from expense_reversal r where r.expense_id = ${expense.id})`,
    ));
  // One more than is shown, to know there are more
  const rows = await expenseViews(tx, ctx, eq(expense.vendorId, vendorId), true, SPOT_SHOWN + 1);
  return { rows: rows.slice(0, SPOT_SHOWN), more: rows.length > SPOT_SHOWN, count: spent?.count ?? 0, totalMinor: spent?.totalMinor ?? '0' };
}

export type VendorStatement = {
  hotel: { name: string; taxId: string | null; address: string | null };
  vendor: { name: string; taxId: string | null; address: string | null };
  asOf: string;
  bills: Array<{ billNumber: string; billDate: string; dueDate: string; totalMinor: string; paidMinor: string; creditedMinor: string; openMinor: string; overdue: boolean }>;
  aging: Aging;
};

/** What the hotel owes a vendor as of the business date, for the printed statement; null when there's no such vendor. */
export function getVendorStatement(ctx: TenantContext, id: string): Promise<VendorStatement | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.select().from(vendor).where(and(eq(vendor.orgId, ctx.orgId), eq(vendor.propertyId, ctx.propertyId), eq(vendor.id, id)));
    if (!row) {
      return null;
    }
    const [hotel] = await tx.select({ name: property.name, taxId: property.taxId, address: property.address }).from(property).where(and(eq(property.orgId, ctx.orgId), eq(property.id, ctx.propertyId)));
    const open = await billsOf(tx, ctx, row.id, { openOnly: true });
    const address = hotel?.address ? [hotel.address.line1, hotel.address.line2, hotel.address.city, hotel.address.district].filter(Boolean).join(', ') : '';
    return {
      hotel: { name: hotel?.name ?? '', taxId: hotel?.taxId ?? null, address: address || null },
      vendor: { name: row.name, taxId: row.taxId, address: row.address },
      asOf: ctx.businessDate,
      bills: open.map(bill => ({
        billNumber: bill.billNumber,
        billDate: bill.billDate,
        dueDate: bill.dueDate,
        totalMinor: bill.totalMinor.toString(),
        paidMinor: bill.paidMinor.toString(),
        creditedMinor: bill.creditedMinor.toString(),
        openMinor: bill.openMinor.toString(),
        overdue: bill.dueDate < ctx.businessDate,
      })),
      aging: asStrings(agingOf(byBillDate(open), ctx.businessDate)),
    };
  });
}

export type ExpenseStatus = 'recorded' | 'waiting' | 'approved' | 'rejected' | 'reversed';
export type ExpenseView = {
  id: string;
  businessDate: string;
  categoryId: string;
  category: string;
  categoryNe: string | null;
  totalMinor: string;
  vatMinor: string;
  method: 'cash' | 'bank' | 'other';
  /** What it was for; null on expenses recorded before it was asked. */
  description: string | null;
  /** The vendor's name, or what was typed. */
  payee: string | null;
  payeeTaxId: string | null;
  reference: string | null;
  note: string | null;
  receiptKey: string | null;
  recordedById: string;
  recordedBy: string;
  createdAt: string;
  status: ExpenseStatus;
  /** Why it was rejected or reversed. */
  reason: string | null;
};
export type ExpensesView = {
  date: string;
  /** The chosen day's expenses, newest first. */
  day: ExpenseView[];
  /** Every expense waiting for approval, oldest first, whatever its day. */
  waiting: ExpenseView[];
  categories: CategoryOption[];
  vendors: Array<{ id: string; name: string; vatRegistered: boolean; taxId: string | null }>;
  limitMinor: string;
  vatBps: number | null;
  /** Events an expense can belong to (Unit 15.6). */
  events: EventChoice[];
};

async function expenseViews(tx: DbExecutor, ctx: TenantContext, where: ReturnType<typeof and>, newestFirst: boolean, limit?: number): Promise<ExpenseView[]> {
  const rows = await tx
    .select({
      id: expense.id,
      businessDate: expense.businessDate,
      categoryId: expense.categoryId,
      category: expenseCategory.name,
      categoryNe: expenseCategory.nameNe,
      totalMinor: expense.totalMinor,
      vatMinor: expense.vatMinor,
      method: expense.method,
      description: expense.description,
      vendorName: vendor.name,
      payee: expense.payee,
      payeeTaxId: expense.payeeTaxId,
      reference: expense.reference,
      note: expense.note,
      receiptKey: expense.receiptKey,
      createdBy: expense.createdBy,
      recordedBy: sql<string | null>`coalesce(${orgMember.displayName}, ${orgMember.email})`,
      createdAt: expense.createdAt,
      needsApproval: expense.needsApproval,
      approved: expenseDecision.approved,
      decisionReason: expenseDecision.reason,
      reversalReason: expenseReversal.reason,
    })
    .from(expense)
    .innerJoin(expenseCategory, eq(expenseCategory.id, expense.categoryId))
    .leftJoin(vendor, eq(vendor.id, expense.vendorId))
    .leftJoin(orgMember, and(eq(orgMember.orgId, expense.orgId), eq(orgMember.userId, expense.createdBy)))
    .leftJoin(expenseDecision, eq(expenseDecision.expenseId, expense.id))
    .leftJoin(expenseReversal, eq(expenseReversal.expenseId, expense.id))
    .where(and(eq(expense.orgId, ctx.orgId), eq(expense.propertyId, ctx.propertyId), where))
    .orderBy(newestFirst ? desc(expense.createdAt) : asc(expense.createdAt))
    .limit(limit ?? Number.MAX_SAFE_INTEGER);
  return rows.map((r) => {
    const status: ExpenseStatus = r.reversalReason !== null
      ? 'reversed'
      : r.approved === false ? 'rejected' : r.approved === true ? 'approved' : r.needsApproval ? 'waiting' : 'recorded';
    return {
      id: r.id,
      businessDate: r.businessDate,
      categoryId: r.categoryId,
      category: r.category,
      categoryNe: r.categoryNe,
      totalMinor: r.totalMinor.toString(),
      vatMinor: r.vatMinor.toString(),
      method: r.method as ExpenseView['method'],
      description: r.description,
      payee: r.vendorName ?? r.payee,
      payeeTaxId: r.payeeTaxId,
      reference: r.reference,
      note: r.note,
      receiptKey: r.receiptKey,
      recordedById: r.createdBy,
      recordedBy: r.recordedBy ?? r.createdBy,
      createdAt: r.createdAt.toISOString(),
      status,
      reason: status === 'reversed' ? r.reversalReason : status === 'rejected' ? r.decisionReason : null,
    };
  });
}

/** Finance → Expenses (Unit 15.2): one business day's expenses, those waiting for approval, and the sheet's choices. */
export function getExpenses(ctx: TenantContext, date: string): Promise<ExpensesView> {
  return withTenant(ctx, async (tx) => {
    const vendors = await tx
      .select({ id: vendor.id, name: vendor.name, vatRegistered: vendor.vatRegistered, taxId: vendor.taxId })
      .from(vendor)
      .where(and(eq(vendor.orgId, ctx.orgId), eq(vendor.propertyId, ctx.propertyId), eq(vendor.isActive, true)))
      .orderBy(asc(vendor.name));
    return {
      date,
      day: await expenseViews(tx, ctx, eq(expense.businessDate, date), true),
      waiting: await expenseViews(tx, ctx, and(eq(expense.needsApproval, true), isNull(expenseDecision.expenseId)), false),
      categories: await categoriesOf(tx, ctx),
      vendors,
      limitMinor: (await approvalLimitOf(tx, ctx)).toString(),
      vatBps: purchaseVatBps(ctx.country),
      events: await eventChoices(tx, ctx),
    };
  });
}

export type ExpenseSettingsView = {
  categories: Array<{ id: string; name: string; nameNe: string | null; accountId: string; account: string; code: string; isActive: boolean }>;
  /** Active expense accounts a category can go to. */
  accounts: Array<{ id: string; code: string; name: string }>;
  limitMinor: string;
};

/** Settings → Accounting's expense categories and approval limit (Unit 15.2). */
export function getExpenseSettings(ctx: TenantContext): Promise<ExpenseSettingsView> {
  return withTenant(ctx, async (tx) => {
    const categories = await tx
      .select({ id: expenseCategory.id, name: expenseCategory.name, nameNe: expenseCategory.nameNe, accountId: expenseCategory.accountId, account: account.name, code: account.code, isActive: expenseCategory.isActive })
      .from(expenseCategory)
      .innerJoin(account, eq(account.id, expenseCategory.accountId))
      .where(and(eq(expenseCategory.orgId, ctx.orgId), eq(expenseCategory.propertyId, ctx.propertyId)))
      .orderBy(desc(expenseCategory.isActive), asc(expenseCategory.sortOrder), asc(expenseCategory.name));
    const accounts = await tx
      .select({ id: account.id, code: account.code, name: account.name })
      .from(account)
      .where(and(eq(account.orgId, ctx.orgId), eq(account.propertyId, ctx.propertyId), eq(account.type, 'expense'), eq(account.isActive, true)))
      .orderBy(asc(account.code));
    return { categories, accounts, limitMinor: (await approvalLimitOf(tx, ctx)).toString() };
  });
}

export type CashCountView = {
  id: string;
  businessDate: string;
  opening: boolean;
  openingMinor: string;
  inMinor: string;
  outMinor: string;
  bankedMinor: string;
  expectedMinor: string;
  countedMinor: string;
  differenceMinor: string;
  reason: string | null;
  countedBy: string;
  countedAt: string;
};

type CashTransferView = {
  id: string;
  direction: 'deposit' | 'withdrawal';
  amountMinor: string;
  reference: string | null;
  note: string | null;
  businessDate: string;
  createdBy: string;
  createdAt: string;
};

/** Finance → Cash (Unit 15.3): what the drawer should hold and why, today's count, and the recent history. */
export type CashView = {
  businessDate: string;
  /** The last count, the moment the parts below are counted from; null before the first (opening) count. */
  last: { businessDate: string; countedMinor: string; countedAt: string } | null;
  parts: Record<'guestPaymentsMinor' | 'companyPaymentsMinor' | 'expensesReversedMinor' | 'refundsMinor' | 'expensesMinor' | 'vendorPaymentsMinor' | 'depositsMinor' | 'withdrawalsMinor', string>;
  openingMinor: string;
  inMinor: string;
  outMinor: string;
  bankedMinor: string;
  expectedMinor: string;
  /** Today's count, once made. */
  today: CashCountView | null;
  /** The market's notes, largest first, in minor units; empty: counted as a total. */
  notes: number[];
  counts: CashCountView[];
  transfers: CashTransferView[];
};

export function getCash(ctx: TenantContext): Promise<CashView> {
  return withTenant(ctx, async (tx) => {
    const position = await cashPosition(tx, ctx);
    const who = sql<string>`coalesce(${orgMember.displayName}, ${orgMember.email})`;
    const counts = await tx
      .select({ row: cashCount, who })
      .from(cashCount)
      .leftJoin(orgMember, and(eq(orgMember.orgId, cashCount.orgId), eq(orgMember.userId, cashCount.countedBy)))
      .where(and(eq(cashCount.orgId, ctx.orgId), eq(cashCount.propertyId, ctx.propertyId)))
      .orderBy(desc(cashCount.countedAt))
      .limit(14);
    const transfers = await tx
      .select({ row: cashTransfer, who })
      .from(cashTransfer)
      .leftJoin(orgMember, and(eq(orgMember.orgId, cashTransfer.orgId), eq(orgMember.userId, cashTransfer.createdBy)))
      .where(and(eq(cashTransfer.orgId, ctx.orgId), eq(cashTransfer.propertyId, ctx.propertyId)))
      .orderBy(desc(cashTransfer.createdAt))
      .limit(20);
    const countViews = counts.map(({ row, who }): CashCountView => ({
      id: row.id,
      businessDate: row.businessDate,
      opening: row.previousCountId === null,
      openingMinor: row.openingMinor.toString(),
      inMinor: row.cashInMinor.toString(),
      outMinor: row.cashOutMinor.toString(),
      bankedMinor: row.bankedMinor.toString(),
      expectedMinor: row.expectedMinor.toString(),
      countedMinor: row.countedMinor.toString(),
      differenceMinor: row.differenceMinor.toString(),
      reason: row.reason,
      countedBy: who ?? row.countedBy,
      countedAt: row.countedAt.toISOString(),
    }));
    const text = (v: bigint) => v.toString();
    return {
      businessDate: ctx.businessDate,
      last: position.last ? { businessDate: position.last.businessDate, countedMinor: text(position.last.countedMinor), countedAt: position.last.at.toISOString() } : null,
      parts: Object.fromEntries(Object.entries(position.parts).map(([k, v]) => [k, text(v)])) as CashView['parts'],
      openingMinor: text(position.openingMinor),
      inMinor: text(position.inMinor),
      outMinor: text(position.outMinor),
      bankedMinor: text(position.bankedMinor),
      expectedMinor: text(position.expectedMinor),
      today: countViews.find(c => c.businessDate === ctx.businessDate) ?? null,
      notes: [...cashNotesOf(ctx.country)],
      counts: countViews,
      transfers: transfers.map(({ row, who }) => ({
        id: row.id,
        direction: row.direction,
        amountMinor: text(row.amountMinor),
        reference: row.reference,
        note: row.note,
        businessDate: row.businessDate,
        createdBy: who ?? row.createdBy,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  });
}
