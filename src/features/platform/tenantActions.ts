'use server';

import { applyClerkSnapshot, loadClerkSnapshot } from '@/features/tenancy/server';
import { platformAction } from '@/server/platform';
import { startImpersonation } from './service/impersonation';
import { changeSubscription, extendTrial } from './service/subscriptions';
import { auditResync, reactivateOrg, suspendOrg } from './service/tenants';
import { ChangeSubscriptionInput, ExtendTrialInput, ImpersonateInput, OrgIdInput, SuspendOrgInput } from './tenantModel';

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

/** Plan, billing status and period end of the group's subscription (FR-16.2, FR-17.2). */
export const changeOrganizationSubscription = platformAction(
  { name: 'tenant.change_subscription', permission: 'platform.tenant.manage', input: ChangeSubscriptionInput },
  ({ tx, input, audit }) => changeSubscription(tx, input, audit),
);

/** Adds days to a trialing subscription (FR-17.2). */
export const extendOrganizationTrial = platformAction(
  { name: 'tenant.extend_trial', permission: 'platform.tenant.manage', input: ExtendTrialInput },
  ({ tx, input, audit }) => extendTrial(tx, input, audit),
);

/** A one-time Clerk sign-in link as one member of the group, with a required reason (FR-17.4, ADR-020). */
export const impersonateMember = platformAction(
  { name: 'tenant.impersonate', permission: 'platform.tenant.impersonate', input: ImpersonateInput },
  ({ ctx, tx, input, audit }) => startImpersonation(ctx, tx, input, audit),
);
