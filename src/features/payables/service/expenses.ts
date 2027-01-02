import type { DecideExpenseData, PayablesSettingsData, RecordExpenseData, ReverseExpenseData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, sql } from 'drizzle-orm';
import { defaultExpenseApprovalLimit, postJournalEntry, purchaseVatBps } from '@/features/accounting';
import { expenseCategory, journalLine } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { can } from '@/server/rbac';
import { isOwnKey } from '@/server/storage';
import { checkTaxId } from '@/server/taxId';
import { minorDigits, toDecimalString, toMinor } from '@/utils/money';
import { reversed, vatProblem } from '../bills';
import { expense, expenseDecision, expenseReversal, payablesSetting, vendor } from '../schema';
import { checkEvent, lineAccount, methodAccount, payablesAccounts } from './accounts';
import 'server-only';

// Quick expenses (Unit 15.2, FR-28.2, ADR-043): money spent on the spot. Up to the property's approval limit,
// or recorded by someone who may approve, an expense is journaled at once on the business date (source
// `expense`): Dr the category's account the amount before VAT and Input VAT the VAT, Cr the method's account
// the total. Above the limit it waits, unjournaled, until an approver approves (journaled then, on that day)
// or rejects it. Nothing is edited: a journaled expense is undone by a reversal of its entry.
//
// Expense rows can't be locked (the app may only read and insert them), so a second decision or reversal is
// stopped by the one-per-expense primary key of `expense_decision` and `expense_reversal`: the loser's insert
// does nothing and its transaction, journal entry included, rolls back.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };
type Journaled = { accountId: string; totalMinor: bigint; vatMinor: bigint; method: string };

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' | 'FORBIDDEN' = 'VALIDATION_ERROR') =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason] } });

function minorOf(amount: string, currency: string, name: string) {
  try {
    return toMinor(amount, currency);
  } catch {
    throw field(name, 'decimals', `${currency} has ${minorDigits(currency)} decimal places.`);
  }
}

/** The property's approval limit in minor units: its own, or its market's default. */
export async function approvalLimitOf(tx: DbExecutor, scope: Scope & { country: string }): Promise<bigint> {
  const [row] = await tx
    .select({ limit: payablesSetting.expenseApprovalLimitMinor })
    .from(payablesSetting)
    .where(and(eq(payablesSetting.orgId, scope.orgId), eq(payablesSetting.propertyId, scope.propertyId)));
  return row?.limit ?? defaultExpenseApprovalLimit(scope.country);
}

/** Dr the category's account and Input VAT, Cr the method's account: the entry an expense is journaled with. */
async function journalExpense(tx: DbExecutor, ctx: TenantContext, row: Journaled, memo: string) {
  const credit = await methodAccount(tx, ctx, row.method as 'cash' | 'bank' | 'other');
  const lines = [{ accountId: row.accountId, debitMinor: row.totalMinor - row.vatMinor, creditMinor: 0n }];
  if (row.vatMinor > 0n) {
    const { inputTax } = await payablesAccounts(tx, ctx);
    lines.push({ accountId: inputTax, debitMinor: row.vatMinor, creditMinor: 0n });
  }
  lines.push({ accountId: credit, debitMinor: 0n, creditMinor: row.totalMinor });
  return postJournalEntry(tx, ctx, { businessDate: ctx.businessDate, source: 'expense', memo, createdBy: ctx.userId, lines });
}

const memoOf = (category: string, payee: string | null, description: string | null) => ['Expense', description, category, payee].filter(Boolean).join(' · ');

/**
 * Records money spent (FR-28.2). Checks the category (active, on an expense account), the vendor or typed
 * payee, the VAT (only with a tax ID: a VAT-registered vendor or the payee's PAN, near the market's rate) and
 * the receipt's storage key. Journaled at once up to the limit or for an approver; otherwise it waits.
 */
