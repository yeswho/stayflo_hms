import type { TenantContext } from '@/server/tenant';
import { and, asc, count, desc, eq, gte, inArray, lt, ne, sql, sum } from 'drizzle-orm';
import { folioPosting, guest, ratePlan, roomType } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { toDecimalString } from '@/utils/money';
import { depositStatus } from './deposits';
import { groupBlock, groupBlockDeposit, groupBlockNight, groupBlockRoom, reservation, reservationNight } from './schema';
import 'server-only';

// Group block reads (Unit 12.1). Money leaves as decimal strings in the property's currency.

export type GroupBlockRow = Awaited<ReturnType<typeof getGroupBlocks>>[number];
export type GroupBlockDetail = NonNullable<Awaited<ReturnType<typeof getGroupBlock>>>;
export type GroupChoices = Awaited<ReturnType<typeof getGroupChoices>>;

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];

/** Payments less refunds per block house account. */
async function paidByFolio(tx: Tx, ctx: TenantContext, folioIds: string[]) {
  if (folioIds.length === 0) {
    return new Map<string, bigint>();
  }
  const rows = await tx
    .select({ folioId: folioPosting.folioId, total: sql<string>`coalesce(-sum(${folioPosting.amountMinor}), 0)::text` })
    .from(folioPosting)
    .where(and(eq(folioPosting.orgId, ctx.orgId), inArray(folioPosting.folioId, folioIds), inArray(folioPosting.kind, ['payment', 'refund'])))
    .groupBy(folioPosting.folioId);
  return new Map(rows.map(r => [r.folioId, BigInt(r.total)]));
}

/**
 * The property's group blocks, soonest first: those still running (departure after the business date), or
 * with `past` the ones that ended, latest first. Each with its rooms held and used, its reservations and how
 * its deposits stand.
 */
export function getGroupBlocks(ctx: TenantContext, options: { past?: boolean } = {}) {
  return withTenant(ctx, async (tx) => {
    const blocks = await tx
      .select({
        id: groupBlock.id,
        name: groupBlock.name,
        arrival: groupBlock.arrival,
        departure: groupBlock.departure,
        releaseDate: groupBlock.releaseDate,
        status: groupBlock.status,
        folioId: groupBlock.folioId,
        contactName: groupBlock.contactName,
      })
      .from(groupBlock)
      .where(and(
        eq(groupBlock.orgId, ctx.orgId),
        eq(groupBlock.propertyId, ctx.propertyId),
        options.past ? lt(groupBlock.departure, ctx.businessDate) : gte(groupBlock.departure, ctx.businessDate),
      ))
      .orderBy(options.past ? desc(groupBlock.arrival) : asc(groupBlock.arrival))
      .limit(200);
    const ids = blocks.map(b => b.id);
    if (ids.length === 0) {
      return [];
    }
    const counts = await tx
      .select({ blockId: groupBlockNight.blockId, held: sum(groupBlockNight.held).mapWith(Number), picked: sum(groupBlockNight.picked).mapWith(Number) })
      .from(groupBlockNight)
      .where(and(eq(groupBlockNight.orgId, ctx.orgId), inArray(groupBlockNight.blockId, ids)))
      .groupBy(groupBlockNight.blockId);
    const bookings = await tx
      .select({ blockId: reservation.groupBlockId, n: count() })
      .from(reservation)
      .where(and(eq(reservation.orgId, ctx.orgId), inArray(reservation.groupBlockId, ids), ne(reservation.status, 'cancelled')))
      .groupBy(reservation.groupBlockId);
    const deposits = await tx
      .select({ id: groupBlockDeposit.id, blockId: groupBlockDeposit.blockId, dueDate: groupBlockDeposit.dueDate, amountMinor: groupBlockDeposit.amountMinor })
      .from(groupBlockDeposit)
      .where(and(eq(groupBlockDeposit.orgId, ctx.orgId), inArray(groupBlockDeposit.blockId, ids)));
    const paid = await paidByFolio(tx, ctx, blocks.map(b => b.folioId));
    const money = (minor: bigint) => toDecimalString(minor, ctx.currency);
    return blocks.map(({ folioId, ...block }) => {
      const status = depositStatus(deposits.filter(d => d.blockId === block.id), paid.get(folioId) ?? 0n, ctx.businessDate);
      const rooms = counts.find(c => c.blockId === block.id);
      return {
        ...block,
        roomNightsHeld: rooms?.held ?? 0,
        roomNightsPicked: rooms?.picked ?? 0,
        reservations: bookings.find(b => b.blockId === block.id)?.n ?? 0,
        deposits: {
          scheduled: status.lines.length > 0 ? money(status.scheduledMinor) : null,
          outstanding: money(status.outstandingMinor),
          overdue: status.overdueMinor > 0n ? money(status.overdueMinor) : null,
        },
      };
    });
  });
}

