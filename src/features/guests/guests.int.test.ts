import type { TestDb } from '@tests/support/db';
import type { OrgContext } from '@/server/tenant';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, guest, organization, orgMember, property, propertyMember, ratePlan, reservation, roomType } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { createGuest, listGuestIdScans, lookupGuests, openGuestIdScan, revealGuestPii, updateGuest } from './actions';
import { getGuest, searchGuests } from './queries';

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

vi.mock('@/server/storage', async importOriginal => ({
  ...await importOriginal<typeof import('@/server/storage')>(),
  presignDownload: async (_scope: unknown, _kind: unknown, ref: string) => `https://signed.test/${ref}`,
}));

const ORG = 'org_himalaya';
const OTHER_ORG = 'org_other';
const as = (userId: string, orgId = ORG) => {
  h.session = { userId, orgId, orgRole: 'org:member' };
};
/** The org context a page builds for this user (the grants decide what `can()` allows). */
const ctxOf = (role: 'front_desk' | 'revenue_manager', orgId = ORG): OrgContext =>
  ({ scope: 'org', orgId, userId: `user_${role}`, orgRole: 'org:member', impersonatorUserId: null, grants: [{ propertyId: 'p', role }], requestId: 'r' });

// Phone and nationality are required for staff; each profile gets its own number so none look like duplicates
let phones = 0;
const form = (extra: object = {}) => ({
  firstName: 'Asha',
  lastName: 'Gurung',
  email: '',
  phone: `+1555${String(++phones).padStart(6, '0')}`,
  // A Nepal group's form: local numbers get +977
  phoneCountry: 'NP',
  nationality: 'NP',
  idDocType: '',
  dob: '',
  address: { line: '', city: '', country: '' },
  company: '',
  notes: '',
  vip: false,
  marketingConsent: false,
  ...extra,
});
const create = (extra: object = {}) => createGuest({ input: form(extra), idempotencyKey: crypto.randomUUID() });
const idOf = async (extra: object = {}) => {
  const result = await create(extra);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.data.id;
};

