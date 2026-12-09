import type { SetPropertyRoleData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { PropertyRole } from '@/server/rbac';
import type { OrgContext } from '@/server/tenant';
import { and, eq, sql } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { grantableRoles } from '@/server/rbac';
import { orgMember, property, propertyMember } from '../schema';
import 'server-only';

/**
 * Grants, changes or revokes (`role: null`) a user's role on one property (PRD FR-2.1, FR-2.2).
 * - The actor needs `staff.manage` on that property: org admin, or GM there.
 * - A GM can grant every role except GM, and can't change or revoke another GM.
 * - Nobody changes their own access.
 */
export async function setPropertyRole(
  ctx: OrgContext,
  tx: DbExecutor,
  input: SetPropertyRoleData,
  audit: (entry: AuditEntry) => Promise<void>,
): Promise<{ userId: string; propertyId: string; role: PropertyRole | null }> {
  if (input.userId === ctx.userId) {
    throw new DomainError('FORBIDDEN', 'You cannot change your own access.');
  }

  const [member] = await tx
    .select({ userId: orgMember.userId })
    .from(orgMember)
    .where(and(eq(orgMember.orgId, ctx.orgId), eq(orgMember.userId, input.userId), eq(orgMember.status, 'active')));
  if (!member) {
    throw new DomainError('NOT_FOUND', 'This person is not an active member of your organization.');
  }

  const [target] = await tx
    .select({ id: property.id })
    .from(property)
    .where(and(eq(property.orgId, ctx.orgId), eq(property.id, input.propertyId), eq(property.isActive, true)));
  if (!target) {
    throw new DomainError('NOT_FOUND', 'This property does not exist in your organization.');
  }

  const allowed = grantableRoles(ctx, input.propertyId);
  if (allowed.length === 0) {
    throw new DomainError('FORBIDDEN', 'You cannot manage staff at this property.');
  }

  const [current] = await tx
    .select({ role: propertyMember.role })
    .from(propertyMember)
    .where(and(eq(propertyMember.propertyId, input.propertyId), eq(propertyMember.userId, input.userId)))
    .for('update');

  if (current && !allowed.includes(current.role)) {
    throw new DomainError('FORBIDDEN', 'Only an organization admin can change a general manager\'s access.');
  }
  if (input.role && !allowed.includes(input.role)) {
    throw new DomainError('FORBIDDEN', 'Only an organization admin can grant the general manager role.');
  }

  const before = current?.role ?? null;

  if (input.role === null) {
    await tx
      .delete(propertyMember)
      .where(and(eq(propertyMember.propertyId, input.propertyId), eq(propertyMember.userId, input.userId)));
  } else if (input.role !== before) {
    await tx
      .insert(propertyMember)
      .values({ orgId: ctx.orgId, propertyId: input.propertyId, userId: input.userId, role: input.role, grantedBy: ctx.userId })
      .onConflictDoUpdate({
        target: [propertyMember.propertyId, propertyMember.userId],
        set: { role: input.role, grantedBy: ctx.userId, updatedAt: sql`now()` },
      });
  }

  await audit({
    action: input.role === null ? 'staff.role_revoked' : 'staff.role_granted',
    entityType: 'property_member',
    entityId: `${input.propertyId}:${input.userId}`,
    before: { role: before },
    after: { role: input.role },
  });

  return { userId: input.userId, propertyId: input.propertyId, role: input.role };
}
