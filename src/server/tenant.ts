import type { PropertyRole } from './rbac';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { auth } from '@clerk/nextjs/server';
import { and, eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { property, propertyMember } from '@/models/Schema';
import { withTenant } from './db';
import { DomainError } from './errors';
import { ORG_ROLE } from './rbac';
import 'server-only';

// Tenant context resolution (ARCHITECTURE §3.1). The organization comes only from the verified Clerk
// session; a property slug is only a lookup key inside that organization.

/** Group-level context: routes and actions without a property (staff, guests, imports, billing). */
export type OrgContext = {
  scope: 'org';
  orgId: string;
  userId: string;
  orgRole: string | null;
  /** Clerk `act.sub` when StayFlo support is impersonating this user. */
  impersonatorUserId: string | null;
  /** The user's role on each active property they were granted. Empty for most org admins. */
  grants: ReadonlyArray<{ propertyId: string; role: PropertyRole }>;
  requestId: string;
};

/** Property-scoped context. */
export type TenantContext = Omit<OrgContext, 'scope'> & {
  scope: 'property';
  propertyId: string;
  /** The user's role on this property; null for an org admin without a grant (admins need none). */
  role: PropertyRole | null;
  propertySlug: string;
  propertyName: string;
  timezone: string;
  currency: string;
  /** The property's current business date (AD, `YYYY-MM-DD`). Hotel "today", never `new Date()`. */
  businessDate: string;
  /** Nepal (BS dates shown, Shrawan–Ashadh fiscal year), April (1 April–31 March) or Gregorian. */
  fiscalCalendar: FiscalCalendar;
  /** ISO 3166-1 alpha-2; picks the market's rules (`src/utils/markets.ts`, Unit 8.1). */
  country: string;
};

export type AnyContext = OrgContext | TenantContext;

/**
 * Context for group-level pages and actions. Memoized per server request with React `cache()`.
 * Throws DomainError UNAUTHENTICATED or NO_ORGANIZATION.
 */
export const requireOrgContext = cache(async (): Promise<OrgContext> => {
  const session = await auth();
  if (!session.userId) {
    throw new DomainError('UNAUTHENTICATED', 'Sign in to continue.');
  }
  if (!session.orgId) {
    throw new DomainError('NO_ORGANIZATION', 'Select an organization to continue.');
  }
  const { orgId, userId } = session;

  // Read on every request, so a granted or revoked role applies immediately (unlike the Clerk token's orgRole).
  const grants = await withTenant({ orgId }, tx => tx
    .select({ propertyId: propertyMember.propertyId, role: propertyMember.role })
    .from(propertyMember)
    .innerJoin(property, and(eq(property.orgId, propertyMember.orgId), eq(property.id, propertyMember.propertyId)))
    .where(and(eq(propertyMember.orgId, orgId), eq(propertyMember.userId, userId), eq(property.isActive, true))));

  return {
    scope: 'org',
    orgId,
    userId,
    orgRole: session.orgRole ?? null,
    impersonatorUserId: session.actor?.sub ?? null,
    grants,
    requestId: crypto.randomUUID(),
  };
});

/**
 * Context for property-scoped pages and actions. Memoized per server request with React `cache()`:
 * pass the slug as a string, because `cache()` compares arguments by identity.
 * Throws NOT_FOUND for an unknown or inactive slug, FORBIDDEN without access to the property.
 */
export const requireTenant = cache(async (propertySlug: string): Promise<TenantContext> => {
  const org = await requireOrgContext();

  // Runs under RLS with the session's org, so even this lookup can't see another tenant's properties.
  const [row] = await withTenant(org, tx => tx
    .select({
      id: property.id,
      slug: property.slug,
      name: property.name,
      timezone: property.timezone,
      currency: property.currency,
      businessDate: property.currentBusinessDate,
      fiscalCalendar: property.fiscalCalendar,
      country: property.country,
    })
    .from(property)
    .where(and(eq(property.orgId, org.orgId), eq(property.slug, propertySlug), eq(property.isActive, true)))
    .limit(1));

  if (!row) {
    throw new DomainError('NOT_FOUND', 'This property does not exist in your organization.');
  }

  const role = org.grants.find(grant => grant.propertyId === row.id)?.role ?? null;
  if (org.orgRole !== ORG_ROLE.ADMIN && !role) {
    throw new DomainError('FORBIDDEN', 'You do not have access to this property.');
  }

  return {
    ...org,
    scope: 'property',
    propertyId: row.id,
    role,
    propertySlug: row.slug,
    propertyName: row.name,
    timezone: row.timezone,
    currency: row.currency,
    businessDate: row.businessDate,
    fiscalCalendar: row.fiscalCalendar,
    country: row.country,
  };
});

/**
 * `requireTenant()` for pages under /dashboard/[propertySlug]. An unknown slug, another org's slug and a
 * property the user has no grant for all render the same 404, so the page doesn't reveal which properties exist.
 */
export async function requireTenantPage(propertySlug: string): Promise<TenantContext> {
  try {
    return await requireTenant(propertySlug);
  } catch (error) {
    if (error instanceof DomainError && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN')) {
      notFound();
    }
    throw error;
  }
}
