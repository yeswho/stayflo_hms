import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { acknowledgePrechecks } from '@/features/night-audit/actions';
import { getNightAudit } from '@/features/night-audit/queries';
import { advanceBusinessDay } from '@/features/tenancy/service/businessDay';
import { businessDay, chargeCode, folio, folioPosting, guest, nightAuditAck, organization, orgMember, paymentIntent, property, propertyMember, ratePlan, reservation, room, roomAssignment, roomType } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Night audit pre-checks (Unit 4.9, FR-14.1): what each check lists on fixtures, acknowledgement (who,
// what, only while listed and while the day is open), and the business day's forward-only status machine.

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
const TODAY = '2026-12-07';
const day = (n: number) => addDays(TODAY, n);
type Result = { ok: boolean; data?: any; error?: any };

describe('night audit pre-checks (Unit 4.9)', () => {
  const db = () => h.testDb!.db;
  const ids: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const view = async () => getNightAudit(await requireTenant('pokhara'));
  const ack = (check: string, itemIds: string[], note: string | null = null) => call(acknowledgePrechecks, { check, itemIds, note });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_na', 'user_fd'].map(userId => ({ orgId: ORG, userId, displayName: userId === 'user_na' ? 'Sita Rai' : 'Ram', clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      const scope = { orgId: ORG, propertyId: p!.id };
      ids.pokhara = p!.id;
      await tx.insert(businessDay).values({ ...scope, businessDate: TODAY });
      await tx.insert(propertyMember).values([
        { ...scope, userId: 'user_na', role: 'night_auditor', grantedBy: 'x' },
        { ...scope, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, scope);
      const [food] = await tx.select({ id: chargeCode.id }).from(chargeCode).where(eq(chargeCode.code, 'FOOD'));
      const [type] = await tx.insert(roomType).values({ ...scope, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      const [r] = await tx.insert(room).values({ ...scope, roomTypeId: type!.id, number: '204', floor: '2', hkStatus: 'clean' }).returning({ id: room.id });
      const [plan] = await tx.insert(ratePlan).values({ ...scope, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', lastName: 'Gurung', nationality: 'NP' }).returning({ id: guest.id });
      const at = new Date('2026-12-06T10:00:00Z');
      const stamps = { confirmed: {}, checked_in: { checkedInAt: at }, checked_out: { checkedInAt: at, checkedOutAt: at }, cancelled: { cancelledAt: at, cancelReason: 'Plans changed' } };
      const book = async (no: string, status: 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled', arrival: string, departure: string) => {
        const [row] = await tx.insert(reservation).values({ ...scope, confirmationNo: no, guestId: g!.id, roomTypeId: type!.id, ratePlanId: plan!.id, arrival, departure, adults: 2, status, source: 'phone', ...stamps[status] }).returning({ id: reservation.id });
        return row!.id;
      };
      ids.late = await book('R-1', 'confirmed', day(-1), day(2)); // should have arrived yesterday
      ids.due = await book('R-2', 'confirmed', TODAY, day(1));
      await book('R-3', 'confirmed', day(1), day(2)); // tomorrow: not yet
      await book('R-4', 'cancelled', TODAY, day(1));
      ids.out = await book('R-5', 'checked_in', day(-2), TODAY);
      await book('R-6', 'checked_in', day(-1), day(1)); // stays on
      await book('R-7', 'checked_out', day(-2), TODAY);
      await tx.insert(roomAssignment).values({ ...scope, roomId: r!.id, kind: 'reservation', reservationId: ids.out, startDate: day(-2), endDate: TODAY });
      const [stayFolio] = await tx.insert(folio).values({ ...scope, reservationId: ids.out, payeeName: 'Asha Gurung' }).returning({ id: folio.id });
      const [house] = await tx.insert(folio).values({ ...scope, payeeType: 'company', payeeName: 'Staff meals' }).returning({ id: folio.id });
      const [even] = await tx.insert(folio).values({ ...scope, payeeType: 'company', payeeName: 'Settled house' }).returning({ id: folio.id });
      ids.house = house!.id;
      const charge = (folioId: string, amountMinor: bigint) => ({ ...scope, folioId, businessDate: TODAY, kind: 'charge' as const, chargeCodeId: food!.id, unitAmountMinor: amountMinor, amountMinor, currency: 'NPR', description: 'Food', createdBy: 'seed' });
      await tx.insert(folioPosting).values([charge(stayFolio!.id, 1500_00n), charge(house!.id, 800_00n), charge(even!.id, 300_00n), charge(even!.id, -300_00n)]);
      const intent = (status: 'created' | 'pending' | 'failed' | 'expired') => ({ ...scope, failure: status === 'failed' ? 'declined' : null, folioId: stayFolio!.id, provider: 'khalti' as const, amountMinor: 1500_00n, currency: 'NPR', status, testMode: true, createdBy: 'seed' });
      const intents = await tx.insert(paymentIntent).values([intent('pending'), intent('failed'), intent('expired')]).returning({ id: paymentIntent.id, status: paymentIntent.status });
      ids.intent = intents.find(i => i.status === 'pending')!.id;
    });
    as('user_na');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('lists what is still open on the business date', async () => {
    const audit = await view();

    // Five items, and the drawer not counted (Unit 15.3)
    expect(audit).toMatchObject({ businessDate: TODAY, dayStatus: 'open', outstanding: 6 });
    expect(audit.checks.cash_count).toEqual([{ id: ids.pokhara, businessDate: TODAY, acknowledged: null }]);
    expect(audit.checks.expense_waiting).toEqual([]);
    expect(audit.checks.arrival.map(a => a.confirmationNo)).toEqual(['R-1', 'R-2']);
    expect(audit.checks.arrival[0]).toMatchObject({ id: ids.late, guest: 'Asha Gurung', arrival: day(-1), roomType: 'DLX', guarantee: 'none', acknowledged: null });
    expect(audit.checks.departure).toEqual([{ id: ids.out, confirmationNo: 'R-5', guest: 'Asha Gurung', departure: TODAY, room: '204', balanceMinor: '150000', acknowledged: null }]);
    expect(audit.checks.house_folio).toEqual([{ id: ids.house, payee: 'Staff meals', balanceMinor: '80000', acknowledged: null }]);
    expect(audit.checks.payment_intent).toEqual([expect.objectContaining({ id: ids.intent, provider: 'khalti', amountMinor: '150000', reservationId: ids.out, confirmationNo: 'R-5', acknowledged: null })]);
  });

  it('records who acknowledged what, once, and only items still listed', async () => {
    expect(await ack('arrival', [ids.late!, ids.due!], 'Will be a no-show')).toMatchObject({ ok: true, data: { acknowledged: 2 } });
    // Again: nothing new
    expect(await ack('arrival', [ids.late!])).toMatchObject({ ok: true, data: { acknowledged: 0 } });
    // Not on that list (a house account isn't an arrival; a resolved item is gone)
    expect(await ack('arrival', [ids.house!])).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { itemIds: ['stale'] } } });

    const audit = await view();

    expect(audit.outstanding).toBe(4);
    expect(audit.checks.arrival[0]!.acknowledged).toMatchObject({ by: 'Sita Rai', note: 'Will be a no-show' });

    const rows = await db().select().from(nightAuditAck);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ businessDate: TODAY, check: 'arrival', acknowledgedBy: 'user_na' });

    for (const [check, id] of [['departure', ids.out], ['house_folio', ids.house], ['payment_intent', ids.intent], ['cash_count', ids.pokhara]] as const) {
      expect((await ack(check, [id!])).ok).toBe(true);
    }

    expect((await view()).outstanding).toBe(0);
    // Acknowledgements are kept as they were
    await expect(systemTransaction(db(), tx => tx.delete(nightAuditAck))).rejects.toThrow();
  });

  it('is for night auditors, and only while the day is open', async () => {
    as('user_fd');

    expect(await ack('arrival', [ids.late!])).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_na');
    await systemTransaction(db(), tx => advanceBusinessDay(tx, { orgId: ORG, propertyId: ids.pokhara! }, TODAY, 'auditing', 'user_na'));

    expect(await ack('arrival', [ids.late!])).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { businessDate: ['auditing'] } } });
    expect((await view()).dayStatus).toBe('auditing');
  });

  it('moves a business day only forward: open → auditing → closed', async () => {
    const scope = { orgId: ORG, propertyId: ids.pokhara! };
    const move = (to: 'auditing' | 'closed') => systemTransaction(db(), tx => advanceBusinessDay(tx, scope, TODAY, to, 'user_na'));
    const raw = (status: 'open' | 'auditing' | 'closed') => systemTransaction(db(), tx => tx.update(businessDay).set({ status }).where(and(eq(businessDay.propertyId, scope.propertyId), eq(businessDay.businessDate, TODAY))));
    const code = async (promise: Promise<unknown>) => promise.then(() => 'ok', (error: { cause?: { code?: string }; code?: string }) => error.cause?.code ?? error.code);

    // Can't close an open day, in the service or the database
    await expect(move('closed')).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await code(raw('closed'))).toBe('23514');

    expect(await move('auditing')).toBe('auditing');
    // A second start finds it already auditing
    await expect(move('auditing')).rejects.toMatchObject({ code: 'CONFLICT', fieldErrors: { businessDate: ['auditing'] } });
    expect(await code(raw('open'))).toBe('23514');

    expect(await move('closed')).toBe('closed');

    const [closed] = await db().select().from(businessDay).where(eq(businessDay.propertyId, scope.propertyId));

    expect(closed).toMatchObject({ status: 'closed', closedBy: 'user_na' });
    expect(closed!.closedAt).toBeInstanceOf(Date);
    expect(await code(raw('open'))).toBe('23514');
    expect(await code(systemTransaction(db(), tx => tx.update(businessDay).set({ businessDate: day(1) }).where(eq(businessDay.propertyId, scope.propertyId))))).toBe('23514');
  });
});
