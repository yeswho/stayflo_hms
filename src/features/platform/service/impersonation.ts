import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { PlatformContext } from '@/server/platform';
import { clerkClient } from '@clerk/nextjs/server';
import { and, eq } from 'drizzle-orm';
import { organization, orgMember } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { IMPERSONATION_LINK_SECONDS, IMPERSONATION_SESSION_SECONDS } from '../tenantModel';
import 'server-only';

// Support signs in as a hotel user (FR-17.4, ADR-020). Clerk issues an actor token: a one-time sign-in link
// whose session carries `act.sub` = the support user. From there the tenant kernel takes over:
// `requireTenant()` reads the actor, `action()` records it as `impersonator_user_id` on every audit row and
// refuses the permissions in BLOCKED_WHILE_IMPERSONATING, and the dashboard shows the impersonation banner.

type Audit = (entry: AuditEntry) => Promise<void>;

/** Asks Clerk for the sign-in link. Throws CONFLICT (`fieldErrors.clerk`) when Clerk refuses or can't be reached. */
async function createActorLink(userId: string, actorId: string): Promise<{ url: string; tokenId: string }> {
  try {
    const client = await clerkClient();
    const token = await client.actorTokens.create({
      userId,
      actor: { sub: actorId },
      expiresInSeconds: IMPERSONATION_LINK_SECONDS,
      sessionMaxDurationInSeconds: IMPERSONATION_SESSION_SECONDS,
    });
    if (!token.url) {
      throw new Error('Clerk returned an actor token without a URL');
    }
    return { url: token.url, tokenId: token.id };
  } catch (error) {
    throw new DomainError('CONFLICT', 'Clerk could not create the sign-in link. Check that impersonation is enabled for this Clerk instance.', { fieldErrors: { clerk: ['impersonation'] }, cause: error });
  }
}

/**
 * Checks the person is an active member of a live group, audits the start (with the reason) and only then asks
 * Clerk for the link, as the last step: if Clerk refuses, the transaction rolls back and nothing is recorded;
 * if it succeeds, the audit row commits with it. The link is returned to the support user only, never stored.
 */
export async function startImpersonation(
  ctx: PlatformContext,
  tx: DbExecutor,
  input: { id: string; userId: string; reason: string },
  audit: Audit,
) {
  if (input.userId === ctx.userId) {
    throw new DomainError('VALIDATION_ERROR', 'You cannot impersonate yourself.', { fieldErrors: { userId: ['self'] } });
  }
  const [org] = await tx.select({ status: organization.status }).from(organization).where(eq(organization.id, input.id));
  if (!org) {
    throw new DomainError('NOT_FOUND', 'This organization does not exist.', { fieldErrors: { id: ['not_found'] } });
  }
  if (org.status === 'deleted') {
    throw new DomainError('CONFLICT', 'This organization was deleted.', { fieldErrors: { id: ['deleted'] } });
  }
  const [member] = await tx
    .select({ name: orgMember.displayName, email: orgMember.email, status: orgMember.status, clerkRole: orgMember.clerkRole })
    .from(orgMember)
    .where(and(eq(orgMember.orgId, input.id), eq(orgMember.userId, input.userId)));
  if (!member || member.status !== 'active') {
    throw new DomainError('CONFLICT', 'This person is not an active member of the organization.', { fieldErrors: { userId: ['not_member'] } });
  }

  await audit({
    action: 'tenant.impersonate',
    entityType: 'organization',
    entityId: input.id,
    after: {
      userId: input.userId,
      name: member.name,
      clerkRole: member.clerkRole,
      linkMinutes: IMPERSONATION_LINK_SECONDS / 60,
      sessionMinutes: IMPERSONATION_SESSION_SECONDS / 60,
    },
    reason: input.reason,
  });

  const link = await createActorLink(input.userId, ctx.userId);
  return {
    url: link.url,
    userName: member.name ?? member.email ?? input.userId,
    linkMinutes: IMPERSONATION_LINK_SECONDS / 60,
    sessionMinutes: IMPERSONATION_SESSION_SECONDS / 60,
  };
}
