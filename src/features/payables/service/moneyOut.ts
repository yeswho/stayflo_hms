import type { DbExecutor } from '@/server/db';
import { sql } from 'drizzle-orm';
import 'server-only';

// A business day's money out (Unit 15.3, FR-28.3), for the night audit's statistics and its report.
// Expenses count on the day they were journaled (recorded, or approved) less those reversed that day;
// bills on the day they were recorded, less credit notes and cancellations recorded that day.

type Scope = { orgId: string; propertyId: string };

type MoneyOut = {
  /** Expenses with their VAT, and before it. */
  expensesMinor: bigint;
  expensesNetMinor: bigint;
  /** Purchase bills with their VAT, and before it. */
  billsMinor: bigint;
  billsNetMinor: bigint;
  /** Vendor payments by method: the amount settled and the TDS withheld from it. */
  vendorPayments: { method: string; payments: number; amountMinor: bigint; tdsMinor: bigint }[];
};

export async function moneyOutOn(tx: DbExecutor, scope: Scope, date: string): Promise<MoneyOut> {
  const own = (alias: string) => sql`${sql.raw(alias)}.org_id = ${scope.orgId} and ${sql.raw(alias)}.property_id = ${scope.propertyId}`;
  const totals = await tx.execute(sql`
    select
      (select coalesce(sum(e.total_minor), 0) from expense e where ${own('e')} and e.journal_entry_id is not null and e.business_date = ${date})
      + (select coalesce(sum(e.total_minor), 0) from expense e join expense_decision d on d.expense_id = e.id where ${own('e')} and d.approved and d.business_date = ${date})
      - (select coalesce(sum(e.total_minor), 0) from expense e join expense_reversal r on r.expense_id = e.id where ${own('e')} and r.business_date = ${date}) as expenses,
      (select coalesce(sum(e.vat_minor), 0) from expense e where ${own('e')} and e.journal_entry_id is not null and e.business_date = ${date})
      + (select coalesce(sum(e.vat_minor), 0) from expense e join expense_decision d on d.expense_id = e.id where ${own('e')} and d.approved and d.business_date = ${date})
      - (select coalesce(sum(e.vat_minor), 0) from expense e join expense_reversal r on r.expense_id = e.id where ${own('e')} and r.business_date = ${date}) as expenses_vat,
      (select coalesce(sum(b.total_minor), 0) from purchase_bill b where ${own('b')} and b.business_date = ${date})
      - (select coalesce(sum(c.amount_minor + c.vat_minor), 0) from vendor_credit c where ${own('c')} and c.business_date = ${date})
      - (select coalesce(sum(b.total_minor), 0) from bill_cancellation x join purchase_bill b on b.id = x.bill_id where ${own('x')} and x.business_date = ${date}) as bills,
      (select coalesce(sum(b.vat_minor), 0) from purchase_bill b where ${own('b')} and b.business_date = ${date})
      - (select coalesce(sum(c.vat_minor), 0) from vendor_credit c where ${own('c')} and c.business_date = ${date})
      - (select coalesce(sum(b.vat_minor), 0) from bill_cancellation x join purchase_bill b on b.id = x.bill_id where ${own('x')} and x.business_date = ${date}) as bills_vat
  `);
  const [row] = (totals as unknown as { rows: Record<'expenses' | 'expenses_vat' | 'bills' | 'bills_vat', string | number>[] }).rows;
  const paid = await tx.execute(sql`
    select p.method::text as method, count(*)::int as payments, sum(p.amount_minor)::text as amount, sum(p.tds_minor)::text as tds
    from vendor_payment p
    where ${own('p')} and p.business_date = ${date}
    group by p.method
    order by p.method
  `);
  const expensesMinor = BigInt(row!.expenses);
  const billsMinor = BigInt(row!.bills);
  return {
    expensesMinor,
    expensesNetMinor: expensesMinor - BigInt(row!.expenses_vat),
    billsMinor,
    billsNetMinor: billsMinor - BigInt(row!.bills_vat),
    vendorPayments: (paid as unknown as { rows: { method: string; payments: number; amount: string; tds: string }[] }).rows.map(r => ({ method: r.method, payments: Number(r.payments), amountMinor: BigInt(r.amount), tdsMinor: BigInt(r.tds) })),
  };
}
