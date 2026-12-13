import type { ClerkResyncSummary } from '@/features/tenancy/server';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { PlatformContext } from '@/server/platform';
import { eq } from 'drizzle-orm';
import { organization } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import 'server-only';

// Superadmin actions on a hotel group (ARCHITECTURE §8.4). Suspension is ours, not Clerk's: the webhook
// mirror never touches `status`, and `action()` refuses every tenant write while it isn't `active`.

type Audit = (entry: AuditEntry) => Promise<void>;

async function lockOrg(tx: DbExecutor, id: string) {
  const [org] = await tx.select({ id: organization.id, name: organization.name, status: organization.status }).from(organization).where(eq(organization.id, id)).for('update');
  if (!org) {
    throw new DomainError('NOT_FOUND', 'This organization does not exist.', { fieldErrors: { id: ['not_found'] } });
  }
  return org;
}

export async function suspendOrg(ctx: PlatformContext, tx: DbExecutor, input: { id: string; reason: string }, audit: Audit) {
  const org = await lockOrg(tx, input.id);
  if (org.status !== 'active') {
    throw new DomainError('CONFLICT', `This organization is ${org.status}.`, { fieldErrors: { id: [org.status] } });
  }
  await tx
    .update(organization)
    .set({ status: 'suspended', suspendedAt: new Date(), suspendedReason: input.reason, suspendedBy: ctx.userId })
    .where(eq(organization.id, org.id));
  await audit({ action: 'tenant.suspend', entityType: 'organization', entityId: org.id, before: { status: 'active' }, after: { status: 'suspended' }, reason: input.reason });
  return { id: org.id, status: 'suspended' as const };
}

export async function reactivateOrg(tx: DbExecutor, input: { id: string }, audit: Audit) {
  const org = await lockOrg(tx, input.id);
  if (org.status !== 'suspended') {
    throw new DomainError('CONFLICT', `This organization is ${org.status}.`, { fieldErrors: { id: [org.status] } });
  }
  await tx
    .update(organization)
    .set({ status: 'active', suspendedAt: null, suspendedReason: null, suspendedBy: null })
    .where(eq(organization.id, org.id));
  await audit({ action: 'tenant.reactivate', entityType: 'organization', entityId: org.id, before: { status: 'suspended' }, after: { status: 'active' } });
  return { id: org.id, status: 'active' as const };
}

/** Records a re-sync the action has applied (the Clerk read happens before the transaction). */
export async function auditResync(id: string, summary: ClerkResyncSummary, members: number, audit: Audit) {
  await audit({ action: 'tenant.resync_clerk', entityType: 'organization', entityId: id, after: { ...summary, members } });
  return summary;
}
