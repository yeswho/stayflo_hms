import type { DbExecutor } from '@/server/db';
import { and, eq } from 'drizzle-orm';
import { account, chargeCode, taxCode, taxRule } from '../schema';
import { ACCOUNT_TEMPLATE, CHARGE_TEMPLATE, TAX_TEMPLATE } from '../template';
import 'server-only';

type Scope = { orgId: string; propertyId: string };

/**
 * Seeds a property's chart of accounts, charge codes and Nepal taxes from the template (FR-1.3), inside
 * the caller's transaction. Only a property with no accounts yet is seeded, so running it again (or on a
 * property an accountant has already set up) changes nothing. Taxes are open-ended: valid from the start.
 */
export async function seedAccounting(tx: DbExecutor, scope: Scope): Promise<{ seeded: boolean }> {
  const [existing] = await tx.select({ id: account.id }).from(account).where(and(eq(account.orgId, scope.orgId), eq(account.propertyId, scope.propertyId))).limit(1);
  if (existing) {
    return { seeded: false };
  }
  const accounts = await tx
    .insert(account)
    .values(ACCOUNT_TEMPLATE.map(a => ({ ...scope, code: a.code, name: a.name, type: a.type, systemKey: a.systemKey ?? null })))
    .returning({ id: account.id, code: account.code });
  const accountId = new Map(accounts.map(a => [a.code, a.id]));

  const taxes = await tx
    .insert(taxCode)
    .values(TAX_TEMPLATE.map(tax => ({ ...scope, code: tax.code, name: tax.name, kind: 'percent' as const, rateBps: tax.rateBps, compoundOrder: tax.compoundOrder, accountId: accountId.get(tax.account)! })))
    .returning({ id: taxCode.id, code: taxCode.code });
  const taxId = new Map(taxes.map(tax => [tax.code, tax.id]));

  const charges = await tx
    .insert(chargeCode)
    .values(CHARGE_TEMPLATE.map(c => ({ ...scope, code: c.code, name: c.name, category: c.category, revenueAccountId: accountId.get(c.account)!, systemKey: c.systemKey ?? null })))
    .returning({ id: chargeCode.id, code: chargeCode.code });
  const chargeId = new Map(charges.map(c => [c.code, c.id]));

  await tx.insert(taxRule).values(CHARGE_TEMPLATE.flatMap(c => c.taxes.map(tax => ({ ...scope, chargeCodeId: chargeId.get(c.code)!, taxCodeId: taxId.get(tax)! }))));
  return { seeded: true };
}