export async function recordExpense(ctx: TenantContext, tx: DbExecutor, input: RecordExpenseData, audit: Audit) {
  const [category] = await tx
    .select({ id: expenseCategory.id, name: expenseCategory.name, accountId: expenseCategory.accountId, isActive: expenseCategory.isActive })
    .from(expenseCategory)
    .where(and(eq(expenseCategory.orgId, ctx.orgId), eq(expenseCategory.propertyId, ctx.propertyId), eq(expenseCategory.id, input.categoryId)));
  if (!category || !category.isActive) {
    throw field('categoryId', 'not_found', 'Choose an active category.');
  }
  await lineAccount(tx, ctx, category.accountId, 'categoryId');
  if (input.method === 'bank' && !input.reference) {
    throw field('reference', 'required', 'Enter the bank transfer or cheque reference.');
  }
  const totalMinor = minorOf(input.total, ctx.currency, 'total');
  const vatMinor = minorOf(input.vat, ctx.currency, 'vat');
  if (vatMinor >= totalMinor) {
    throw field('vat', 'over_amount', 'The VAT must be less than the total.');
  }
  let payee = input.payee;
  let vatRegistered = input.payeeTaxId !== null;
  if (input.vendorId) {
    const [seller] = await tx
      .select({ name: vendor.name, isActive: vendor.isActive, vatRegistered: vendor.vatRegistered, taxId: vendor.taxId })
      .from(vendor)
      .where(and(eq(vendor.orgId, ctx.orgId), eq(vendor.propertyId, ctx.propertyId), eq(vendor.id, input.vendorId)));
    if (!seller || !seller.isActive) {
      throw field('vendorId', 'not_found', 'Choose an active vendor, or type who was paid.');
    }
    payee = null;
    vatRegistered = seller.vatRegistered && seller.taxId !== null;
  } else {
    checkTaxId(ctx.country, 'payeeTaxId', input.payeeTaxId);
  }
  if (vatMinor > 0n && !vatRegistered) {
    throw field(input.vendorId ? 'vat' : 'payeeTaxId', input.vendorId ? 'not_registered' : 'required_for_vat', 'VAT can be claimed only on a bill with the payee\'s tax ID.');
  }
  const problem = vatProblem({ amountMinor: totalMinor - vatMinor, vatMinor }, { vatRegistered: true, vatBps: purchaseVatBps(ctx.country), currency: ctx.currency });
  if (problem) {
    throw field('vat', problem, 'That isn\'t the VAT rate on this amount.');
  }
  if (input.receiptKey && !isOwnKey(ctx, 'receipt', input.receiptKey)) {
    throw field('receiptKey', 'invalid', 'The receipt photo didn\'t upload to this property.');
  }
  await checkEvent(tx, ctx, input.eventId, 'eventId');
  const limit = await approvalLimitOf(tx, ctx);
  const needsApproval = totalMinor > limit && !can(ctx, 'expense.approve');
  const values = {
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    categoryId: category.id,
    accountId: category.accountId,
    totalMinor,
    vatMinor,
    currency: ctx.currency,
    method: input.method,
    description: input.description,
    vendorId: input.vendorId,
    payee,
    payeeTaxId: input.vendorId ? null : input.payeeTaxId,
    reference: input.reference,
    note: input.note,
    receiptKey: input.receiptKey,
    eventId: input.eventId,
    businessDate: ctx.businessDate,
    needsApproval,
    createdBy: ctx.userId,
  };
  const journalEntryId = needsApproval ? null : await journalExpense(tx, ctx, values, memoOf(category.name, payee, input.description));
  const [row] = await tx.insert(expense).values({ ...values, journalEntryId }).returning({ id: expense.id });
  await audit({
    action: 'expense.record',
    entityType: 'expense',
    entityId: row!.id,
    after: { description: input.description, category: category.name, total: toDecimalString(totalMinor, ctx.currency), vat: toDecimalString(vatMinor, ctx.currency), method: input.method, vendorId: input.vendorId, payee, needsApproval },
  });
  return { id: row!.id, totalMinor: totalMinor.toString(), needsApproval };
}

