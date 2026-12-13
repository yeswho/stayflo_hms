'use server';

import { applyClerkSnapshot, loadClerkSnapshot } from '@/features/tenancy/server';
import { platformAction } from '@/server/platform';
import { auditResync, reactivateOrg, suspendOrg } from './service/tenants';
import { OrgIdInput, SuspendOrgInput } from './tenantModel';

// Superadmin actions on a hotel group (/admin/organizations/[orgId], ARCHITECTURE §8.4). Each is audited as
// a platform entry about the organization.

export const suspendOrganization = platformAction(
  { name: 'tenant.suspend', permission: 'platform.tenant.manage', input: SuspendOrgInput },
  ({ ctx, tx, input, audit }) => suspendOrg(ctx, tx, input, audit),
);

export const reactivateOrganization = platformAction(
  { name: 'tenant.reactivate', permission: 'platform.tenant.manage', input: OrgIdInput },
  ({ tx, input, audit }) => reactivateOrg(tx, input, audit),
);

/** Replays Clerk's view of the group's members into the mirror, as the tenant's own "Sync from Clerk" does. */
export const resyncOrganization = platformAction(
  { name: 'tenant.resync_clerk', permission: 'platform.tenant.manage', input: OrgIdInput, prepare: input => loadClerkSnapshot(input.id) },
  async ({ tx, input, audit, prepared }) => auditResync(input.id, await applyClerkSnapshot(tx, prepared), prepared.memberships.length, audit),
);
