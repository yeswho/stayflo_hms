import type { StoredMembership } from './membershipReconcile';
import { describe, expect, it } from 'vitest';
import { shouldApplyMembership } from './membershipReconcile';

const stored: StoredMembership = { clerkMembershipId: 'm1', status: 'active', clerkCreatedAt: 100, clerkUpdatedAt: 200 };
const incoming = { clerkMembershipId: 'm1', clerkCreatedAt: 100, clerkUpdatedAt: 200, deleted: false };

describe('shouldApplyMembership', () => {
  it('applies when nothing is stored', () => {
    expect(shouldApplyMembership(undefined, incoming)).toBe(true);
  });

  it('applies a newer or equal update of the same membership', () => {
    expect(shouldApplyMembership(stored, { ...incoming, clerkUpdatedAt: 300 })).toBe(true);
    expect(shouldApplyMembership(stored, incoming)).toBe(true);
  });

  it('skips an older update of the same membership', () => {
    expect(shouldApplyMembership(stored, { ...incoming, clerkUpdatedAt: 150 })).toBe(false);
  });

  it('applies a deletion of the same membership whatever its timestamp', () => {
    expect(shouldApplyMembership(stored, { ...incoming, clerkUpdatedAt: 50, deleted: true })).toBe(true);
  });

  it('never revives a removed membership with the same id', () => {
    const removed = { ...stored, status: 'removed' as const };

    expect(shouldApplyMembership(removed, { ...incoming, clerkUpdatedAt: 999 })).toBe(false);
  });

  it('lets a re-added user (newer membership id) replace the old row', () => {
    const removed = { ...stored, status: 'removed' as const };

    expect(shouldApplyMembership(removed, { ...incoming, clerkMembershipId: 'm2', clerkCreatedAt: 500 })).toBe(true);
  });

  it('skips events about an older membership once a newer one is stored', () => {
    const newer = { ...stored, clerkMembershipId: 'm2', clerkCreatedAt: 500 };

    expect(shouldApplyMembership(newer, { ...incoming, deleted: true })).toBe(false);
  });
});
