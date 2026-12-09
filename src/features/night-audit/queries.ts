import type { Prechecks } from './service/prechecks';
import type { TenantContext } from '@/server/tenant';
import { businessDayStatus } from '@/features/tenancy';
import { withTenant } from '@/server/db';
import { loadPrechecks, outstanding } from './service/prechecks';
import 'server-only';

// Night audit reads (Unit 4.9). Money crosses to the page as minor units in strings.

export type NightAuditView = {
  businessDate: string;
  /** The business day's state; null for a property without a business day row (shouldn't happen). */
  dayStatus: 'open' | 'auditing' | 'closed' | null;
  checks: Prechecks;
  /** Items neither resolved nor acknowledged. */
  outstanding: number;
};

export function getNightAudit(ctx: TenantContext): Promise<NightAuditView> {
  return withTenant(ctx, async (tx) => {
    const checks = await loadPrechecks(tx, ctx, ctx.businessDate);
    return { businessDate: ctx.businessDate, dayStatus: await businessDayStatus(tx, ctx, ctx.businessDate), checks, outstanding: outstanding(checks) };
  });
}
