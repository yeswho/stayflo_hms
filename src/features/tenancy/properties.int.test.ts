import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { orgEvent } from '@tests/support/clerk';
import { createTestDb } from '@tests/support/db';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, businessDay, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { requireTenant, requireTenantPage } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { createProperty, setPropertyActive, updatePropertySettings } from './actions';
import { applyClerkEvent } from './service/clerkSync';

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const OTHER_ORG = 'org_other';
const as = (userId: string, orgRole = 'org:member', orgId = ORG) => {
  h.session = { userId, orgId, orgRole };
};

const settings = {
  name: 'Hotel Kathmandu',
  timezone: 'Asia/Kathmandu',
  fiscalCalendar: 'nepal',
  country: 'NP',
  checkinTime: '14:00',
  checkoutTime: '12:00',
  nightAuditTime: '',
  taxId: '',
  address: { line1: '', city: 'Kathmandu', district: '', province: 'Bagmati', postalCode: '' },
};
const newProperty = (overrides: Record<string, unknown> = {}) =>
  ({ input: { ...settings, slug: 'kathmandu', currency: 'NPR', ...overrides }, idempotencyKey: crypto.randomUUID() });

const is404 = (error: unknown) => (error as { digest?: string }).digest?.includes('404') ?? false;

describe('properties (Unit 0.6)', () => {
  const db = () => h.testDb!.db;
  let pokhara: string;

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    const member = (orgId: string, userId: string, clerkRole = 'org:member') =>
      ({ orgId, userId, clerkRole, clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 });

    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 }, { id: OTHER_ORG, name: 'Other', clerkUpdatedAt: 1 }]);
      await tx.insert(orgMember).values([member(ORG, 'user_owner', 'org:admin'), member(ORG, 'user_gm'), member(ORG, 'user_fd'), member(OTHER_ORG, 'user_other_admin', 'org:admin')]);
      const [row] = await tx.insert(property)
        .values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: '2026-12-01' })
        .returning({ id: property.id });
      pokhara = row!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'user_owner' },
        { orgId: ORG, propertyId: pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'user_owner' },
      ]);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  describe('create', () => {
    it('creates the property and opens its first business day at today in Kathmandu (+05:45)', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-06T18:20:00Z')); // 00:05 on 7 Dec in Kathmandu, still 6 Dec in UTC
      as('user_owner', 'org:admin');

      const result = await createProperty(newProperty());

      expect(result).toEqual({ ok: true, data: { id: expect.any(String), slug: 'kathmandu', businessDate: '2026-12-07' } });

      const id = result.ok ? result.data.id : '';
      const [row] = await db().select().from(property).where(eq(property.id, id));

      expect(row).toMatchObject({ currentBusinessDate: '2026-12-07', createdBy: 'user_owner', taxId: null, address: { city: 'Kathmandu', province: 'Bagmati' } });
      expect(await db().select().from(businessDay).where(eq(businessDay.propertyId, id))).toEqual([
        expect.objectContaining({ businessDate: '2026-12-07', status: 'open', orgId: ORG }),
      ]);
      expect(await db().select().from(auditLog).where(eq(auditLog.action, 'property.created'))).toEqual([
        expect.objectContaining({ propertyId: id, entityId: id, actorUserId: 'user_owner' }),
      ]);
    });

    it('seeds the date from the property\'s own time zone, not the server\'s', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-07T02:00:00Z'));
      as('user_owner', 'org:admin');

      expect(await createProperty(newProperty({ slug: 'new-york', timezone: 'America/New_York' }))).toMatchObject({ ok: true, data: { businessDate: '2026-12-06' } });
    });

    it('works before the Clerk webhook created the organization row, and the webhook later fills it in', async () => {
      as('user_founder', 'org:admin', 'org_new'); // no organization row for org_new yet

      expect(await createProperty(newProperty())).toMatchObject({ ok: true });
      expect(await db().select({ name: organization.name }).from(organization).where(eq(organization.id, 'org_new'))).toEqual([{ name: 'org_new' }]);

      await systemTransaction(db(), tx => applyClerkEvent(tx, orgEvent('organization.created', { id: 'org_new', name: 'Everest Group', slug: 'everest' })));

      expect(await db().select({ name: organization.name }).from(organization).where(eq(organization.id, 'org_new'))).toEqual([{ name: 'Everest Group' }]);
    });

    it('lets only an org admin create a property', async () => {
      as('user_gm'); // has property.settings.manage at Pokhara, but isn't an org admin

      expect(await createProperty(newProperty())).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

      as('user_fd'); // no property.settings.manage anywhere: refused and audited by action()

      expect(await createProperty(newProperty())).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await db().select({ actor: auditLog.actorUserId }).from(auditLog).where(eq(auditLog.outcome, 'denied'))).toEqual([{ actor: 'user_fd' }]);
      expect(await db().select().from(property).where(eq(property.slug, 'kathmandu'))).toEqual([]);
    });

    it('rejects a slug already used in the org, but not one used by another org', async () => {
      as('user_owner', 'org:admin');

      expect(await createProperty(newProperty({ slug: 'pokhara' }))).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', fieldErrors: { slug: ['taken'] } },
      });

      as('user_other_admin', 'org:admin', OTHER_ORG);

      expect(await createProperty(newProperty({ slug: 'pokhara' }))).toMatchObject({ ok: true });
    });

    it('rejects reserved and malformed slugs, unknown time zones and a bad PAN', async () => {
      as('user_owner', 'org:admin');

      for (const [overrides, field] of [
        [{ slug: 'staff' }, 'slug'],
        [{ slug: 'properties' }, 'slug'],
        [{ slug: 'Hotel Yak' }, 'slug'],
        [{ timezone: 'Nepal/Pokhara' }, 'timezone'],
        [{ taxId: '12345' }, 'taxId'],
        [{ checkinTime: '25:00' }, 'checkinTime'],
      ] as const) {
        const result = await createProperty(newProperty(overrides));

        expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
        expect(result.ok ? {} : result.error.fieldErrors).toHaveProperty(field);
      }
    });

    it('creates once when the same submission is retried', async () => {
      as('user_owner', 'org:admin');
      const call = newProperty();

      const [first, second] = [await createProperty(call), await createProperty(call)];

      expect(second).toEqual(first);
      expect(await db().select().from(property).where(eq(property.slug, 'kathmandu'))).toHaveLength(1);
    });
  });

  describe('settings', () => {
    const atPokhara = (input: Record<string, unknown>) => ({ input: { ...settings, name: 'Pokhara', ...input }, propertySlug: 'pokhara', propertyId: pokhara });

    it('lets the GM update settings, auditing only what changed; the business date stays put', async () => {
      as('user_gm');

      expect(await updatePropertySettings(atPokhara({ timezone: 'Asia/Kolkata', taxId: '600123456' }))).toMatchObject({ ok: true });

      const [row] = await db().select().from(property).where(eq(property.id, pokhara));

      expect(row).toMatchObject({ timezone: 'Asia/Kolkata', taxId: '600123456', currentBusinessDate: '2026-12-01', slug: 'pokhara', currency: 'NPR' });

      const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'property.settings_updated'));

      expect(entry?.before).toEqual({ timezone: 'Asia/Kathmandu', taxId: null, address: {} });
      expect(entry?.after).toEqual({ timezone: 'Asia/Kolkata', taxId: '600123456', address: { city: 'Kathmandu', province: 'Bagmati' } });
    });

    it('ignores attempts to change the slug or currency through settings', async () => {
      as('user_owner', 'org:admin');

      expect(await updatePropertySettings(atPokhara({ slug: 'hijacked', currency: 'USD' }))).toMatchObject({ ok: true });
      expect(await db().select({ slug: property.slug, currency: property.currency }).from(property).where(eq(property.id, pokhara))).toEqual([{ slug: 'pokhara', currency: 'NPR' }]);
    });

    it('refuses front desk staff, and audits it', async () => {
      as('user_fd');

      expect(await updatePropertySettings(atPokhara({ name: 'Renamed' }))).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await db().select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.outcome, 'denied'))).toEqual([{ action: 'property.settings.manage' }]);
    });
  });

  describe('deactivate', () => {
    it('lets an org admin deactivate and reactivate; while inactive the property is unreachable', async () => {
      as('user_owner', 'org:admin');

      expect(await setPropertyActive({ input: { propertyId: pokhara, active: false } })).toMatchObject({ ok: true });

      as('user_gm');

      await expect(requireTenant('pokhara')).rejects.toMatchObject({ code: 'NOT_FOUND' });

      as('user_owner', 'org:admin');
      await setPropertyActive({ input: { propertyId: pokhara, active: true } });
      as('user_gm');

      await expect(requireTenant('pokhara')).resolves.toMatchObject({ propertyId: pokhara, role: 'general_manager' });
    });

    it('refuses a GM', async () => {
      as('user_gm');

      expect(await setPropertyActive({ input: { propertyId: pokhara, active: false } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    });

    it('can\'t reach another org\'s property', async () => {
      as('user_other_admin', 'org:admin', OTHER_ORG);

      expect(await setPropertyActive({ input: { propertyId: pokhara, active: false } })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      expect(await db().select({ isActive: property.isActive }).from(property).where(eq(property.id, pokhara))).toEqual([{ isActive: true }]);
    });
  });

  describe('property routes: /dashboard/[propertySlug]', () => {
    it('resolves a granted property, with the role', async () => {
      as('user_fd');

      await expect(requireTenantPage('pokhara')).resolves.toMatchObject({ propertyId: pokhara, role: 'front_desk', businessDate: '2026-12-01' });
    });

    it('returns 404 for another org\'s slug, even when this org has no property by that name', async () => {
      as('user_other_admin', 'org:admin', OTHER_ORG);

      await expect(requireTenantPage('pokhara')).rejects.toSatisfy(is404);
    });

    it('returns 404, not 403, to a member without a grant on the property', async () => {
      await systemTransaction(db(), tx => tx.delete(propertyMember).where(eq(propertyMember.userId, 'user_fd')));
      as('user_fd');

      await expect(requireTenantPage('pokhara')).rejects.toSatisfy(is404);
    });
  });

  describe('business_day invariants', () => {
    it('allows only one open or auditing day per property', async () => {
      await expect(systemTransaction(db(), tx => tx.insert(businessDay).values({ orgId: ORG, propertyId: pokhara, businessDate: '2026-12-01' }).then(() => tx.insert(businessDay).values({ orgId: ORG, propertyId: pokhara, businessDate: '2026-12-02' })))).rejects.toThrow();

      await systemTransaction(db(), async (tx) => {
        await tx.insert(businessDay).values({ orgId: ORG, propertyId: pokhara, businessDate: '2026-11-30', status: 'closed' });
        await tx.insert(businessDay).values({ orgId: ORG, propertyId: pokhara, businessDate: '2026-12-01' });
      });

      expect(await db().select().from(businessDay).where(eq(businessDay.propertyId, pokhara))).toHaveLength(2);
    });
  });
});
