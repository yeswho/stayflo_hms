import type { DbExecutor } from './tx';
import { eq } from 'drizzle-orm';
import { organization } from '@/models/Schema';
import { DomainError } from './errors';
import 'server-only';

/**
 * Every tenant write stops while the group is suspended (or deleted): staff writes through action(), guest
 * orders through guestAction() (ARCHITECTURE §8.4). A group without a row yet (the Clerk webhook hasn't
 * arrived) is new, so active.
 */
export async function assertOrgActive(tx: DbExecutor, orgId: string) {
  const [org] = await tx.select({ status: organization.status }).from(organization).where(eq(organization.id, orgId));
  if (org && org.status !== 'active') {
    throw new DomainError('TENANT_SUSPENDED', 'This hotel group is suspended. You can view records but not change them; contact StayFlo support.');
  }
}