async function expenseOf(tx: DbExecutor, scope: Scope, id: string) {
  const [row] = await tx.select().from(expense).where(and(eq(expense.orgId, scope.orgId), eq(expense.propertyId, scope.propertyId), eq(expense.id, id)));
  if (!row) {
    throw field('expenseId', 'not_found', 'There is no such expense at this property.', 'NOT_FOUND');
  }
  return row;
}

async function categoryName(tx: DbExecutor, id: string) {
  const [row] = await tx.select({ name: expenseCategory.name }).from(expenseCategory).where(eq(expenseCategory.id, id));
  return row?.name ?? '';
}

/** Approves a waiting expense (journaled now, on the business date) or rejects it with a reason. Once. */
export async function decideExpense(ctx: TenantContext, tx: DbExecutor, input: DecideExpenseData, audit: Audit) {
  const row = await expenseOf(tx, ctx, input.expenseId);
  if (!row.needsApproval) {
    throw field('expenseId', 'not_waiting', 'This expense doesn\'t need approval.', 'CONFLICT');
  }
  const journalEntryId = input.approved ? await journalExpense(tx, ctx, row, `${memoOf(await categoryName(tx, row.categoryId), row.payee, row.description)} (approved)`) : null;
  const [decided] = await tx
    .insert(expenseDecision)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, expenseId: row.id, approved: input.approved, reason: input.reason, businessDate: ctx.businessDate, journalEntryId, decidedBy: ctx.userId })
    .onConflictDoNothing()
    .returning({ expenseId: expenseDecision.expenseId });
  if (!decided) {
    throw field('expenseId', 'decided', 'Someone has already approved or rejected this expense.', 'CONFLICT');
  }
  await audit({ action: 'expense.decide', entityType: 'expense', entityId: row.id, after: { approved: input.approved, reason: input.reason, total: toDecimalString(row.totalMinor, ctx.currency) } });
  return { id: row.id, approved: input.approved };
}

/**
 * Undoes a journaled expense with a reason: the entry that journaled it is reversed on the business date.
 * An approver may reverse any; whoever recorded one may reverse it on the same business date (a typo at the
 * desk), otherwise FORBIDDEN.
 */
export async function reverseExpense(ctx: TenantContext, tx: DbExecutor, input: ReverseExpenseData, audit: Audit) {
  const row = await expenseOf(tx, ctx, input.expenseId);
  if (!can(ctx, 'expense.approve') && (row.createdBy !== ctx.userId || row.businessDate !== ctx.businessDate)) {
    throw field('expenseId', 'not_yours', 'Only a manager can reverse this expense.', 'FORBIDDEN');
  }
  let original = row.journalEntryId;
  if (!original) {
    const [decision] = await tx.select({ journalEntryId: expenseDecision.journalEntryId }).from(expenseDecision).where(eq(expenseDecision.expenseId, row.id));
    original = decision?.journalEntryId ?? null;
  }
  if (!original) {
    throw field('expenseId', 'not_journaled', 'Only a recorded or approved expense can be reversed.', 'CONFLICT');
  }
  const lines = await tx
    .select({ accountId: journalLine.accountId, debitMinor: journalLine.debitMinor, creditMinor: journalLine.creditMinor })
    .from(journalLine)
    .where(and(eq(journalLine.orgId, ctx.orgId), eq(journalLine.entryId, original)))
    .orderBy(asc(journalLine.id));
  const journalEntryId = await postJournalEntry(tx, ctx, {
    businessDate: ctx.businessDate,
    source: 'expense',
    memo: `${memoOf(await categoryName(tx, row.categoryId), row.payee, row.description)} reversed`,
    createdBy: ctx.userId,
    reversesEntryId: original,
    lines: reversed(lines),
  });
  const [done] = await tx
    .insert(expenseReversal)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, expenseId: row.id, reason: input.reason, businessDate: ctx.businessDate, journalEntryId, createdBy: ctx.userId })
    .onConflictDoNothing()
    .returning({ expenseId: expenseReversal.expenseId });
  if (!done) {
    throw field('expenseId', 'reversed', 'This expense is already reversed.', 'CONFLICT');
  }
  await audit({ action: 'expense.reverse', entityType: 'expense', entityId: row.id, after: { reason: input.reason, total: toDecimalString(row.totalMinor, ctx.currency) } });
  return { id: row.id };
}

