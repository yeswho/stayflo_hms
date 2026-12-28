import type { DbExecutor } from '@/server/db';
import { and, eq } from 'drizzle-orm';
import { chargeTaxesIn, computeTaxes } from '@/features/accounting';
import { ratePlan } from '@/models/Schema';
import 'server-only';

type Scope = { orgId: string; propertyId: string };

/**
 * What a booked stay comes to with its taxes (Unit 10.3): its stored nightly prices taxed per night as the
 * quote and the night audit do, plus the exclusive taxes unless the plan includes them. For the website's
 * booking page and the guest's emails, where the reservation's own nights are the price.
 */
export async function stayTotalIn(tx: DbExecutor, scope: Scope & { currency: string }, stay: { ratePlanId: string; persons: number; nights: { night: string; amountMinor: bigint }[] }) {
  const [plan] = await tx
    .select({ taxInclusive: ratePlan.taxInclusive })
    .from(ratePlan)
    .where(and(eq(ratePlan.orgId, scope.orgId), eq(ratePlan.id, stay.ratePlanId)));
  const taxes = await chargeTaxesIn(tx, scope, { systemKey: 'room' });
  const subtotalMinor = stay.nights.reduce((sum, night) => sum + night.amountMinor, 0n);
  let addedMinor = 0n;
  for (const night of stay.nights) {
    for (const line of computeTaxes({ amountMinor: night.amountMinor, currency: scope.currency, nights: 1, persons: stay.persons, inclusive: plan?.taxInclusive ?? false, businessDate: night.night }, taxes)) {
      addedMinor += line.inclusive ? 0n : line.amountMinor;
    }
  }
  return { subtotalMinor, totalMinor: subtotalMinor + addedMinor, taxInclusive: plan?.taxInclusive ?? false };
}
