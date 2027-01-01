import type { DbExecutor } from '@/server/db';
import { and, eq, sql } from 'drizzle-orm';
import { arPayment } from '@/models/Schema';
import 'server-only';

type Scope = { orgId: string; propertyId: string };

/** Cash companies and agencies paid after `since` (every payment when null) (Unit 15.3: the cash drawer). */
export async function cityLedgerCashSince(tx: DbExecutor, scope: Scope, since: string | null): Promise<bigint> {
  const [row] = await tx
    .select({ sum: sql<string>`coalesce(sum(${arPayment.amountMinor}), 0)::text` })
    .from(arPayment)
    .where(and(eq(arPayment.orgId, scope.orgId), eq(arPayment.propertyId, scope.propertyId), eq(arPayment.method, 'cash'), since ? sql`${arPayment.createdAt} > ${since}::timestamptz` : undefined));
  return BigInt(row!.sum);
}
