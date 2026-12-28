import type { CreatePropertyData, PropertySettingsData, SetPropertyActiveData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { OrgContext, TenantContext } from '@/server/tenant';
import { and, eq } from 'drizzle-orm';
import { seedAccounting } from '@/features/accounting';
import { DomainError } from '@/server/errors';
import { assertCanReactivateProperty, assertWithinLimits } from '@/server/planLimits';
import { ORG_ROLE } from '@/server/rbac';
import { dateInTimeZone } from '@/utils/BusinessDate';
import { marketOf, MARKETS, taxIdError } from '@/utils/markets';
import { businessDay, organization, property } from '../schema';
import 'server-only';

type Audit = (entry: AuditEntry) => Promise<void>;

/** JSON with object keys sorted: jsonb returns keys in its own order. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
}

// Creating and deactivating properties is for org admins only (PRD FR-1.2). The action's
// `property.settings.manage` check also passes for a GM, so the service checks the org role itself.
function assertOrgAdmin(ctx: OrgContext) {
  if (ctx.orgRole !== ORG_ROLE.ADMIN) {
    throw new DomainError('FORBIDDEN', 'Only an organization admin can do this.');
  }
}

/**
 * Creates a property, seeds its accounting setup and opens its first business day: today in the
 * property's time zone (FR-1.3).
 * `now` is a parameter so tests can pin the clock; this is the only place the wall clock sets a business date.
 */
export async function createProperty(
  ctx: OrgContext,
  tx: DbExecutor,
  input: CreatePropertyData,
  audit: Audit,
  now: Date = new Date(),
) {
  assertOrgAdmin(ctx);

  // The Clerk webhook may not have created the organization row yet. Insert a placeholder the
  // webhook overwrites (its clerk_updated_at is always newer than 0).
  await tx
    .insert(organization)
    .values({ id: ctx.orgId, name: ctx.orgId, clerkUpdatedAt: 0 })
    .onConflictDoNothing({ target: organization.id });
  const [org] = await tx.select({ status: organization.status }).from(organization).where(eq(organization.id, ctx.orgId));
  if (org?.status !== 'active') {
    throw new DomainError('FORBIDDEN', 'This organization is not active.');
  }

  await assertWithinLimits(tx, ctx.orgId, { properties: 1 });

  const [taken] = await tx
    .select({ id: property.id })
    .from(property)
    .where(and(eq(property.orgId, ctx.orgId), eq(property.slug, input.slug)));
  if (taken) {
    throw new DomainError('CONFLICT', 'Another property already uses this address.', { fieldErrors: { slug: ['taken'] } });
  }

  const businessDate = dateInTimeZone(now, input.timezone);
  const [created] = await tx
    .insert(property)
    .values({ ...input, orgId: ctx.orgId, currentBusinessDate: businessDate, createdBy: ctx.userId })
    .returning({ id: property.id, slug: property.slug });

  await tx.insert(businessDay).values({ orgId: ctx.orgId, propertyId: created!.id, businessDate });
  // Chart of accounts, charge codes and the market's taxes (FR-1.3, Units 4.1 and 8.1)
  await seedAccounting(tx, { orgId: ctx.orgId, propertyId: created!.id });

  await audit({
    action: 'property.created',
    propertyId: created!.id,
    entityType: 'property',
    entityId: created!.id,
    after: { ...input, currentBusinessDate: businessDate },
  });

  return { id: created!.id, slug: created!.slug, businessDate };
}

/** Updates the editable settings of the context's property (GM or org admin). */
export async function updatePropertySettings(ctx: TenantContext, tx: DbExecutor, input: PropertySettingsData, audit: Audit) {
  const [current] = await tx
    .select({
      name: property.name,
      timezone: property.timezone,
      fiscalCalendar: property.fiscalCalendar,
      checkinTime: property.checkinTime,
      checkoutTime: property.checkoutTime,
      nightAuditTime: property.nightAuditTime,
      taxId: property.taxId,
      address: property.address,
      country: property.country,
    })
    .from(property)
    .where(and(eq(property.orgId, ctx.orgId), eq(property.id, ctx.propertyId)))
    .for('update');
  if (!current) {
    throw new DomainError('NOT_FOUND', 'This property does not exist in your organization.');
  }

  const taxIdProblem = input.taxId === null ? null : taxIdError(MARKETS[marketOf(current.country)].taxId, input.taxId);
  if (taxIdProblem) {
    throw new DomainError('VALIDATION_ERROR', 'This tax ID does not fit the property\'s country.', { fieldErrors: { taxId: [taxIdProblem] } });
  }

  // A time zone change doesn't move the business date: only night audit advances it.
  await tx
    .update(property)
    .set(input)
    .where(and(eq(property.orgId, ctx.orgId), eq(property.id, ctx.propertyId)));

  const normalized = {
    ...current,
    checkinTime: current.checkinTime.slice(0, 5),
    checkoutTime: current.checkoutTime.slice(0, 5),
    nightAuditTime: current.nightAuditTime?.slice(0, 5) ?? null,
  };
  const changed = (Object.keys(input) as (keyof PropertySettingsData)[])
    .filter(key => stableJson(normalized[key]) !== stableJson(input[key]));

  await audit({
    action: 'property.settings_updated',
    entityType: 'property',
    entityId: ctx.propertyId,
    before: Object.fromEntries(changed.map(key => [key, normalized[key]])),
    after: Object.fromEntries(changed.map(key => [key, input[key]])),
  });

  return { id: ctx.propertyId, changed };
}

/** Deactivates or reactivates a property. A deactivated property disappears from every tenant route. */
export async function setPropertyActive(ctx: OrgContext, tx: DbExecutor, input: SetPropertyActiveData, audit: Audit) {
  assertOrgAdmin(ctx);

  if (input.active) {
    // Reactivating brings the property's active rooms back into the group's count too
    const [current] = await tx
      .select({ isActive: property.isActive })
      .from(property)
      .where(and(eq(property.orgId, ctx.orgId), eq(property.id, input.propertyId)))
      .for('update');
    if (current && !current.isActive) {
      await assertCanReactivateProperty(tx, ctx.orgId, input.propertyId);
    }
  }

  const [updated] = await tx
    .update(property)
    .set({ isActive: input.active })
    .where(and(eq(property.orgId, ctx.orgId), eq(property.id, input.propertyId)))
    .returning({ id: property.id });
  if (!updated) {
    throw new DomainError('NOT_FOUND', 'This property does not exist in your organization.');
  }

  await audit({
    action: input.active ? 'property.reactivated' : 'property.deactivated',
    propertyId: input.propertyId,
    entityType: 'property',
    entityId: input.propertyId,
    after: { isActive: input.active },
  });

  return { id: input.propertyId, active: input.active };
}
