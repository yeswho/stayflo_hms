import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq } from 'drizzle-orm';
import { property } from '@/models/Schema';
import { ORG_ROLE } from '@/server/rbac';
import 'server-only';

type Scope = { orgId: string; propertyId: string };

/** Who acts on a website booking: the guest (no role, so `can()` refuses everything) or the system's jobs. */
export const WEB_GUEST = 'guest:web';

/**
 * The property as a context for the reservation and payment services. `guest`: the guest on the hotel's
 * site, with no permissions; `system`: the booking jobs, with every permission (as the OTA jobs act).
 */
export async function propertyActor(tx: DbExecutor, scope: Scope, actor: 'guest' | 'system', requestId: string = crypto.randomUUID()): Promise<TenantContext> {
  const [row] = await tx
    .select({ slug: property.slug, name: property.name, timezone: property.timezone, currency: property.currency, fiscalCalendar: property.fiscalCalendar, country: property.country, businessDate: property.currentBusinessDate })
    .from(property)
    .where(and(eq(property.orgId, scope.orgId), eq(property.id, scope.propertyId)));
  return {
    scope: 'property',
    orgId: scope.orgId,
    propertyId: scope.propertyId,
    userId: actor === 'guest' ? WEB_GUEST : 'system',
    orgRole: actor === 'guest' ? ORG_ROLE.MEMBER : ORG_ROLE.ADMIN,
    role: null,
    impersonatorUserId: null,
    grants: [],
    requestId,
    propertySlug: row!.slug,
    propertyName: row!.name,
    timezone: row!.timezone,
    currency: row!.currency,
    businessDate: row!.businessDate,
    fiscalCalendar: row!.fiscalCalendar,
    country: row!.country,
  };
}
