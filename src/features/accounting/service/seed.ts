import type { DbExecutor } from '@/server/db';
import { and, eq } from 'drizzle-orm';
import { property } from '@/models/Schema';
import { marketOf } from '@/utils/markets';
import { account, chargeCode, expenseCategory, taxCode, taxRule, tdsType } from '../schema';
import { ACCOUNTING_TEMPLATES, EXPENSE_CATEGORIES } from '../template';
import 'server-only';

type Scope = { orgId: string; propertyId: string };

/**
 * Seeds a property's chart of accounts, charge codes, taxes and TDS types from its market's template (FR-1.3, Unit
 * 8.1), inside the caller's transaction. Only a property with no accounts yet is seeded, so running it again (or on a
 * property an accountant has already set up) changes nothing. Taxes are open-ended: valid from the start.
 */
export async function seedAccounting(tx: DbExecutor, scope: Scope): Promise<{ seeded: boolean }> {
  const [existing] = await tx.select({ id: account.id }).from(account).where(and(eq(account.orgId, scope.orgId), eq(account.propertyId, scope.propertyId))).limit(1);
  if (existing) {
    return { seeded: false };
  }
  const [row] = await tx.select({ country: property.country }).from(property).where(and(eq(property.orgId, scope.orgId), eq(property.id, scope.propertyId)));
  const template = ACCOUNTING_TEMPLATES[marketOf(row?.country)];
  const accounts = await tx
    .insert(account)
    .values(template.accounts.map(a => ({ ...scope, code: a.code, name: a.name, type: a.type, systemKey: a.systemKey ?? null })))
    .returning({ id: account.id, code: account.code });
  const accountId = new Map(accounts.map(a => [a.code, a.id]));

  const taxes = template.taxes.length === 0
    ? []
    : await tx
        .insert(taxCode)
        .values(template.taxes.map(tax => ({ ...scope, code: tax.code, name: tax.name, kind: 'percent' as const, rateBps: tax.rateBps, compoundOrder: tax.compoundOrder, accountId: accountId.get(tax.account)! })))
        .returning({ id: taxCode.id, code: taxCode.code });
  const taxId = new Map(taxes.map(tax => [tax.code, tax.id]));

  const charges = await tx
    .insert(chargeCode)
    .values(template.charges.map(c => ({ ...scope, code: c.code, name: c.name, category: c.category, revenueAccountId: accountId.get(c.account)!, systemKey: c.systemKey ?? null })))
    .returning({ id: chargeCode.id, code: chargeCode.code });
  const chargeId = new Map(charges.map(c => [c.code, c.id]));

  const rules = template.charges.flatMap(c => c.taxes.map(rule => ({
    ...scope,
    chargeCodeId: chargeId.get(c.code)!,
    taxCodeId: taxId.get(rule.tax)!,
    slabMinMinor: rule.slabMinMinor ?? null,
    slabMaxMinor: rule.slabMaxMinor ?? null,
  })));
  if (rules.length > 0) {
    await tx.insert(taxRule).values(rules);
  }
  if (template.tds.length > 0) {
    await tx.insert(tdsType).values(template.tds.map(tds => ({ ...scope, name: tds.name, rateBps: tds.rateBps, accountId: accountId.get(tds.account)! })));
  }
  await tx.insert(expenseCategory).values(EXPENSE_CATEGORIES.map((category, index) => ({ ...scope, name: category.name, nameNe: category.nameNe, accountId: accountId.get(category.account)!, sortOrder: (index + 1) * 10 })));
  return { seeded: true };
}