/** Sets the property's approval limit. */
export async function updatePayablesSettings(ctx: TenantContext, tx: DbExecutor, input: PayablesSettingsData, audit: Audit) {
  const before = await approvalLimitOf(tx, ctx);
  const limit = minorOf(input.approvalLimit, ctx.currency, 'approvalLimit');
  await tx
    .insert(payablesSetting)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, expenseApprovalLimitMinor: limit })
    .onConflictDoUpdate({ target: payablesSetting.propertyId, set: { expenseApprovalLimitMinor: limit } });
  await audit({
    action: 'payables.settings.update',
    entityType: 'property',
    entityId: ctx.propertyId,
    before: { approvalLimit: toDecimalString(before, ctx.currency) },
    after: { approvalLimit: toDecimalString(limit, ctx.currency) },
  });
  return { propertyId: ctx.propertyId };
}

type ExpenseTotals = { category: string; code: string; expenses: number; netMinor: bigint; vatMinor: bigint };

/**
 * Journaled expenses by category over a range (report `expenses`): each counted on the day it was journaled
 * (recorded, or approved), and each reversal taken off on its own day, so a closed period doesn't change.
 */
export async function expensesBetween(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<ExpenseTotals[]> {
  const result = await tx.execute(sql`
    with moves as (
      select e.category_id, e.account_id, 1 as n, e.total_minor - e.vat_minor as net, e.vat_minor as vat
      from expense e
      where e.org_id = ${scope.orgId} and e.property_id = ${scope.propertyId}
        and e.journal_entry_id is not null and e.business_date between ${from} and ${to}
      union all
      select e.category_id, e.account_id, 1, e.total_minor - e.vat_minor, e.vat_minor
      from expense e join expense_decision d on d.expense_id = e.id
      where e.org_id = ${scope.orgId} and e.property_id = ${scope.propertyId}
        and d.approved and d.business_date between ${from} and ${to}
      union all
      select e.category_id, e.account_id, -1, -(e.total_minor - e.vat_minor), -e.vat_minor
      from expense e join expense_reversal r on r.expense_id = e.id
      where e.org_id = ${scope.orgId} and e.property_id = ${scope.propertyId}
        and r.business_date between ${from} and ${to}
    )
    select c.name as category, a.code, sum(m.n)::int as expenses, sum(m.net)::text as net, sum(m.vat)::text as vat
    from moves m
    join expense_category c on c.id = m.category_id
    join account a on a.id = m.account_id
    group by c.name, c.sort_order, a.code
    having sum(m.net) <> 0 or sum(m.vat) <> 0
    order by c.sort_order, c.name, a.code
  `);
  const rows = (result as unknown as { rows: { category: string; code: string; expenses: number; net: string; vat: string }[] }).rows;
  return rows.map(r => ({ category: r.category, code: r.code, expenses: Number(r.expenses), netMinor: BigInt(r.net), vatMinor: BigInt(r.vat) }));
}

/** Expenses still waiting for approval, oldest first, whatever their day (Unit 15.3: a night audit pre-check). */
export async function waitingExpenses(tx: DbExecutor, scope: Scope) {
  const result = await tx.execute(sql`
    select e.id, e.description, coalesce(e.payee, v.name) as payee, c.name as category, e.total_minor::text as total, e.business_date::text as business_date
    from expense e
    join expense_category c on c.id = e.category_id
    left join vendor v on v.id = e.vendor_id
    where e.org_id = ${scope.orgId} and e.property_id = ${scope.propertyId} and e.needs_approval
      and not exists (select 1 from expense_decision d where d.expense_id = e.id)
    order by e.created_at
  `);
  return (result as unknown as { rows: { id: string; description: string | null; payee: string | null; category: string; total: string; business_date: string }[] }).rows.map(r => ({ id: r.id, description: r.description, payee: r.payee, category: r.category, totalMinor: r.total, businessDate: r.business_date }));
}
