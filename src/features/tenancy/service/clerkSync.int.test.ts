import type { TestDb } from '@tests/support/db';
import { membershipEvent, minutes, orgDeletedEvent, orgEvent } from '@tests/support/clerk';
import { createTestDb } from '@tests/support/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { applyClerkEvent } from '@/features/tenancy';
import { organization, orgMember, property, propertyMember } from '../schema';

describe('applyClerkEvent (Clerk → tenancy mirror)', () => {
  let t: TestDb;

  const apply = (event: { type: string; data: unknown }) => t.db.transaction(tx => applyClerkEvent(tx, event));

  // Mirror state without our own bookkeeping timestamps, so two states can be compared for equality.
  const snapshot = async () => ({
    organizations: (await t.db.select().from(organization).orderBy(organization.id))
      .map(({ createdAt, updatedAt, deletedAt, ...row }) => ({ ...row, deleted: deletedAt !== null })),
    members: (await t.db.select().from(orgMember).orderBy(orgMember.orgId, orgMember.userId))
      .map(({ createdAt, updatedAt, ...row }) => row),
  });

  beforeAll(async () => {
    t = await createTestDb();
  });

  beforeEach(async () => {
    await t.resetDb();
  });

  afterAll(async () => {
    await t.close();
  });

  describe('organizations', () => {
    it('creates the organization from organization.created', async () => {
      await expect(apply(orgEvent('organization.created'))).resolves.toBe('org_upserted');

      const { organizations } = await snapshot();

      expect(organizations).toEqual([
        expect.objectContaining({ id: 'org_himalaya', name: 'Himalaya Hotels', slug: 'himalaya-hotels', status: 'active' }),
      ]);
    });

    it('reaches the same state when every event is delivered twice', async () => {
      const events = [
        orgEvent('organization.created'),
        orgEvent('organization.updated', { name: 'Himalaya Hotel Group', updatedAt: minutes(5) }),
        membershipEvent('organizationMembership.created', { createdAt: minutes(6), updatedAt: minutes(6) }),
        membershipEvent('organizationMembership.updated', { role: 'org:admin', createdAt: minutes(6), updatedAt: minutes(7) }),
      ];
      for (const event of events) {
        await apply(event);
      }
      const once = await snapshot();

      for (const event of events) {
        await apply(event);
      }

      expect(await snapshot()).toEqual(once);
      expect(once.organizations[0]).toMatchObject({ name: 'Himalaya Hotel Group' });
      expect(once.members[0]).toMatchObject({ clerkRole: 'org:admin', status: 'active' });
    });

    it('ignores an update older than the stored one', async () => {
      await apply(orgEvent('organization.updated', { name: 'New name', updatedAt: minutes(10) }));

      await expect(apply(orgEvent('organization.created', { name: 'Old name' }))).resolves.toBe('org_stale');

      expect((await snapshot()).organizations[0]).toMatchObject({ name: 'New name' });
    });

    it('never changes a status set by StayFlo', async () => {
      await apply(orgEvent('organization.created'));
      await t.db.update(organization).set({ status: 'suspended' });

      await apply(orgEvent('organization.updated', { name: 'Renamed', updatedAt: minutes(1) }));

      expect((await snapshot()).organizations[0]).toMatchObject({ name: 'Renamed', status: 'suspended' });
    });

    it('marks a deleted organization, frees its slug and removes its members', async () => {
      await apply(orgEvent('organization.created'));
      await apply(membershipEvent('organizationMembership.created'));

      await expect(apply(orgDeletedEvent())).resolves.toBe('org_deleted');

      const { organizations, members } = await snapshot();

      expect(organizations[0]).toMatchObject({ status: 'deleted', slug: null, deleted: true });
      expect(members[0]).toMatchObject({ status: 'removed' });
    });

    it('keeps a deleted organization deleted when late events arrive', async () => {
      await apply(orgEvent('organization.created'));
      await apply(orgDeletedEvent());

      await expect(apply(orgEvent('organization.updated', { updatedAt: minutes(60) }))).resolves.toBe('org_stale');
      await expect(apply(membershipEvent('organizationMembership.created'))).resolves.toBe('member_stale');

      const { organizations, members } = await snapshot();

      expect(organizations[0]).toMatchObject({ status: 'deleted' });
      expect(members).toEqual([]);
    });

    it('handles a deletion that arrives before the creation', async () => {
      await apply(orgDeletedEvent());

      await expect(apply(orgEvent('organization.created'))).resolves.toBe('org_stale');

      expect((await snapshot()).organizations[0]).toMatchObject({ id: 'org_himalaya', status: 'deleted' });
    });
  });

  describe('memberships', () => {
    it('creates the member, and the organization if its own event has not arrived yet', async () => {
      await expect(apply(membershipEvent('organizationMembership.created'))).resolves.toBe('member_written');

      const { organizations, members } = await snapshot();

      expect(organizations).toHaveLength(1);
      expect(members).toEqual([
        expect.objectContaining({
          orgId: 'org_himalaya',
          userId: 'user_sita',
          clerkMembershipId: 'orgmem_1',
          clerkRole: 'org:member',
          displayName: 'Sita Sharma',
          email: 'sita@example.com',
          status: 'active',
        }),
      ]);
    });

    it('stores no email when the identifier is not an email address', async () => {
      await apply(membershipEvent('organizationMembership.created', { identifier: '+9779800000000', firstName: null, lastName: null }));

      expect((await snapshot()).members[0]).toMatchObject({ email: null, displayName: null });
    });

    it('applies a newer role change and ignores an older one', async () => {
      await apply(membershipEvent('organizationMembership.created'));
      await apply(membershipEvent('organizationMembership.updated', { role: 'org:admin', updatedAt: minutes(10) }));

      await expect(
        apply(membershipEvent('organizationMembership.updated', { role: 'org:member', updatedAt: minutes(5) })),
      ).resolves.toBe('member_stale');

      expect((await snapshot()).members[0]).toMatchObject({ clerkRole: 'org:admin' });
    });

    it('removes a member and does not revive them from a late update', async () => {
      await apply(membershipEvent('organizationMembership.created'));

      await expect(apply(membershipEvent('organizationMembership.deleted'))).resolves.toBe('member_removed');

      await expect(
        apply(membershipEvent('organizationMembership.updated', { updatedAt: minutes(30) })),
      ).resolves.toBe('member_stale');

      expect((await snapshot()).members[0]).toMatchObject({ status: 'removed' });
    });

    it('deletes the member\'s property roles when the membership or the organization is deleted', async () => {
      await apply(membershipEvent('organizationMembership.created'));
      await apply(membershipEvent('organizationMembership.created', { id: 'orgmem_2', userId: 'user_ram' }));
      const [hotel] = await t.db.insert(property)
        .values({ orgId: 'org_himalaya', slug: 'kathmandu', name: 'Kathmandu', currentBusinessDate: '2026-12-07' })
        .returning({ id: property.id });
      await t.db.insert(propertyMember).values([
        { orgId: 'org_himalaya', propertyId: hotel!.id, userId: 'user_sita', role: 'front_desk', grantedBy: 'user_owner' },
        { orgId: 'org_himalaya', propertyId: hotel!.id, userId: 'user_ram', role: 'front_desk', grantedBy: 'user_owner' },
      ]);

      await apply(membershipEvent('organizationMembership.deleted'));

      expect(await t.db.select({ userId: propertyMember.userId }).from(propertyMember)).toEqual([{ userId: 'user_ram' }]);

      await apply(orgDeletedEvent());

      expect(await t.db.select().from(propertyMember)).toEqual([]);
    });

    it('records a deletion that arrives before the creation', async () => {
      await apply(membershipEvent('organizationMembership.deleted'));

      await expect(apply(membershipEvent('organizationMembership.created'))).resolves.toBe('member_stale');

      expect((await snapshot()).members[0]).toMatchObject({ status: 'removed' });
    });

    it('reactivates a user who is removed and later invited again', async () => {
      await apply(membershipEvent('organizationMembership.created'));
      await apply(membershipEvent('organizationMembership.deleted'));

      await apply(membershipEvent('organizationMembership.created', { id: 'orgmem_2', createdAt: minutes(60), updatedAt: minutes(60) }));

      expect((await snapshot()).members[0]).toMatchObject({ clerkMembershipId: 'orgmem_2', status: 'active' });
    });
  });

  it('ignores event types the mirror does not handle', async () => {
    await expect(apply({ type: 'user.created', data: { id: 'user_1' } })).resolves.toBe('ignored');
    expect(await snapshot()).toEqual({ organizations: [], members: [] });
  });

  it('throws on a handled event with an unexpected shape, so the webhook returns 500 and Svix retries', async () => {
    await expect(apply({ type: 'organization.created', data: { id: 'org_x' } })).rejects.toThrow();
  });
});
