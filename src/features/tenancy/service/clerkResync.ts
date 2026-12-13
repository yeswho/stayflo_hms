import type { ClerkMembershipData, ClerkOrganizationData } from '../model';
import type { DbExecutor } from '@/server/db';
import { eq } from 'drizzle-orm';
import { orgMember } from '../schema';
import { applyClerkEvent } from './clerkSync';
import 'server-only';

// "Sync from Clerk" (Staff page): rebuilds the organization and member mirror from Clerk's current
// state, for when webhooks were missed (a new or restored database, a webhook endpoint that was
// down). Every write goes through applyClerkEvent, so a sync and a webhook can never disagree.
// Property roles live only in our database: a sync never creates them, and removes them only with a
// membership that no longer exists in Clerk (as the webhook does).

/** The organization and every membership, as Clerk has them now (webhook payload shape). */
export type ClerkSnapshot = { organization: ClerkOrganizationData; memberships: ClerkMembershipData[] };

export type ClerkResyncSummary = { added: number; updated: number; removed: number; unchanged: number };

export async function applyClerkSnapshot(tx: DbExecutor, snapshot: ClerkSnapshot): Promise<ClerkResyncSummary> {
  const orgId = snapshot.organization.id;
  const summary: ClerkResyncSummary = { added: 0, updated: 0, removed: 0, unchanged: 0 };
  await applyClerkEvent(tx, { type: 'organization.updated', data: snapshot.organization });

  const stored = new Map((await tx
    .select({
      userId: orgMember.userId,
      clerkMembershipId: orgMember.clerkMembershipId,
      clerkRole: orgMember.clerkRole,
      status: orgMember.status,
      displayName: orgMember.displayName,
      email: orgMember.email,
      clerkCreatedAt: orgMember.clerkCreatedAt,
      clerkUpdatedAt: orgMember.clerkUpdatedAt,
    })
    .from(orgMember)
    .where(eq(orgMember.orgId, orgId))).map(row => [row.userId, row]));

  const inClerk = new Set<string>();
  for (const membership of snapshot.memberships) {
    const userId = membership.public_user_data.user_id;
    inClerk.add(userId);
    const before = stored.get(userId);
    const outcome = await applyClerkEvent(tx, { type: 'organizationMembership.updated', data: membership });
    if (outcome !== 'member_written') {
      summary.unchanged++;
    } else if (!before || before.status === 'removed' || before.clerkMembershipId !== membership.id) {
      summary.added++;
    } else if (before.clerkRole !== membership.role || before.clerkUpdatedAt !== membership.updated_at) {
      summary.updated++;
    } else {
      summary.unchanged++;
    }
  }

  // Active here but gone from Clerk: the deletion event that never arrived
  for (const row of stored.values()) {
    if (row.status !== 'active' || inClerk.has(row.userId)) {
      continue;
    }
    const outcome = await applyClerkEvent(tx, {
      type: 'organizationMembership.deleted',
      data: {
        id: row.clerkMembershipId,
        role: row.clerkRole,
        created_at: row.clerkCreatedAt,
        updated_at: row.clerkUpdatedAt,
        organization: snapshot.organization,
        public_user_data: { user_id: row.userId, first_name: row.displayName, last_name: null, identifier: row.email },
      },
    });
    if (outcome === 'member_removed') {
      summary.removed++;
    }
  }

  return summary;
}
