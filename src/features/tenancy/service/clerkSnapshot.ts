import type { ClerkSnapshot } from './clerkResync';
import { clerkClient } from '@clerk/nextjs/server';
import { DomainError } from '@/server/errors';
import 'server-only';

// Reads one organization and all its memberships from Clerk's API, shaped like the webhook payloads
// `applyClerkSnapshot()` replays. Used by the staff page's "Sync from Clerk" and the platform admin's re-sync.

const PAGE = 100;

/** Throws CONFLICT (`fieldErrors.clerk: ['unreachable']`) when Clerk can't be reached. */
export async function loadClerkSnapshot(orgId: string): Promise<ClerkSnapshot> {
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
