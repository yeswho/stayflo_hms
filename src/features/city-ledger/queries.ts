import type { TenantContext } from '@/server/tenant';
import type { AgingBucket } from '@/utils/aging';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { account, folio, reservation } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { agingOf } from '@/utils/aging';
import { daysBetween } from '@/utils/BusinessDate';
import { arAllocation, arPayment, arWriteOff, companyAccount } from './schema';
import { balancesByAccount, itemsOf } from './service/ledger';
import { loadStatement } from './service/statement';
import 'server-only';

// City ledger reads (Unit 11.3). Money crosses to the page as minor units in strings (bigint isn't JSON).

type Aging = Record<AgingBucket | 'total', string>;
const asStrings = (aging: ReturnType<typeof agingOf>): Aging => ({
  days_0_30: aging.days_0_30.toString(),
  days_31_60: aging.days_31_60.toString(),
  days_61_90: aging.days_61_90.toString(),
  days_90_plus: aging.days_90_plus.toString(),
  total: aging.total.toString(),
});

export type CompanyAccountRow = {
  id: string;
  kind: 'company' | 'ota' | 'agency';
  name: string;
  taxId: string | null;
  email: string | null;
  address: string | null;
  contactName: string | null;
  creditLimitMinor: string | null;
  paymentTermsDays: number;
  isActive: boolean;
  /** An agency's commission on room revenue before tax (Unit 12.2); 0 for anyone else. */
  commissionBps: number;
  balanceMinor: string;
  /** What is past its due date today. */
  overdueMinor: string;
};

/** Every company account of the property, what each owes now and how much of it is overdue. */
export function getCompanyAccounts(ctx: TenantContext): Promise<{ accounts: CompanyAccountRow[]; aging: Aging }> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select()
      .from(companyAccount)
      .where(and(eq(companyAccount.orgId, ctx.orgId), eq(companyAccount.propertyId, ctx.propertyId)))
      .orderBy(desc(companyAccount.isActive), asc(companyAccount.name));
    const balances = await balancesByAccount(tx, ctx, rows.map(r => r.id));
    const all: Array<{ businessDate: string; openMinor: bigint }> = [];
    const accounts: CompanyAccountRow[] = [];
    for (const row of rows) {
      const balance = balances.get(row.id) ?? 0n;
      let overdue = 0n;
      if (balance !== 0n) {
        const open = await itemsOf(tx, ctx, row.id, { openOnly: true });
        all.push(...open);
        overdue = open.filter(item => item.dueDate < ctx.businessDate).reduce((sum, item) => sum + item.openMinor, 0n);
      }
      accounts.push({
        id: row.id,
        kind: row.kind,
        name: row.name,
        taxId: row.taxId,
        email: row.email,
        address: row.address,
        contactName: row.contactName,
        creditLimitMinor: row.creditLimitMinor?.toString() ?? null,
        paymentTermsDays: row.paymentTermsDays,
        isActive: row.isActive,
        commissionBps: row.commissionBps,
        balanceMinor: balance.toString(),
        overdueMinor: overdue.toString(),
      });
    }
    return { accounts, aging: asStrings(agingOf(all, ctx.businessDate)) };
  });
}

export type OpenItemView = { id: string; businessDate: string; dueDate: string; description: string; amountMinor: string; openMinor: string; creditMinor: string; ageDays: number; overdue: boolean; folio: { id: string; reservationId: string | null; confirmationNo: string | null } };
type ArPaymentView = { id: string; businessDate: string; method: 'cash' | 'card_terminal' | 'bank' | 'khalti' | 'fonepay' | 'other' | 'stripe' | 'razorpay'; reference: string | null; amountMinor: string; items: number };
type WriteOffView = { id: string; businessDate: string; account: string; amountMinor: string; reason: string };
export type CompanyAccountDetail = {
  account: CompanyAccountRow;
  aging: Aging;
  items: OpenItemView[];
  payments: ArPaymentView[];
  writeOffs: WriteOffView[];
  /** Active expense accounts a write-off can go to. */
  expenseAccounts: Array<{ id: string; code: string; name: string }>;
};

