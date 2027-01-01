import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import type { AgingBucket } from '@/utils/aging';
import { and, asc, desc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { purchaseVatBps } from '@/features/accounting';
import { account, property, tdsType } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { agingOf } from '@/utils/aging';
import { daysBetween } from '@/utils/BusinessDate';
import { fromMilli } from './bills';
import { apAllocation, purchaseBillLine, vendor, vendorCredit, vendorPayment } from './schema';
import { PAYABLES_ACCOUNT_CODES } from './service/accounts';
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
type TdsTypeOption = { id: string; name: string; rateBps: number };
export type BillFormOptions = {
  accounts: LineAccountOption[];
  /** The market's purchase VAT rate, for the suggestion; null where rates vary. */
  vatBps: number | null;
  tdsTypes: TdsTypeOption[];
};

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
  return { accounts, vatBps: purchaseVatBps(ctx.country), tdsTypes: tds };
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
  options: BillFormOptions;
};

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
      options: await formOptions(tx, ctx),
    };
  });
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
