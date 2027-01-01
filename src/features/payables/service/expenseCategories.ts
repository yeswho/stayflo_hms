import type { SaveExpenseCategoryData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, ne, sql } from 'drizzle-orm';
import { account, expenseCategory } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import 'server-only';

// Expense categories (Unit 15.2, FR-28.2): what the desk picks when it spends, each journaled to one expense
// account. The table is chart data in the accounting schema, seeded with the chart; created, renamed, moved to another account and switched off by
// `accounting.manage`. Never deleted: expenses keep pointing at them.

type Audit = (entry: AuditEntry) => Promise<void>;

const invalid = (field: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION_ERROR') =>
  new DomainError(code, message, { fieldErrors: { [field]: [reason] } });

export async function saveExpenseCategory(ctx: TenantContext, tx: DbExecutor, input: SaveExpenseCategoryData, audit: Audit) {
  const [target] = await tx
    .select({ type: account.type, isActive: account.isActive })
    .from(account)
    .where(and(eq(account.orgId, ctx.orgId), eq(account.propertyId, ctx.propertyId), eq(account.id, input.accountId)));
  if (!target || target.type !== 'expense' || !target.isActive) {
    throw invalid('accountId', 'not_an_expense_account', 'Choose an active expense account.');
  }
  const [taken] = await tx
    .select({ id: expenseCategory.id })
    .from(expenseCategory)
    .where(and(
      eq(expenseCategory.orgId, ctx.orgId),
      eq(expenseCategory.propertyId, ctx.propertyId),
      sql`lower(${expenseCategory.name}) = lower(${input.name})`,
      input.id ? ne(expenseCategory.id, input.id) : undefined,
    ));
  if (taken) {
    throw invalid('name', 'taken', 'Another category already has this name.', 'CONFLICT');
  }
  const values = { name: input.name, nameNe: input.nameNe, accountId: input.accountId, isActive: input.isActive };
  if (!input.id) {
    // New categories go last, in the order they are added
    const [last] = await tx
      .select({ sortOrder: sql<number>`coalesce(max(${expenseCategory.sortOrder}), 0)` })
      .from(expenseCategory)
      .where(and(eq(expenseCategory.orgId, ctx.orgId), eq(expenseCategory.propertyId, ctx.propertyId)));
    const [created] = await tx
      .insert(expenseCategory)
      .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, ...values, sortOrder: Math.min(999, Number(last?.sortOrder ?? 0) + 10) })
      .returning({ id: expenseCategory.id });
    await audit({ action: 'expense_category.save', entityType: 'expense_category', entityId: created!.id, after: values });
    return { id: created!.id };
  }
  const [current] = await tx
    .select()
    .from(expenseCategory)
    .where(and(eq(expenseCategory.orgId, ctx.orgId), eq(expenseCategory.propertyId, ctx.propertyId), eq(expenseCategory.id, input.id)))
    .for('update');
  if (!current) {
    throw invalid('id', 'not_found', 'This category does not exist at this property.', 'NOT_FOUND');
  }
  await tx.update(expenseCategory).set(values).where(eq(expenseCategory.id, input.id));
  await audit({
    action: 'expense_category.save',
    entityType: 'expense_category',
    entityId: input.id,
    before: { name: current.name, nameNe: current.nameNe, accountId: current.accountId, isActive: current.isActive },
    after: values,
  });
  return { id: input.id };
}
