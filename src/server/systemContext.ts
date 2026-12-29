import type { DbExecutor } from './db';
import type { TenantContext } from './tenant';
import { and, eq } from 'drizzle-orm';
import { property } from '@/models/Schema';
import { ORG_ROLE } from './rbac';
import 'server-only';

// A property context for work no person does directly: the OTA booking apply (Unit 9.4) and the group block
// jobs (Unit 12.1). Background jobs only, inside the job's tenant transaction.

/** The property as a context for the system acting on it: every permission, audited as `system`. */
export async function systemContext(tx: DbExecutor, scope: { orgId: string; propertyId: string }, userId = 'system'): Promise<TenantContext> {
  const [row] = await tx
    .select({ slug: property.slug, name: property.name, timezone: property.timezone, currency: property.currency, fiscalCalendar: property.fiscalCalendar, country: property.country, businessDate: property.currentBusinessDate })
    .from(property)
    .where(and(eq(property.orgId, scope.orgId), eq(property.id, scope.propertyId)));
  return {
    scope: 'property',
    orgId: scope.orgId,
    propertyId: scope.propertyId,
    userId,
    orgRole: ORG_ROLE.ADMIN,
    role: null,
    impersonatorUserId: null,
    grants: [],
    requestId: crypto.randomUUID(),
    propertySlug: row!.slug,
    propertyName: row!.name,
    timezone: row!.timezone,
    currency: row!.currency,
    businessDate: row!.businessDate,
    fiscalCalendar: row!.fiscalCalendar,
    country: row!.country,
  };
}
