import type { OrgContext, TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { cache } from 'react';
import { withTenant } from '@/server/db';
import { ORG_ROLE } from '@/server/rbac';
import { organization, orgMember, property, propertyMember } from './schema';
import 'server-only';

/** Everything the staff page shows: active members, active properties and every property role in the org. */
export function getStaffOverview(ctx: OrgContext) {
  return withTenant(ctx, async (tx) => {
    const members = await tx
      .select({
        userId: orgMember.userId,
        displayName: orgMember.displayName,
        email: orgMember.email,
        clerkRole: orgMember.clerkRole,
      })
      .from(orgMember)
      .where(and(eq(orgMember.orgId, ctx.orgId), eq(orgMember.status, 'active')))
      .orderBy(asc(orgMember.displayName), asc(orgMember.email));

    const properties = await tx
      .select({ id: property.id, name: property.name })
      .from(property)
      .where(and(eq(property.orgId, ctx.orgId), eq(property.isActive, true)))
      .orderBy(asc(property.name));

    const grants = await tx
      .select({ propertyId: propertyMember.propertyId, userId: propertyMember.userId, role: propertyMember.role })
      .from(propertyMember)
      .where(eq(propertyMember.orgId, ctx.orgId));

    return { members, properties, grants };
  });
}

/**
 * Whether the platform has suspended this hotel group (ARCHITECTURE §8.4): the shell shows a read-only
 * banner, and `action()` refuses every write. Memoized per request.
 */
export const isOrgSuspended = cache(async (ctx: OrgContext): Promise<boolean> => {
  const [row] = await withTenant(ctx, tx => tx.select({ status: organization.status }).from(organization).where(eq(organization.id, ctx.orgId)));
  return row !== undefined && row.status !== 'active';
});

/**
 * Active properties the user can open: all of them for an org admin, otherwise those with a grant.
 * Memoized per request: the dashboard layout (switcher) and pages both ask.
 */
export const getAccessibleProperties = cache((ctx: OrgContext) => {
  const isAdmin = ctx.orgRole === ORG_ROLE.ADMIN;
  const grantedIds = ctx.grants.map(grant => grant.propertyId);
  if (!isAdmin && grantedIds.length === 0) {
    return Promise.resolve([]);
  }
  return withTenant(ctx, tx => tx
    .select({ id: property.id, slug: property.slug, name: property.name })
    .from(property)
    .where(and(
      eq(property.orgId, ctx.orgId),
      eq(property.isActive, true),
      isAdmin ? undefined : inArray(property.id, grantedIds),
    ))
    .orderBy(asc(property.name)));
});

/** Properties page for an org admin: every property, inactive ones included. */
export function getAllProperties(ctx: OrgContext) {
  return withTenant(ctx, tx => tx
    .select({
      id: property.id,
      slug: property.slug,
      name: property.name,
      timezone: property.timezone,
      currency: property.currency,
      businessDate: property.currentBusinessDate,
      fiscalCalendar: property.fiscalCalendar,
      isActive: property.isActive,
    })
    .from(property)
    .where(eq(property.orgId, ctx.orgId))
    .orderBy(asc(property.name)));
}

/** The settings form of the context's property. */
export async function getPropertySettings(ctx: TenantContext) {
  const [row] = await withTenant(ctx, tx => tx
    .select({
      name: property.name,
      slug: property.slug,
      currency: property.currency,
      timezone: property.timezone,
      fiscalCalendar: property.fiscalCalendar,
      checkinTime: property.checkinTime,
      checkoutTime: property.checkoutTime,
      nightAuditTime: property.nightAuditTime,
      vatPan: property.vatPan,
      address: property.address,
    })
    .from(property)
    .where(and(eq(property.orgId, ctx.orgId), eq(property.id, ctx.propertyId))));
  return row!;
}
