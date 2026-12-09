// Pure ordering rules for mirroring Clerk memberships. Svix delivers at least once and in no
// guaranteed order, so every write is checked against what is already stored.

export type StoredMembership = {
  clerkMembershipId: string;
  status: 'active' | 'removed';
  clerkCreatedAt: number;
  clerkUpdatedAt: number;
};

export type IncomingMembership = {
  clerkMembershipId: string;
  clerkCreatedAt: number;
  clerkUpdatedAt: number;
  deleted: boolean;
};

/**
 * Whether an incoming membership event should overwrite the stored row for the same (org, user).
 * - Same membership: a deletion is terminal; otherwise the newer `updated_at` wins (equal = replay, harmless).
 * - Different membership (user removed and re-added): the one created later wins.
 */
export function shouldApplyMembership(stored: StoredMembership | undefined, incoming: IncomingMembership): boolean {
  if (!stored) {
    return true;
  }

  if (stored.clerkMembershipId === incoming.clerkMembershipId) {
    if (stored.status === 'removed') {
      return false;
    }
    return incoming.deleted || incoming.clerkUpdatedAt >= stored.clerkUpdatedAt;
  }

  return incoming.clerkCreatedAt > stored.clerkCreatedAt;
}
