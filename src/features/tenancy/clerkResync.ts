'use server';

import type { ClerkResyncSummary, ClerkSnapshot } from './service/clerkResync';
import type { ActionResult } from '@/server/action';
import type { OrgContext } from '@/server/tenant';
import { clerkClient } from '@clerk/nextjs/server';
import { unstable_rethrow } from 'next/navigation';
import { toFailure } from '@/server/action';
import { recordAudit } from '@/server/audit';
import { withSystem, withTenant } from '@/server/db';
import { DomainError } from '@/server/errors';
import { can, ORG_ROLE } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';
import { applyClerkSnapshot } from './service/clerkResync';

// Staff page "Sync from Clerk" (ARCHITECTURE §6.3, tenancy mirror). Like the webhook it writes the
// mirror tables, which stayflo_app may only read, so it runs in withSystem() rather than through
// action(). It keeps action()'s guarantees by hand: tenant from Clerk auth(), org admins only (audited
// denial), Clerk read before any transaction, and one audit row in the same transaction as the writes.

const NAME = 'staff.sync_clerk';
const PAGE = 100;

export async function syncMembersFromClerk(): Promise<ActionResult<ClerkResyncSummary>> {
  let ctx: OrgContext | undefined;
  try {
    const resolved = await requireOrgContext();
    ctx = resolved;
    if (resolved.orgRole !== ORG_ROLE.ADMIN || !can(resolved, 'staff.manage')) {
      await withTenant(resolved, tx => recordAudit(tx, resolved, { action: 'staff.manage', outcome: 'denied', reason: NAME }));
      throw new DomainError('FORBIDDEN', 'Only organization admins can sync members from Clerk.');
    }

    const snapshot = await loadSnapshot(resolved.orgId);
    const data = await withSystem(async (tx) => {
      const summary = await applyClerkSnapshot(tx, snapshot);
      await recordAudit(tx, resolved, { action: NAME, entityType: 'organization', entityId: resolved.orgId, after: { ...summary, members: snapshot.memberships.length } });
      return summary;
    });
    return { ok: true, data };
  } catch (error) {
    unstable_rethrow(error);
    return toFailure(error, NAME, ctx?.requestId);
  }
}

async function loadSnapshot(orgId: string): Promise<ClerkSnapshot> {
  let client: Awaited<ReturnType<typeof clerkClient>>;
  let organization: Awaited<ReturnType<typeof client.organizations.getOrganization>>;
  const memberships: ClerkSnapshot['memberships'] = [];
  try {
    client = await clerkClient();
    organization = await client.organizations.getOrganization({ organizationId: orgId });
    for (let offset = 0; ; offset += PAGE) {
      const page = await client.organizations.getOrganizationMembershipList({ organizationId: orgId, limit: PAGE, offset });
      for (const m of page.data) {
        if (!m.publicUserData?.userId) {
          continue;
        }
        memberships.push({
          id: m.id,
          role: m.role,
          created_at: m.createdAt,
          updated_at: m.updatedAt,
          organization: { id: organization.id, name: organization.name, slug: organization.slug, created_at: organization.createdAt, updated_at: organization.updatedAt },
          public_user_data: {
            user_id: m.publicUserData.userId,
            first_name: m.publicUserData.firstName,
            last_name: m.publicUserData.lastName,
            identifier: m.publicUserData.identifier,
          },
        });
      }
      if (page.data.length < PAGE || offset + PAGE >= page.totalCount) {
        break;
      }
    }
  } catch (error) {
    throw new DomainError('CONFLICT', 'Clerk could not be reached. Try again in a moment.', { fieldErrors: { clerk: ['unreachable'] }, cause: error });
  }
  return {
    organization: { id: organization.id, name: organization.name, slug: organization.slug, created_at: organization.createdAt, updated_at: organization.updatedAt },
    memberships,
  };
}