describe('guests (Unit 2.1)', () => {
  const db = () => h.testDb!.db;

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 }, { id: OTHER_ORG, name: 'Other', clerkUpdatedAt: 1 }]);
      const members = [['user_front_desk', ORG], ['user_revenue_manager', ORG], ['user_hk_attendant', ORG], ['user_other', OTHER_ORG]] as const;
      await tx.insert(orgMember).values(members.map(([userId, orgId]) => ({ orgId, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const rows = await tx.insert(property).values([
        { orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: '2026-12-08' },
        { orgId: OTHER_ORG, slug: 'pokhara', name: 'Other', currentBusinessDate: '2026-12-08' },
      ]).returning({ id: property.id, orgId: property.orgId });
      const own = rows.find(r => r.orgId === ORG)!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: own, userId: 'user_front_desk', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: own, userId: 'user_revenue_manager', role: 'revenue_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: own, userId: 'user_hk_attendant', role: 'hk_attendant', grantedBy: 'x' },
        { orgId: OTHER_ORG, propertyId: rows.find(r => r.orgId === OTHER_ORG)!.id, userId: 'user_other', role: 'front_desk', grantedBy: 'x' },
      ]);
    });
    as('user_front_desk');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('stores email lowercased and phone normalized, and audits PII by field name only', async () => {
    const id = await idOf({ email: ' Asha@Example.COM ', phone: '980-123 4567', idDocType: 'citizenship', idDocNumber: '27-01-75-01234', passportNo: '' });

    const [row] = await db().select().from(guest).where(eq(guest.id, id));

    expect(row).toMatchObject({ email: 'asha@example.com', phone: '+9779801234567', idDocNumber: '27-01-75-01234', passportNo: null, createdBy: 'user_front_desk' });

    const [entry] = await db().select().from(auditLog).where(and(eq(auditLog.action, 'guest.create'), eq(auditLog.entityId, id)));

    expect(entry!.after).toMatchObject({ email: 'asha@example.com', idDocType: 'citizenship', piiFields: ['idDocNumber'] });
    expect(JSON.stringify(entry!.after)).not.toContain('27-01-75');
  });

  it('keeps ID scans on the profile: only this group\'s guest keys, only with guest.pii.read, every view audited', async () => {
    const scan = (n: number, org = ORG) => `b2-main:org/${org}/id_scan/00000000-0000-4000-8000-${String(n).padStart(12, '0')}.jpg`;
    const id = await idOf({ idScanKeys: [scan(1)] });

    expect((await db().select({ keys: guest.idScanKeys }).from(guest).where(eq(guest.id, id)))[0]!.keys).toEqual([scan(1)]);
    expect((await db().select({ after: auditLog.after }).from(auditLog).where(and(eq(auditLog.action, 'guest.create'), eq(auditLog.entityId, id))))[0]!.after).toMatchObject({ idScans: 1 });

    // Another group's key, a property's check-in key, or a repeat are refused
    expect(await create({ idScanKeys: [scan(2, OTHER_ORG)] })).toMatchObject({ ok: false, error: { fieldErrors: { idScanKeys: ['invalid'] } } });
    expect(await create({ idScanKeys: [`org/${ORG}/property/p/id_scan/00000000-0000-4000-8000-000000000003.jpg`] })).toMatchObject({ ok: false, error: { fieldErrors: { idScanKeys: ['invalid'] } } });
    expect(await create({ idScanKeys: [scan(4), scan(4)] })).toMatchObject({ ok: false, error: { fieldErrors: { idScanKeys: ['invalid'] } } });

    expect(await revealGuestPii({ input: { id } })).toMatchObject({ ok: true, data: { idScanKeys: [scan(1)] } });
    // Check-in lists what's on file without an audit entry; only opening one is audited
    expect(await listGuestIdScans(id)).toEqual([scan(1)]);
    expect(await listGuestIdScans('not-a-uuid')).toEqual([]);
    expect(await openGuestIdScan({ input: { id, key: scan(1) } })).toEqual({ ok: true, data: { url: `https://signed.test/${scan(1)}` } });
    expect(await openGuestIdScan({ input: { id, key: scan(9) } })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await db().select().from(auditLog).where(eq(auditLog.action, 'guest.id_scan_viewed'))).toHaveLength(1);

    // An edit that leaves the scans out keeps them; one that sends a list replaces them
    const [current] = await db().select().from(guest).where(eq(guest.id, id));
    const edit = (extra: object) => updateGuest({ input: { ...form({ phone: current!.phone }), id, ...extra } });

    expect(await edit({ lastName: 'Sherpa' })).toMatchObject({ ok: true });
    expect((await db().select({ keys: guest.idScanKeys }).from(guest).where(eq(guest.id, id)))[0]!.keys).toEqual([scan(1)]);
    expect(await edit({ idScanKeys: [scan(1), scan(5)] })).toMatchObject({ ok: true, data: { changed: true } });
    expect((await db().select({ keys: guest.idScanKeys }).from(guest).where(eq(guest.id, id)))[0]!.keys).toEqual([scan(1), scan(5)]);

    // A role without guest.pii.read can neither send scans nor open them
    as('user_revenue_manager');

    expect(await edit({ idScanKeys: [] })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await openGuestIdScan({ input: { id, key: scan(1) } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await listGuestIdScans(id)).toEqual([]);

    // Another group's staff see nothing
    as('user_front_desk', OTHER_ORG);

    expect(await listGuestIdScans(id)).toEqual([]);
  });

  it('warns about a duplicate email or phone, and creates only once the warning is acknowledged', async () => {
    const first = await idOf({ email: 'asha@example.com', phone: '+977 980 1234567' });

    const byEmail = await create({ firstName: 'A.', email: 'ASHA@example.com' });

    expect(byEmail).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { email: ['duplicate'], duplicates: [first], duplicateNames: ['Asha Gurung'] } } });

    // The same number typed the local way
    const byPhone = await create({ firstName: 'Ram', phone: '9801234567' });

    expect(byPhone).toMatchObject({ ok: false, error: { fieldErrors: { phone: ['duplicate'], duplicates: [first] } } });
    expect(await create({ firstName: 'Ram', phone: '9801234567', ignoreDuplicates: true })).toMatchObject({ ok: true });
    expect(await db().select({ id: guest.id }).from(guest)).toHaveLength(2);
  });

  it('never returns PII from queries; reveals it only with guest.pii.read, and audits each view', async () => {
    const id = await idOf({ idDocType: 'passport', passportNo: 'N1234567', visaNo: 'V-99' });

    const detail = await getGuest(ctxOf('front_desk'), id);

    expect(detail).toMatchObject({ idDocType: 'passport', piiOnFile: { idDocNumber: false, passportNo: true, visaNo: true }, canSeePii: true });
    expect(JSON.stringify(detail)).not.toMatch(/N1234567|V-99/);
    expect(await getGuest(ctxOf('revenue_manager'), id)).toMatchObject({ canSeePii: false });

    expect(await revealGuestPii({ input: { id } })).toMatchObject({ ok: true, data: { passportNo: 'N1234567', visaNo: 'V-99', idDocNumber: null } });
    expect(await db().select({ actor: auditLog.actorUserId }).from(auditLog).where(eq(auditLog.action, 'guest.pii_viewed'))).toEqual([{ actor: 'user_front_desk' }]);

    as('user_revenue_manager');

    expect(await revealGuestPii({ input: { id } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await db().select({ outcome: auditLog.outcome }).from(auditLog).where(eq(auditLog.action, 'guest.pii.read'))).toEqual([{ outcome: 'denied' }]);
  });

  it('keeps PII the update leaves out, clears what is emptied, and records only the changes', async () => {
    const phone = '+15550001234';
    const id = await idOf({ phone, idDocType: 'passport', passportNo: 'N1234567', visaNo: 'V-99' });

    expect(await updateGuest({ input: form({ id, phone, idDocType: 'passport', company: 'Everest Treks' }) })).toEqual({ ok: true, data: { id, changed: true } });
    expect(await updateGuest({ input: form({ id, phone, idDocType: 'passport', company: 'Everest Treks', visaNo: '' }) })).toEqual({ ok: true, data: { id, changed: true } });
    expect(await updateGuest({ input: form({ id, phone, idDocType: 'passport', company: 'Everest Treks' }) })).toEqual({ ok: true, data: { id, changed: false } });

    const [row] = await db().select().from(guest).where(eq(guest.id, id));

    expect(row).toMatchObject({ passportNo: 'N1234567', visaNo: null, company: 'Everest Treks' });

    const entries = await db().select({ before: auditLog.before, after: auditLog.after }).from(auditLog).where(eq(auditLog.action, 'guest.update')).orderBy(auditLog.at);

    expect(entries).toEqual([
      { before: { company: null }, after: { company: 'Everest Treks' } },
      { before: {}, after: { piiFields: ['visaNo'] } },
      { before: null, after: null },
    ]);
  });

  it('searches by name in either order, email prefix and phone typed any way, escaping wildcards', async () => {
    await idOf({ firstName: 'Asha', lastName: 'Gurung', email: 'asha@example.com', phone: '9801234567' });
    await idOf({ firstName: 'Pemba', lastName: 'Sherpa', email: 'pemba_s@trek.np', phone: '+44 20 7946 0958' });
    await idOf({ firstName: 'Ashok', lastName: 'Thapa' });
    const names = async (q: string) => (await searchGuests(ctxOf('front_desk'), { q, limit: 10 })).rows.map(r => r.firstName);

    expect(await names('ash')).toEqual(['Asha', 'Ashok']);
    expect(await names('gurung asha')).toEqual(['Asha']);
    expect(await names('Asha G')).toEqual(['Asha']);
    // Unescaped, these would match: _ any one character, % anything
    expect(await names('a_h')).toEqual([]);
    expect(await names('%')).toEqual([]);
    expect(await names('PEMBA_S@')).toEqual(['Pemba']);
    expect(await names('980123')).toEqual(['Asha']);
    expect(await names('+977 980')).toEqual(['Asha']);
    expect(await names('0044 20 79')).toEqual(['Pemba']);
    // No search: newest first
    expect(await names('')).toEqual(['Ashok', 'Pemba', 'Asha']);
  });

  it('finds a guest by the confirmation number of one of their reservations', async () => {
    const id = await idOf();
    await systemTransaction(db(), async (tx) => {
      const [p] = await tx.select({ id: property.id }).from(property).where(eq(property.orgId, ORG));
      const [t] = await tx.insert(roomType).values({ orgId: ORG, propertyId: p!.id, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      const [r] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: p!.id, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      await tx.insert(reservation).values({ orgId: ORG, propertyId: p!.id, confirmationNo: 'POK-100042', guestId: id, roomTypeId: t!.id, ratePlanId: r!.id, arrival: '2026-12-08', departure: '2026-12-09', adults: 1, source: 'phone' });
    });
    const names = async (q: string) => (await searchGuests(ctxOf('front_desk'), { q, limit: 10 })).rows.map(r => r.firstName);

    expect(await names('pok-100042')).toEqual(['Asha']);
    expect(await names('POK-1000')).toEqual(['Asha']);
    expect(await names('POK-2')).toEqual([]);
  });

  it('keeps each org\'s guests to itself', async () => {
    const id = await idOf({ email: 'asha@example.com' });
    as('user_other', OTHER_ORG);

    expect(await getGuest(ctxOf('front_desk', OTHER_ORG), id)).toBeNull();
    expect((await searchGuests(ctxOf('front_desk', OTHER_ORG), { q: 'asha', limit: 10 })).rows).toEqual([]);
    expect(await updateGuest({ input: form({ id }) })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await revealGuestPii({ input: { id } })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    // The same email is not a duplicate in another group
    expect(await create({ email: 'asha@example.com' })).toMatchObject({ ok: true });
  });

  it('looks guests up for the picker only with guest.read', async () => {
    await idOf();

    expect((await lookupGuests('gur')).map(r => r.lastName)).toEqual(['Gurung']);
    expect(await lookupGuests('g')).toEqual([]);

    as('user_hk_attendant');

    expect(await lookupGuests('gur')).toEqual([]);
    expect(await create()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});
