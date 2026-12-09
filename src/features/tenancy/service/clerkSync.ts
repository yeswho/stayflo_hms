import type { ClerkMembershipData, ClerkOrganizationData } from '../model';
import type { DbExecutor } from '@/server/db';
import { and, eq, sql } from 'drizzle-orm';
import { CLERK_MEMBERSHIP_EVENTS, CLERK_ORGANIZATION_EVENTS, ClerkTenancyEvent } from '../model';
import { organization, orgMember, propertyMember } from '../schema';
import { shouldApplyMembership } from './membershipReconcile';
import 'server-only';

type ClerkSyncOutcome
  = | 'ignored' // event type the mirror doesn't handle
    | 'org_upserted'
    | 'org_stale' // older than what is stored, or the org is already deleted
    | 'org_deleted'
    | 'member_written'
    | 'member_removed'
    | 'member_stale';

const HANDLED_TYPES = new Set<string>([...CLERK_ORGANIZATION_EVENTS, 'organization.deleted', ...CLERK_MEMBERSHIP_EVENTS]);

/**
 * Applies one verified Clerk webhook event to the tenancy mirror. Idempotent and order-tolerant:
 * replaying an event, or receiving events out of order, converges on the same rows.
 * Runs inside the caller's transaction (`withSystem` in the route, PGlite in tests).
 */
export async function applyClerkEvent(tx: DbExecutor, raw: { type: string; data: unknown }): Promise<ClerkSyncOutcome> {
  if (!HANDLED_TYPES.has(raw.type)) {
    return 'ignored';
  }

  // Signed by Clerk, so a parse failure means our schema is out of date: throw, return 500, and let Svix retry.
  const event = ClerkTenancyEvent.parse(raw);

  switch (event.type) {
    case 'organization.created':
    case 'organization.updated':
      return upsertOrganization(tx, event.data);
    case 'organization.deleted':
      return deleteOrganization(tx, event.data.id);
    default:
      return syncMembership(tx, event.data, event.type === 'organizationMembership.deleted');
  }
}

async function upsertOrganization(tx: DbExecutor, data: ClerkOrganizationData): Promise<ClerkSyncOutcome> {
  const rows = await tx
    .insert(organization)
    .values({ id: data.id, name: data.name, slug: data.slug ?? null, clerkUpdatedAt: data.updated_at })
    .onConflictDoUpdate({
      target: organization.id,
      set: {
        name: sql`excluded.name`,
        slug: sql`excluded.slug`,
        clerkUpdatedAt: sql`excluded.clerk_updated_at`,
        updatedAt: sql`now()`,
      },
      // `status` is never touched: `suspended` is ours, `deleted` is terminal
      setWhere: sql`${organization.status} <> 'deleted' and excluded.clerk_updated_at >= ${organization.clerkUpdatedAt}`,
    })
    .returning({ id: organization.id });

  return rows.length > 0 ? 'org_upserted' : 'org_stale';
}

async function deleteOrganization(tx: DbExecutor, orgId: string): Promise<ClerkSyncOutcome> {
  // If the deletion arrives before the creation, the tombstone stops a late `created` from resurrecting it.
  // The slug is released because Clerk lets another organization reuse it.
  await tx
    .insert(organization)
    .values({ id: orgId, name: orgId, status: 'deleted', clerkUpdatedAt: 0, deletedAt: new Date() })
    .onConflictDoUpdate({
      target: organization.id,
      set: {
        status: 'deleted',
        slug: null,
        deletedAt: sql`coalesce(${organization.deletedAt}, now())`,
        updatedAt: sql`now()`,
      },
    });

  await tx
    .update(orgMember)
    .set({ status: 'removed' })
    .where(and(eq(orgMember.orgId, orgId), eq(orgMember.status, 'active')));
  await tx.delete(propertyMember).where(eq(propertyMember.orgId, orgId));

  return 'org_deleted';
}

async function syncMembership(tx: DbExecutor, data: ClerkMembershipData, deleted: boolean): Promise<ClerkSyncOutcome> {
  // A membership event can arrive before its organization's own events: make sure the org row exists.
  await upsertOrganization(tx, data.organization);

  const [org] = await tx
    .select({ status: organization.status })
    .from(organization)
    .where(eq(organization.id, data.organization.id));
  if (org?.status === 'deleted') {
    return 'member_stale';
  }

  const user = data.public_user_data;
  const values = {
    orgId: data.organization.id,
    userId: user.user_id,
    clerkMembershipId: data.id,
    clerkRole: data.role,
    displayName: [user.first_name, user.last_name].filter(Boolean).join(' ') || null,
    email: user.identifier?.includes('@') ? user.identifier : null,
    status: deleted ? 'removed' as const : 'active' as const,
    clerkCreatedAt: data.created_at,
    clerkUpdatedAt: data.updated_at,
  };
  const outcome: ClerkSyncOutcome = deleted ? 'member_removed' : 'member_written';

  const inserted = await tx
    .insert(orgMember)
    .values(values)
    .onConflictDoNothing()
    .returning({ userId: orgMember.userId });
  if (inserted.length > 0) {
    return outcome;
  }

  const [stored] = await tx
    .select({
      clerkMembershipId: orgMember.clerkMembershipId,
      status: orgMember.status,
      clerkCreatedAt: orgMember.clerkCreatedAt,
      clerkUpdatedAt: orgMember.clerkUpdatedAt,
    })
    .from(orgMember)
    .where(and(eq(orgMember.orgId, values.orgId), eq(orgMember.userId, values.userId)))
    .for('update');

  const apply = shouldApplyMembership(stored, {
    clerkMembershipId: values.clerkMembershipId,
    clerkCreatedAt: values.clerkCreatedAt,
    clerkUpdatedAt: values.clerkUpdatedAt,
    deleted,
  });
  if (!apply) {
    return 'member_stale';
  }

  await tx
    .update(orgMember)
    .set(values)
    .where(and(eq(orgMember.orgId, values.orgId), eq(orgMember.userId, values.userId)));

  if (deleted) {
    // Property roles end with the membership, so a re-invited user starts without access.
    await tx
      .delete(propertyMember)
      .where(and(eq(propertyMember.orgId, values.orgId), eq(propertyMember.userId, values.userId)));
  }

  return outcome;
}