/** One company account: its open items oldest first, its payments and write-offs newest first. */
export function getCompanyAccount(ctx: TenantContext, id: string): Promise<CompanyAccountDetail | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select()
      .from(companyAccount)
      .where(and(eq(companyAccount.orgId, ctx.orgId), eq(companyAccount.propertyId, ctx.propertyId), eq(companyAccount.id, id)));
    if (!row) {
      return null;
    }
    const open = await itemsOf(tx, ctx, row.id, { openOnly: true });
    const folios = open.length === 0
      ? []
      : await tx
          .select({ id: folio.id, reservationId: folio.reservationId, confirmationNo: reservation.confirmationNo })
          .from(folio)
          .leftJoin(reservation, eq(reservation.id, folio.reservationId))
          .where(and(eq(folio.orgId, ctx.orgId), inArray(folio.id, [...new Set(open.map(item => item.folioId))])));
    const byFolio = new Map(folios.map(f => [f.id, f]));
    const payments = await tx
      .select({ payment: arPayment, items: arAllocation.itemId })
      .from(arPayment)
      .leftJoin(arAllocation, eq(arAllocation.paymentId, arPayment.id))
      .where(and(eq(arPayment.orgId, ctx.orgId), eq(arPayment.propertyId, ctx.propertyId), eq(arPayment.companyAccountId, row.id)))
      .orderBy(desc(arPayment.businessDate), desc(arPayment.createdAt));
    const paymentViews = new Map<string, ArPaymentView>();
    for (const { payment } of payments) {
      const view = paymentViews.get(payment.id) ?? { id: payment.id, businessDate: payment.businessDate, method: payment.method, reference: payment.reference, amountMinor: payment.amountMinor.toString(), items: 0 };
      view.items++;
      paymentViews.set(payment.id, view);
    }
    const itemIds = (await itemsOf(tx, ctx, row.id)).map(item => item.id);
    const writeOffs = itemIds.length === 0
      ? []
      : await tx
          .select({ id: arWriteOff.id, businessDate: arWriteOff.businessDate, account: account.name, amountMinor: arWriteOff.amountMinor, reason: arWriteOff.reason })
          .from(arWriteOff)
          .innerJoin(account, eq(account.id, arWriteOff.accountId))
          .where(and(eq(arWriteOff.orgId, ctx.orgId), inArray(arWriteOff.itemId, itemIds)))
          .orderBy(desc(arWriteOff.businessDate), desc(arWriteOff.createdAt));
    const expenseAccounts = await tx
      .select({ id: account.id, code: account.code, name: account.name })
      .from(account)
      .where(and(eq(account.orgId, ctx.orgId), eq(account.propertyId, ctx.propertyId), eq(account.type, 'expense'), eq(account.isActive, true)))
      .orderBy(asc(account.code));
    const balance = open.reduce((sum, item) => sum + item.openMinor, 0n);
    const overdue = open.filter(item => item.dueDate < ctx.businessDate).reduce((sum, item) => sum + item.openMinor, 0n);
    return {
      account: {
        id: row.id,
        kind: row.kind,
        name: row.name,
        taxId: row.taxId,
        email: row.email,
        address: row.address,
        contactName: row.contactName,
        creditLimitMinor: row.creditLimitMinor?.toString() ?? null,
        paymentTermsDays: row.paymentTermsDays,
        isActive: row.isActive,
        commissionBps: row.commissionBps,
        balanceMinor: balance.toString(),
        overdueMinor: overdue.toString(),
      },
      aging: asStrings(agingOf(open, ctx.businessDate)),
      items: open.map((item) => {
        const f = byFolio.get(item.folioId);
        return {
          id: item.id,
          businessDate: item.businessDate,
          dueDate: item.dueDate,
          description: item.description,
          amountMinor: item.amountMinor.toString(),
          openMinor: item.openMinor.toString(),
          creditMinor: item.creditMinor.toString(),
          ageDays: daysBetween(item.businessDate, ctx.businessDate),
          overdue: item.dueDate < ctx.businessDate,
          folio: { id: item.folioId, reservationId: f?.reservationId ?? null, confirmationNo: f?.confirmationNo ?? null },
        };
      }),
      payments: [...paymentViews.values()],
      writeOffs: writeOffs.map(w => ({ ...w, amountMinor: w.amountMinor.toString() })),
      expenseAccounts,
    };
  });
}

export type WindowBilling = { folioId: string; windowNo: number; payeeName: string; balanceMinor: string; companyAccountId: string | null; companyName: string | null };
export type BillingOptions = { windows: WindowBilling[]; accounts: Array<{ id: string; name: string; kind: 'company' | 'ota' | 'agency' }> };

/** Which account each window is billed to, and the active accounts a window can be billed to. */
export function getBillingOptions(ctx: TenantContext, windows: ReadonlyArray<{ id: string; windowNo: number; payeeName: string; balanceMinor: string }>): Promise<BillingOptions> {
  return withTenant(ctx, async (tx) => {
    const linked = windows.length === 0
      ? []
      : await tx
          .select({ id: folio.id, companyAccountId: folio.companyAccountId, name: companyAccount.name })
          .from(folio)
          .leftJoin(companyAccount, eq(companyAccount.id, folio.companyAccountId))
          .where(and(eq(folio.orgId, ctx.orgId), eq(folio.propertyId, ctx.propertyId), inArray(folio.id, windows.map(w => w.id))));
    const byId = new Map(linked.map(l => [l.id, l]));
    const accounts = await tx
      .select({ id: companyAccount.id, name: companyAccount.name, kind: companyAccount.kind })
      .from(companyAccount)
      .where(and(eq(companyAccount.orgId, ctx.orgId), eq(companyAccount.propertyId, ctx.propertyId), eq(companyAccount.isActive, true)))
      .orderBy(asc(companyAccount.name));
    return {
      windows: windows.map(w => ({ folioId: w.id, windowNo: w.windowNo, payeeName: w.payeeName, balanceMinor: w.balanceMinor, companyAccountId: byId.get(w.id)?.companyAccountId ?? null, companyName: byId.get(w.id)?.name ?? null })),
      accounts,
    };
  });
}

/** What a statement shows as of the business date, for the print view; null when there's no such account. */
export function getStatementDocument(ctx: TenantContext, id: string) {
  return withTenant(ctx, tx => loadStatement(tx, ctx, id, ctx.businessDate));
}