/** One group block with its rooms by type and night, its reservations (the rooming list) and its deposits. */
export function getGroupBlock(ctx: TenantContext, id: string) {
  return withTenant(ctx, async (tx) => {
    const [block] = await tx
      .select({
        id: groupBlock.id,
        name: groupBlock.name,
        ratePlanId: groupBlock.ratePlanId,
        arrival: groupBlock.arrival,
        departure: groupBlock.departure,
        releaseDate: groupBlock.releaseDate,
        status: groupBlock.status,
        releasedAt: groupBlock.releasedAt,
        folioId: groupBlock.folioId,
        contactName: groupBlock.contactName,
        contactEmail: groupBlock.contactEmail,
        contactPhone: groupBlock.contactPhone,
        notes: groupBlock.notes,
        version: groupBlock.version,
        plan: { code: ratePlan.code, name: ratePlan.name, mealPlan: ratePlan.mealPlan },
      })
      .from(groupBlock)
      .innerJoin(ratePlan, eq(ratePlan.id, groupBlock.ratePlanId))
      .where(and(eq(groupBlock.orgId, ctx.orgId), eq(groupBlock.propertyId, ctx.propertyId), eq(groupBlock.id, id)));
    if (!block) {
      return null;
    }
    const types = await tx
      .select({ roomTypeId: groupBlockRoom.roomTypeId, code: roomType.code, name: roomType.name, rateMinor: groupBlockRoom.rateMinor, sort: roomType.sort })
      .from(groupBlockRoom)
      .innerJoin(roomType, eq(roomType.id, groupBlockRoom.roomTypeId))
      .where(and(eq(groupBlockRoom.orgId, ctx.orgId), eq(groupBlockRoom.blockId, id)))
      .orderBy(asc(roomType.sort), asc(roomType.code));
    const nights = await tx
      .select({ roomTypeId: groupBlockNight.roomTypeId, night: groupBlockNight.stayDate, held: groupBlockNight.held, picked: groupBlockNight.picked })
      .from(groupBlockNight)
      .where(and(eq(groupBlockNight.orgId, ctx.orgId), eq(groupBlockNight.blockId, id)))
      .orderBy(asc(groupBlockNight.stayDate));
    const bookings = await tx
      .select({
        id: reservation.id,
        confirmationNo: reservation.confirmationNo,
        status: reservation.status,
        arrival: reservation.arrival,
        departure: reservation.departure,
        adults: reservation.adults,
        children: reservation.children,
        roomTypeCode: roomType.code,
        guest: { firstName: guest.firstName, lastName: guest.lastName, vip: guest.vip },
        totalMinor: sql<string>`(select coalesce(sum(${reservationNight.amountMinor}), 0)::text from ${reservationNight} where ${reservationNight.reservationId} = ${reservation.id})`,
      })
      .from(reservation)
      .innerJoin(guest, and(eq(guest.orgId, reservation.orgId), eq(guest.id, reservation.guestId)))
      .innerJoin(roomType, eq(roomType.id, reservation.roomTypeId))
      .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.groupBlockId, id)))
      .orderBy(asc(guest.lastName), asc(guest.firstName));
    const schedule = await tx
      .select({ id: groupBlockDeposit.id, dueDate: groupBlockDeposit.dueDate, amountMinor: groupBlockDeposit.amountMinor, label: groupBlockDeposit.label, remindedAt: groupBlockDeposit.remindedAt })
      .from(groupBlockDeposit)
      .where(and(eq(groupBlockDeposit.orgId, ctx.orgId), eq(groupBlockDeposit.blockId, id)));
    const paid = (await paidByFolio(tx, ctx, [block.folioId])).get(block.folioId) ?? 0n;
    const deposits = depositStatus(schedule, paid, ctx.businessDate);
    const money = (minor: bigint) => toDecimalString(minor, ctx.currency);
    // A released block can hold nights beyond its dates: a guest's extension (from the hotel's rooms)
    const dates = [...new Set(nights.map(n => n.night))].sort();
    return {
      ...block,
      currency: ctx.currency,
      businessDate: ctx.businessDate,
      dates,
      rooms: types.map(t => ({
        roomTypeId: t.roomTypeId,
        code: t.code,
        name: t.name,
        rate: money(t.rateMinor),
        nights: dates.map((night) => {
          const row = nights.find(n => n.roomTypeId === t.roomTypeId && n.night === night);
          return { night, held: row?.held ?? 0, picked: row?.picked ?? 0 };
        }),
      })),
      roomNightsHeld: nights.reduce((total, n) => total + n.held, 0),
      roomNightsPicked: nights.reduce((total, n) => total + n.picked, 0),
      reservations: bookings.map(({ totalMinor, ...b }) => ({ ...b, total: money(BigInt(totalMinor)) })),
      deposits: {
        lines: deposits.lines.map(l => ({ id: l.id, dueDate: l.dueDate, label: l.label, amount: money(l.amountMinor), paid: money(l.paidMinor), state: l.state, reminded: l.remindedAt !== null })),
        scheduled: money(deposits.scheduledMinor),
        paid: money(deposits.paidMinor),
        outstanding: money(deposits.outstandingMinor),
        overdue: money(deposits.overdueMinor),
      },
    };
  });
}

/** What a block can be made of: the property's active room types and rate plans. */
export function getGroupChoices(ctx: TenantContext) {
  return withTenant(ctx, async (tx) => {
    const types = await tx
      .select({ id: roomType.id, code: roomType.code, name: roomType.name, maxOccupancy: roomType.maxOccupancy, maxAdults: roomType.maxAdults, maxChildren: roomType.maxChildren })
      .from(roomType)
      .where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId), eq(roomType.isActive, true)))
      .orderBy(asc(roomType.sort), asc(roomType.code));
    const plans = await tx
      .select({ id: ratePlan.id, code: ratePlan.code, name: ratePlan.name })
      .from(ratePlan)
      .where(and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId), eq(ratePlan.isActive, true)))
      .orderBy(asc(ratePlan.sort), asc(ratePlan.code));
    return { types, plans };
  });
}
