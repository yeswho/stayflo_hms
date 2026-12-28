import type { DbExecutor } from '@/server/db';
import { and, eq } from 'drizzle-orm';
import { property } from '../schema';
import 'server-only';

/**
 * The country every active property of the group is in, or null when they differ or there are none
 * (Unit 8.1). Group-level work that needs a market, such as completing local phone numbers on the guest
 * form or in a guest import, uses it; with null, numbers need their country code.
 */
export async function groupCountry(tx: DbExecutor, orgId: string): Promise<string | null> {
  const rows = await tx
    .selectDistinct({ country: property.country })
    .from(property)
    .where(and(eq(property.orgId, orgId), eq(property.isActive, true)));
  return rows.length === 1 ? rows[0]!.country : null;
}
