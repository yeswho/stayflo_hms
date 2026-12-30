import type { DbExecutor } from '@/server/db';
import type { ChargeTax } from '@/utils/tax';
import { and, eq } from 'drizzle-orm';
import { chargeCode, taxCode, taxRule } from '../schema';
import 'server-only';

type Scope = { orgId: string; propertyId: string };

/**
 * The taxes a charge code carries, every version and slab, for `computeTaxes()` to pick from by date and
 * price. By id, or by role (`room`: the code night audit posts room nights to). Empty when the property has
 * no such charge code or it carries no taxes; an inactive code still carries its taxes.
 */
export async function chargeTaxesIn(tx: DbExecutor, scope: Scope, charge: { id: string } | { systemKey: 'room' | 'cancellation_fee' }): Promise<ChargeTax[]> {
  const rows = await tx
    .select({
      taxCodeId: taxCode.id,
      code: taxCode.code,
      name: taxCode.name,
      kind: taxCode.kind,
      rateBps: taxCode.rateBps,
      amountMinor: taxCode.amountMinor,
      inclusive: taxCode.inclusive,
      compoundOrder: taxCode.compoundOrder,
      validFrom: taxCode.validFrom,
      validTo: taxCode.validTo,
      slabMinMinor: taxRule.slabMinMinor,
      slabMaxMinor: taxRule.slabMaxMinor,
    })
    .from(taxRule)
    .innerJoin(chargeCode, eq(chargeCode.id, taxRule.chargeCodeId))
    .innerJoin(taxCode, eq(taxCode.id, taxRule.taxCodeId))
    .where(and(
      eq(taxRule.orgId, scope.orgId),
      eq(taxRule.propertyId, scope.propertyId),
      'id' in charge ? eq(chargeCode.id, charge.id) : eq(chargeCode.systemKey, charge.systemKey),
    ));
  return rows;
}
