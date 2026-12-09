import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportIssue } from '@/features/housekeeping/actions';
import { blockTicketRoom, createTicket, setTicketStatus, updateTicket } from '@/features/maintenance/actions';
import { getTickets } from '@/features/maintenance/queries';
import { createReservation } from '@/features/reservations/actions';
import { guest, hkTask, maintenanceTicket, organization, orgMember, property, propertyMember, ratePlan, ratePrice, room, roomAssignment, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Maintenance tickets end to end (Unit 3.3): reporting, the flow, taking the room out of order and back,
// and the ticket an attendant's reported issue opens, against one in-process database.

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

describe('maintenance tickets (Unit 3.3)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', bar: '', asha: '' };
  const rooms: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_fom', 'user_na', 'user_hks', 'user_hka', 'user_hka2'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_na', role: 'night_auditor', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hks', role: 'hk_supervisor', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hka', role: 'hk_attendant', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hka2', role: 'hk_attendant', grantedBy: 'x' },
      ]);
      const [type] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      ids.dlx = type!.id;
      const created = await tx.insert(room).values([
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '101', floor: '1', hkStatus: 'clean' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '102', floor: '1', hkStatus: 'clean' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '103', floor: '1', hkStatus: 'inspected' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '104', floor: '2', hkStatus: 'clean' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '105', floor: '2', hkStatus: 'clean' },
      ]).returning({ id: room.id, number: room.number });
      for (const r of created) {
        rooms[r.number] = r.id;
      }
      await tx.insert(roomTypeInventory).values(Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, stayDate: day(i), physical: 5 })));
      const [plan] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.bar = plan!.id;
      await tx.insert(ratePrice).values(Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: day(i), amountMinor: 5_000_00n })));
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', nationality: 'GB' }).returning({ id: guest.id });
      ids.asha = g!.id;
    });
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  const ticket = (input: Record<string, unknown>) => call(createTicket, { roomId: null, asset: null, title: 'Leaking tap', description: '', priority: 'normal', assignedTo: null, block: null, ...input });
  const status = (id: string, from: string, to: string) => call(setTicketStatus, { id, from, to });
  const blockOf = async (ticketId: string) => {
    const [t] = await db().select({ blockId: maintenanceTicket.blockAssignmentId }).from(maintenanceTicket).where(eq(maintenanceTicket.id, ticketId));
    return t!.blockId ? (await db().select().from(roomAssignment).where(eq(roomAssignment.id, t!.blockId)))[0]! : null;
  };
  const outOfOrder = async () => (await db().select({ ooo: roomTypeInventory.outOfOrder }).from(roomTypeInventory).where(eq(roomTypeInventory.roomTypeId, ids.dlx)).orderBy(roomTypeInventory.stayDate)).slice(0, 4).map(r => r.ooo);

  it('takes the room out of order with the ticket, and puts it back when the ticket is resolved', async () => {
    as('user_hks');
    const created = await ticket({ roomId: rooms['104'], title: 'Ceiling leak', priority: 'urgent', block: { from: day(0), to: day(3) } });

    expect(created).toMatchObject({ ok: true, data: { blocked: true } });

    const id = created.data.id as string;
    const block = await blockOf(id);

    expect(block).toMatchObject({ kind: 'block', blockType: 'out_of_order', blockReason: 'Maintenance: Ceiling leak', startDate: day(0), endDate: day(3), releasedAt: null });
    expect(await outOfOrder()).toEqual([1, 1, 1, 0]);
    expect((await getTickets(await requireTenant('pokhara')))[0]).toMatchObject({ title: 'Ceiling leak', priority: 'urgent', room: { number: '104' }, block: { from: day(0), to: day(3) } });

    expect((await status(id, 'open', 'in_progress')).ok).toBe(true);
    expect(await status(id, 'in_progress', 'resolved')).toMatchObject({ ok: true, data: { status: 'resolved', blockReleased: true } });
    expect((await blockOf(id))!.releasedAt).not.toBeNull();
    expect(await outOfOrder()).toEqual([0, 0, 0, 0]);
    expect((await getTickets(await requireTenant('pokhara')))[0]).toMatchObject({ status: 'resolved', block: null });

    const [row] = await db().select({ resolvedAt: maintenanceTicket.resolvedAt }).from(maintenanceTicket).where(eq(maintenanceTicket.id, id));

    expect(row!.resolvedAt).not.toBeNull();
  });

  it('refuses to take a room out of order when that would oversell its type', async () => {
    as('user_fom');
    // Five rooms, five stays tonight
    for (let i = 0; i < 5; i++) {
      await call(createReservation, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: day(0), departure: day(1), adults: 1, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null });
    }
    as('user_hks');

    expect(await ticket({ roomId: rooms['101'], block: { from: day(0), to: day(1) } })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await db().select().from(maintenanceTicket)).toHaveLength(0);
  });

  it('follows the flow, from the status the user saw; closed is final', async () => {
    as('user_hks');
    const id = (await ticket({ asset: 'Lift', title: 'Lift stops between floors' })).data.id as string;

    expect((await status(id, 'open', 'resolved')).ok).toBe(true);
    // The fix didn't hold
    expect((await status(id, 'resolved', 'in_progress')).ok).toBe(true);
    expect(await status(id, 'open', 'resolved')).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['in_progress'] } } });
    expect((await status(id, 'in_progress', 'closed')).ok).toBe(true);
    expect(await status(id, 'closed', 'open')).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await call(updateTicket, { id, title: 'Lift', description: null, priority: 'low', assignedTo: null })).toMatchObject({ ok: false, error: { fieldErrors: { status: ['closed'] } } });
  });

  it('closing a ticket also ends the block it put on later', async () => {
    as('user_hks');
    const id = (await ticket({ roomId: rooms['102'], title: 'Broken window' })).data.id as string;

    expect((await call(blockTicketRoom, { id, from: day(1), to: day(4) })).ok).toBe(true);
    expect(await call(blockTicketRoom, { id, from: day(1), to: day(4) })).toMatchObject({ ok: false, error: { fieldErrors: { block: ['active'] } } });
    expect(await outOfOrder()).toEqual([0, 1, 1, 1]);
    expect(await status(id, 'open', 'closed')).toMatchObject({ ok: true, data: { blockReleased: true } });
    expect(await outOfOrder()).toEqual([0, 0, 0, 0]);
  });

  it('lets anyone with maintenance.create report, but only managers assign, block and move tickets', async () => {
    as('user_hka');

    expect((await ticket({ roomId: rooms['103'], title: 'Lamp flickers' })).ok).toBe(true);
    expect(await ticket({ roomId: rooms['103'], block: { from: day(0), to: day(1) } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', fieldErrors: { block: ['forbidden'] } } });
    expect(await ticket({ roomId: rooms['103'], assignedTo: 'user_hks' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', fieldErrors: { assignedTo: ['forbidden'] } } });

    const [mine] = await db().select({ id: maintenanceTicket.id }).from(maintenanceTicket);

    expect(await status(mine!.id, 'open', 'in_progress')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    // A room or something named; only a room goes out of order
    expect(await ticket({})).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { roomId: [expect.any(String)] } } });

    as('user_hks');

    expect(await ticket({ asset: 'Boiler', block: { from: day(0), to: day(1) } })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await call(updateTicket, { id: mine!.id, title: 'Lamp flickers', description: null, priority: 'high', assignedTo: 'user_outsider' })).toMatchObject({ ok: false, error: { fieldErrors: { assignedTo: ['not_staff'] } } });
    expect((await call(updateTicket, { id: mine!.id, title: 'Lamp flickers', description: 'Bedside lamp', priority: 'high', assignedTo: 'user_hka2' })).ok).toBe(true);

    // The front office reports but doesn't manage
    as('user_fom');

    expect((await ticket({ asset: 'Lobby door' })).ok).toBe(true);
    expect(await status(mine!.id, 'open', 'closed')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('opens one ticket for the issue an attendant reports on a task', async () => {
    const [task] = await db().insert(hkTask).values({ orgId: ORG, propertyId: ids.pokhara, roomId: rooms['105']!, businessDate: day(0), type: 'stayover', assignedTo: 'user_hka' }).returning({ id: hkTask.id });
    as('user_hka');

    expect(await call(reportIssue, { taskId: task!.id, issue: 'Shower drains slowly' })).toMatchObject({ ok: true, data: { ticketId: expect.any(String) } });
    expect(await call(reportIssue, { taskId: task!.id, issue: 'Shower drains slowly, now flooding' })).toMatchObject({ ok: true, data: { ticketId: null } });

    const tickets = await db().select({ title: maintenanceTicket.title, roomId: maintenanceTicket.roomId, hkTaskId: maintenanceTicket.hkTaskId, createdBy: maintenanceTicket.createdBy }).from(maintenanceTicket).where(and(eq(maintenanceTicket.hkTaskId, task!.id), isNull(maintenanceTicket.closedAt)));

    expect(tickets).toEqual([{ title: 'Shower drains slowly', roomId: rooms['105'], hkTaskId: task!.id, createdBy: 'user_hka' }]);
  });
});
