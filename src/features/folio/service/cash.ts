import type { DbExecutor } from '@/server/db';
import { and, eq, sql } from 'drizzle-orm';
import { payment } from '@/models/Schema';
import 'server-only';

// Cash taken and given back at the desk (Unit 15.3, FR-28.3): what the cash drawer expects from folios.
// Guest, house-account and event payments are all folio payments.

type Scope = { orgId: string; propertyId: string };

/** Cash payments and cash refunds recorded after `since`, a timestamptz as text to keep its microseconds (every one when null), in the property currency. */
export async function folioCashSince(tx: DbExecutor, scope: Scope, since: string | null): Promise<{ takenMinor: bigint; refundedMinor: bigint }> {
  const [row] = await tx
    .select({
      taken: sql<string>`coalesce(sum(${payment.amountMinor}) filter (where ${payment.kind} = 'payment'), 0)::text`,
      refunded: sql<string>`coalesce(sum(${payment.amountMinor}) filter (where ${payment.kind} = 'refund'), 0)::text`,
    })
    .from(payment)
    .where(and(eq(payment.orgId, scope.orgId), eq(payment.propertyId, scope.propertyId), eq(payment.method, 'cash'), since ? sql`${payment.createdAt} > ${since}::timestamptz` : undefined));
  return { takenMinor: BigInt(row!.taken), refundedMinor: BigInt(row!.refunded) };
}
