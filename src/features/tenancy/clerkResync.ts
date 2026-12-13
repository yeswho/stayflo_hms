'use server';

import type { ClerkResyncSummary } from './service/clerkResync';
import type { ActionResult } from '@/server/action';
import type { OrgContext } from '@/server/tenant';
import { unstable_rethrow } from 'next/navigation';
import { toFailure } from '@/server/action';
import { recordAudit } from '@/server/audit';
import { withSystem, withTenant } from '@/server/db';
import { DomainError } from '@/server/errors';
import { can, ORG_ROLE } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';
import { applyClerkSnapshot } from './service/clerkResync';
import { loadClerkSnapshot } from './service/clerkSnapshot';

// Staff page "Sync from Clerk" (ARCHITECTURE §6.3, tenancy mirror). Like the webhook it writes the
// mirror tables, which stayflo_app may only read, so it runs in withSystem() rather than through
// action(). It keeps action()'s guarantees by hand: tenant from Clerk auth(), org admins only (audited
// denial), Clerk read before any transaction, and one audit row in the same transaction as the writes.

const NAME = 'staff.sync_clerk';

export async function syncMembersFromClerk(): Promise<ActionResult<ClerkResyncSummary>> {
  let ctx: OrgContext | undefined;
  try {
    const resolved = await requireOrgContext();
    ctx = resolved;
    if (resolved.orgRole !== ORG_ROLE.ADMIN || !can(resolved, 'staff.manage')) {
      await withTenant(resolved, tx => recordAudit(tx, resolved, { action: 'staff.manage', outcome: 'denied', reason: NAME }));
      throw new DomainError('FORBIDDEN', 'Only organization admins can sync members from Clerk.');
    }

    const snapshot = await loadClerkSnapshot(resolved.orgId);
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
