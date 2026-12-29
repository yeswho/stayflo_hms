import type { CreateGroupBlockData, PickUpData, ReleaseGroupBlockData, SaveGroupDepositsData, UpdateGroupBlockData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, gt, inArray, notInArray, sql } from 'drizzle-orm';
import { createHouseAccount } from '@/features/folio';
import { horizonEnd } from '@/features/inventory';
import { folioPosting, ratePlan, roomType, roomTypeInventory } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { toDecimalString, toMinor } from '@/utils/money';
import { groupBlock, groupBlockDeposit, groupBlockNight, groupBlockRoom } from '../schema';
import { bookerName, insertReservation } from './create';
import { adjustInventory, lockGroupBlock } from './inventory';
import 'server-only';

// Group blocks (Unit 12.1, PRD FR-24.1, ARCHITECTURE §7.10, ADR-037): rooms held per room type and night for
// a group, filled with named reservations (pick-up) and given back on the release date. A block's held rooms
// count in `room_type_inventory.sold` (taken without the overbooking allowance), so availability and the
// channel push follow; picking up moves no inventory, it uses a room the block already holds.

type Audit = (entry: AuditEntry) => Promise<void>;
type Grid = Map<string, Map<string, number>>;

const nightsOf = (arrival: string, departure: string) => Array.from({ length: daysBetween(arrival, departure) }, (_, i) => addDays(arrival, i));

/** The group's nightly price for a room type of the block; CONFLICT when the block doesn't hold that type. */
export async function groupRoomRate(tx: DbExecutor, ctx: TenantContext, blockId: string, roomTypeId: string) {
  const [room] = await tx
    .select({ rateMinor: groupBlockRoom.rateMinor })
    .from(groupBlockRoom)
    .where(and(eq(groupBlockRoom.orgId, ctx.orgId), eq(groupBlockRoom.blockId, blockId), eq(groupBlockRoom.roomTypeId, roomTypeId)));
  if (!room) {
    throw new DomainError('CONFLICT', 'The group block holds no rooms of this type.', { fieldErrors: { roomTypeId: ['not_in_block'] } });
  }
  return room.rateMinor;
}

/** The guests fit the room type (the quote's occupancy rule, Unit 1.5). */
export async function checkOccupancy(tx: DbExecutor, ctx: TenantContext, roomTypeId: string, adults: number, children: number) {
  const [type] = await tx
    .select({ isActive: roomType.isActive, maxOccupancy: roomType.maxOccupancy, maxAdults: roomType.maxAdults, maxChildren: roomType.maxChildren })
    .from(roomType)
    .where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId), eq(roomType.id, roomTypeId)));
  if (!type?.isActive) {
    throw new DomainError('NOT_FOUND', 'This room type does not exist or is inactive.', { fieldErrors: { roomTypeId: ['not_found'] } });
  }
  if (adults + children > type.maxOccupancy || adults > type.maxAdults || children > type.maxChildren) {
    throw new DomainError('CONFLICT', 'Too many guests for this room type.', { fieldErrors: { ratePlanId: ['restricted'], reasons: ['occupancy'] } });
  }
}

/**
 * Takes rooms from sale (+) or gives them back (−) on a room type's nights, in one UPDATE. Rooms taken must
 * be free without the overbooking allowance (NO_AVAILABILITY naming the nights); the capacity CHECK is the
 * backstop for a booking committed in between.
 */
async function holdRooms(tx: DbExecutor, ctx: TenantContext, roomTypeId: string, deltas: Map<string, number>) {
  const changes = [...deltas].filter(([, delta]) => delta !== 0).sort(([a], [b]) => a.localeCompare(b));
  if (changes.length === 0) {
    return;
  }
  const nights = changes.map(([night]) => night);
  const taking = changes.filter(([, delta]) => delta > 0);
  if (taking.length > 0) {
    const rows = await tx
      .select({ night: roomTypeInventory.stayDate, physical: roomTypeInventory.physical, outOfOrder: roomTypeInventory.outOfOrder, sold: roomTypeInventory.sold })
      .from(roomTypeInventory)
      .where(and(eq(roomTypeInventory.orgId, ctx.orgId), eq(roomTypeInventory.roomTypeId, roomTypeId), inArray(roomTypeInventory.stayDate, taking.map(([night]) => night))));
    const short = taking
      .filter(([night, delta]) => {
        const row = rows.find(r => r.night === night);
        return !row || row.physical - row.outOfOrder - row.sold < delta;
      })
      .map(([night]) => night);
    if (short.length > 0) {
      throw new DomainError('NO_AVAILABILITY', 'There aren\'t enough free rooms of this type on some nights.', { fieldErrors: { roomTypeId: [roomTypeId], nights: short } });
    }
  }
  const cases = sql.join(changes.map(([night, delta]) => sql`when ${night}::date then ${delta}::int`), sql` `);
  const updated = await tx
    .update(roomTypeInventory)
    .set({ sold: sql`${roomTypeInventory.sold} + (case ${roomTypeInventory.stayDate} ${cases} else 0 end)` })
    .where(and(eq(roomTypeInventory.orgId, ctx.orgId), eq(roomTypeInventory.roomTypeId, roomTypeId), inArray(roomTypeInventory.stayDate, nights)))
    .returning({ night: roomTypeInventory.stayDate });
  if (updated.length !== changes.length) {
    throw new Error(`Inventory rows missing for group block on room type ${roomTypeId}`);
  }
  // The channel push follows what is sellable (Unit 9.3)
  await emit(tx, 'ari.changed', { propertyId: ctx.propertyId, roomTypeId, from: nights[0]!, to: nights.at(-1)!, availabilityOnly: true });
}

/** The rooms an input asks for, by room type and night (zeros included), and its prices in minor units. */
function gridOf(ctx: TenantContext, input: CreateGroupBlockData) {
  const nights = nightsOf(input.arrival, input.departure);
  const grid: Grid = new Map();
  const rates = new Map<string, bigint>();
  input.rooms.forEach((room, i) => {
    const rateMinor = toMinor(room.rate, ctx.currency);
    if (rateMinor <= 0n) {
      throw new DomainError('VALIDATION_ERROR', 'The price must be above zero.', { fieldErrors: { [`rooms.${i}.rate`]: ['not_positive'] } });
    }
    rates.set(room.roomTypeId, rateMinor);
    grid.set(room.roomTypeId, new Map(nights.map((night, n) => [night, room.counts[n]!])));
  });
  return { nights, grid, rates };
}

/** What a new or changed block must satisfy whatever it held before: dates, the plan, active room types. */
async function checkBlock(tx: DbExecutor, ctx: TenantContext, input: CreateGroupBlockData, before: { arrival: string; releaseDate: string; ratePlanId: string } | null) {
  if (input.arrival < ctx.businessDate && input.arrival !== before?.arrival) {
    throw new DomainError('VALIDATION_ERROR', 'Arrival is before the business date.', { fieldErrors: { arrival: ['past'], date: [ctx.businessDate] } });
  }
  if (input.releaseDate < ctx.businessDate && input.releaseDate !== before?.releaseDate) {
    throw new DomainError('VALIDATION_ERROR', 'The release date is before the business date.', { fieldErrors: { releaseDate: ['past'], date: [ctx.businessDate] } });
  }
  const horizon = horizonEnd(ctx.businessDate);
  if (addDays(input.departure, -1) > horizon) {
    throw new DomainError('VALIDATION_ERROR', 'The block ends beyond the sellable horizon.', { fieldErrors: { departure: ['beyond_horizon'], date: [horizon] } });
  }
  if (input.ratePlanId !== before?.ratePlanId) {
    const [plan] = await tx
      .select({ isActive: ratePlan.isActive })
      .from(ratePlan)
      .where(and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId), eq(ratePlan.id, input.ratePlanId)));
    if (!plan?.isActive) {
      throw new DomainError('CONFLICT', 'This rate plan is not for sale.', { fieldErrors: { ratePlanId: ['unavailable'] } });
    }
  }
  const ids = input.rooms.map(r => r.roomTypeId);
  const types = await tx
    .select({ id: roomType.id })
    .from(roomType)
    .where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId), inArray(roomType.id, ids), eq(roomType.isActive, true)));
  const missing = ids.filter(id => !types.some(t => t.id === id));
  if (missing.length > 0) {
    throw new DomainError('NOT_FOUND', 'A room type does not exist or is inactive.', { fieldErrors: { roomTypeId: missing } });
  }
}

const header = (input: CreateGroupBlockData) => ({
  name: input.name,
  ratePlanId: input.ratePlanId,
  arrival: input.arrival,
  departure: input.departure,
  releaseDate: input.releaseDate,
  contactName: input.contactName,
  contactEmail: input.contactEmail,
  contactPhone: input.contactPhone,
  notes: input.notes,
});

const roomNights = (grid: Grid) => [...grid.values()].reduce((sum, nights) => sum + [...nights.values()].reduce((a, b) => a + b, 0), 0);

const summary = (ctx: TenantContext, grid: Grid, rates: Map<string, bigint>) => [...grid].map(([roomTypeId, nights]) => ({
  roomTypeId,
  rate: toDecimalString(rates.get(roomTypeId)!, ctx.currency),
  roomNights: [...nights.values()].reduce((a, b) => a + b, 0),
}));

/**
 * Creates a group block (`group_block.create`): its house account for deposits, its room types and nights,
 * and the rooms taken from sale, type by type in ascending id order.
 */
export async function createGroupBlock(ctx: TenantContext, tx: DbExecutor, input: CreateGroupBlockData, audit: Audit) {
  await checkBlock(tx, ctx, input, null);
  const { grid, rates } = gridOf(ctx, input);
  const account = await createHouseAccount(ctx, tx, { payeeName: input.name, payeePan: null }, audit);
  const [created] = await tx
    .insert(groupBlock)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, ...header(input), folioId: account.id, createdBy: ctx.userId })
    .returning({ id: groupBlock.id });
  const blockId = created!.id;
  await tx.insert(groupBlockRoom).values([...rates].map(([roomTypeId, rateMinor]) => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, blockId, roomTypeId, rateMinor })));
  await tx.insert(groupBlockNight).values([...grid].flatMap(([roomTypeId, nights]) => [...nights].map(([stayDate, held]) => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, blockId, roomTypeId, stayDate, held }))));
  for (const [roomTypeId, nights] of [...grid].sort(([a], [b]) => a.localeCompare(b))) {
    await holdRooms(tx, ctx, roomTypeId, nights);
  }
  await audit({
    action: 'group_block.create',
    entityType: 'group_block',
    entityId: blockId,
    after: { ...header(input), folioId: account.id, rooms: summary(ctx, grid, rates), roomNights: roomNights(grid) },
  });
  return { id: blockId, folioId: account.id };
}

/** The block's rooms as stored: held and picked by type and night, and the prices. */
async function currentRooms(tx: DbExecutor, ctx: TenantContext, blockId: string) {
  const nights = await tx
    .select({ roomTypeId: groupBlockNight.roomTypeId, night: groupBlockNight.stayDate, held: groupBlockNight.held, picked: groupBlockNight.picked })
    .from(groupBlockNight)
    .where(and(eq(groupBlockNight.orgId, ctx.orgId), eq(groupBlockNight.blockId, blockId)))
    .orderBy(asc(groupBlockNight.roomTypeId), asc(groupBlockNight.stayDate));
  const rooms = await tx
    .select({ roomTypeId: groupBlockRoom.roomTypeId, rateMinor: groupBlockRoom.rateMinor })
    .from(groupBlockRoom)
    .where(and(eq(groupBlockRoom.orgId, ctx.orgId), eq(groupBlockRoom.blockId, blockId)));
  return { nights, rates: new Map(rooms.map(r => [r.roomTypeId, r.rateMinor])) };
}

/**
 * Changes a block (`group_block.update`) to what the input describes. Counts above what is held take rooms
 * from sale; counts below give them back, never below what the group's reservations use (CONFLICT naming
 * the nights). A new price applies to later pick-ups; reservations keep theirs. Once released, only the name,
 * contact and notes change.
 */
export async function updateGroupBlock(ctx: TenantContext, tx: DbExecutor, input: UpdateGroupBlockData, audit: Audit) {
  const block = await lockGroupBlock(tx, ctx, input.id, { version: input.version });
  const current = await currentRooms(tx, ctx, block.id);
  const { grid, rates } = gridOf(ctx, input);
  const held = (roomTypeId: string, night: string) => grid.get(roomTypeId)?.get(night) ?? 0;
  const stored = new Set(current.nights.map(n => `${n.roomTypeId}|${n.night}`));
  const termsChanged = input.arrival !== block.arrival
    || input.departure !== block.departure
    || input.releaseDate !== block.releaseDate
    || input.ratePlanId !== block.ratePlanId
    || rates.size !== current.rates.size
    || [...rates].some(([id, rate]) => current.rates.get(id) !== rate);
  // A released block's counts follow its reservations (extensions add nights), so they aren't compared
  const roomsChanged = termsChanged || (block.status === 'open' && (
    current.nights.some(n => n.held !== held(n.roomTypeId, n.night))
    || [...grid].some(([id, nights]) => [...nights].some(([night, count]) => count > 0 && !stored.has(`${id}|${night}`)))
  ));

  if (roomsChanged) {
    if (block.status === 'released') {
      throw new DomainError('CONFLICT', 'This group block was released: its rooms and dates can\'t change.', { fieldErrors: { status: ['released'] } });
    }
    await checkBlock(tx, ctx, input, block);
    const below = current.nights.filter(n => n.picked > held(n.roomTypeId, n.night));
    if (below.length > 0) {
      throw new DomainError('CONFLICT', 'The group\'s reservations use more rooms than that on some nights.', {
        fieldErrors: { rooms: ['below_picked'], nights: [...new Set(below.map(n => n.night))].sort() },
      });
    }
    const types = [...new Set([...current.nights.map(n => n.roomTypeId), ...grid.keys()])].sort();
    for (const roomTypeId of types) {
      const deltas = new Map<string, number>();
      for (const n of current.nights.filter(c => c.roomTypeId === roomTypeId)) {
        deltas.set(n.night, held(roomTypeId, n.night) - n.held);
      }
      for (const [night, count] of grid.get(roomTypeId) ?? []) {
        if (!deltas.has(night)) {
          deltas.set(night, count);
        }
      }
      await holdRooms(tx, ctx, roomTypeId, deltas);
    }
    // Types and nights the block no longer has (unused, as checked above), then the new state
    const kept = [...rates.keys()];
    await tx.delete(groupBlockRoom).where(and(eq(groupBlockRoom.orgId, ctx.orgId), eq(groupBlockRoom.blockId, block.id), notInArray(groupBlockRoom.roomTypeId, kept)));
    await tx.delete(groupBlockNight).where(and(
      eq(groupBlockNight.orgId, ctx.orgId),
      eq(groupBlockNight.blockId, block.id),
      sql`(${groupBlockNight.stayDate} < ${input.arrival} or ${groupBlockNight.stayDate} >= ${input.departure})`,
    ));
    await tx
      .insert(groupBlockRoom)
      .values([...rates].map(([roomTypeId, rateMinor]) => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, blockId: block.id, roomTypeId, rateMinor })))
      .onConflictDoUpdate({ target: [groupBlockRoom.blockId, groupBlockRoom.roomTypeId], set: { rateMinor: sql`excluded.rate_minor` } });
    await tx
      .insert(groupBlockNight)
      .values([...grid].flatMap(([roomTypeId, nights]) => [...nights].map(([stayDate, count]) => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, blockId: block.id, roomTypeId, stayDate, held: count }))))
      .onConflictDoUpdate({ target: [groupBlockNight.blockId, groupBlockNight.roomTypeId, groupBlockNight.stayDate], set: { held: sql`excluded.held` } });
  }

  const [updated] = await tx
    .update(groupBlock)
    .set({ ...header(input), version: sql`${groupBlock.version} + 1` })
    .where(eq(groupBlock.id, block.id))
    .returning({ version: groupBlock.version });
  const fields = ['name', 'ratePlanId', 'arrival', 'departure', 'releaseDate', 'contactName', 'contactEmail', 'contactPhone', 'notes'] as const;
  const changed = fields.filter(f => input[f] !== block[f]);
  await audit({
    action: 'group_block.update',
    entityType: 'group_block',
    entityId: block.id,
    before: Object.fromEntries(changed.map(f => [f, block[f]])),
    after: { ...Object.fromEntries(changed.map(f => [f, input[f]])), ...(roomsChanged && { rooms: summary(ctx, grid, rates), roomNights: roomNights(grid) }) },
  });
  return { id: block.id, version: updated!.version };
}

/**
 * Gives the rooms nobody picked up back to sale (`group_block.release`, or the release job the day after the
 * release date). Afterwards the block holds exactly what its reservations use. `system`: the job, for which
 * a block already released is nothing to do.
 */
export async function releaseGroupBlock(ctx: TenantContext, tx: DbExecutor, input: { id: string; version?: ReleaseGroupBlockData['version'] }, audit: Audit, options: { system?: boolean } = {}) {
  const block = await lockGroupBlock(tx, ctx, input.id, { version: input.version });
  if (block.status === 'released') {
    if (options.system) {
      return { id: block.id, released: false as const };
    }
    throw new DomainError('CONFLICT', 'This group block was released already.', { fieldErrors: { status: ['released'] } });
  }
  const spare = await tx
    .select({ roomTypeId: groupBlockNight.roomTypeId, night: groupBlockNight.stayDate, held: groupBlockNight.held, picked: groupBlockNight.picked })
    .from(groupBlockNight)
    .where(and(eq(groupBlockNight.orgId, ctx.orgId), eq(groupBlockNight.blockId, block.id), gt(groupBlockNight.held, groupBlockNight.picked)))
    .orderBy(asc(groupBlockNight.roomTypeId), asc(groupBlockNight.stayDate));
  // Nights before the business date are history: what was held then stays as it was
  const future = spare.filter(n => n.night >= ctx.businessDate);
  for (const roomTypeId of [...new Set(future.map(n => n.roomTypeId))]) {
    await holdRooms(tx, ctx, roomTypeId, new Map(future.filter(n => n.roomTypeId === roomTypeId).map(n => [n.night, n.picked - n.held])));
  }
  if (future.length > 0) {
    await tx
      .update(groupBlockNight)
      .set({ held: groupBlockNight.picked })
      .where(and(eq(groupBlockNight.orgId, ctx.orgId), eq(groupBlockNight.blockId, block.id), sql`${groupBlockNight.stayDate} >= ${ctx.businessDate}`));
  }
  const [updated] = await tx
    .update(groupBlock)
    .set({ status: 'released', releasedAt: sql`now()`, version: sql`${groupBlock.version} + 1` })
    .where(eq(groupBlock.id, block.id))
    .returning({ version: groupBlock.version });
  const returned = future.reduce((sum, n) => sum + n.held - n.picked, 0);
  await audit({
    action: 'group_block.release',
    entityType: 'group_block',
    entityId: block.id,
    before: { status: 'open' },
    after: { status: 'released', roomNightsReturned: returned, ...(options.system && { releaseDate: block.releaseDate }) },
  });
  return { id: block.id, released: true as const, version: updated!.version, roomNightsReturned: returned };
}

/**
 * Replaces the deposit schedule (`group_block.save_deposits`). A deposit kept with the same date and amount
 * keeps its reminder, so saving doesn't remind the contact twice.
 */
export async function saveGroupDeposits(ctx: TenantContext, tx: DbExecutor, input: SaveGroupDepositsData, audit: Audit) {
  const block = await lockGroupBlock(tx, ctx, input.blockId, { version: input.version });
  const before = await tx
    .select()
    .from(groupBlockDeposit)
    .where(and(eq(groupBlockDeposit.orgId, ctx.orgId), eq(groupBlockDeposit.blockId, block.id)))
    .orderBy(asc(groupBlockDeposit.dueDate));
  const deposits = input.deposits.map((deposit, i) => {
    const amountMinor = toMinor(deposit.amount, ctx.currency);
    if (amountMinor <= 0n) {
      throw new DomainError('VALIDATION_ERROR', 'The amount must be above zero.', { fieldErrors: { [`deposits.${i}.amount`]: ['not_positive'] } });
    }
    const same = before.find(b => b.dueDate === deposit.dueDate && b.amountMinor === amountMinor);
    return { dueDate: deposit.dueDate, amountMinor, label: deposit.label, remindedAt: same?.remindedAt ?? null };
  }).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  await tx.delete(groupBlockDeposit).where(and(eq(groupBlockDeposit.orgId, ctx.orgId), eq(groupBlockDeposit.blockId, block.id)));
  if (deposits.length > 0) {
    await tx.insert(groupBlockDeposit).values(deposits.map(d => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, blockId: block.id, ...d })));
  }
  const [updated] = await tx
    .update(groupBlock)
    .set({ version: sql`${groupBlock.version} + 1` })
    .where(eq(groupBlock.id, block.id))
    .returning({ version: groupBlock.version });
  const shown = (rows: { dueDate: string; amountMinor: bigint; label: string | null }[]) =>
    rows.map(r => ({ dueDate: r.dueDate, amount: toDecimalString(r.amountMinor, ctx.currency), label: r.label }));
  await audit({ action: 'group_block.save_deposits', entityType: 'group_block', entityId: block.id, before: { deposits: shown(before) }, after: { deposits: shown(deposits) } });
  return { id: block.id, version: updated!.version };
}

/**
 * Picks a named reservation up from an open block (`reservation.pick_up`): within the block's dates, on a
 * room type it holds, at the group's price for that type and on the block's rate plan. Its nights use rooms
 * the block holds (NO_AVAILABILITY with `groupBlockId: ['full']` naming the nights when they're all used).
 */
export async function pickUpReservation(ctx: TenantContext, tx: DbExecutor, input: PickUpData, audit: Audit) {
  const block = await lockGroupBlock(tx, ctx, input.blockId);
  if (block.status !== 'open') {
    throw new DomainError('CONFLICT', 'This group block was released: book the guest as a reservation of its own.', { fieldErrors: { status: ['released'] } });
  }
  if (input.arrival < block.arrival || input.departure > block.departure) {
    throw new DomainError('VALIDATION_ERROR', 'The stay is outside the group block\'s dates.', { fieldErrors: { arrival: ['outside_block'], date: [block.arrival, block.departure] } });
  }
  if (input.arrival < ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'Arrival is before the business date.', { fieldErrors: { arrival: ['past'], date: [ctx.businessDate] } });
  }
  const rateMinor = await groupRoomRate(tx, ctx, block.id, input.roomTypeId);
  await checkOccupancy(tx, ctx, input.roomTypeId, input.adults, input.children);
  const payee = await bookerName(tx, ctx, input.guestId);
  const nights = nightsOf(input.arrival, input.departure);
  await adjustInventory(tx, ctx, [{ roomTypeId: input.roomTypeId, sell: nights, release: [] }], block.id);
  const made = await insertReservation(tx, ctx, {
    guestId: input.guestId,
    roomTypeId: input.roomTypeId,
    ratePlanId: block.ratePlanId,
    arrival: input.arrival,
    departure: input.departure,
    adults: input.adults,
    children: input.children,
    source: input.source,
    guarantee: input.guarantee,
    specialRequests: input.specialRequests,
    groupBlockId: block.id,
  }, nights.map(night => ({ night, amountMinor: rateMinor, quotedMinor: rateMinor })), payee);
  await audit({
    action: 'reservation.create',
    entityType: 'reservation',
    entityId: made.id,
    after: {
      confirmationNo: made.confirmationNo,
      guestId: input.guestId,
      roomTypeId: input.roomTypeId,
      ratePlanId: block.ratePlanId,
      arrival: input.arrival,
      departure: input.departure,
      adults: input.adults,
      children: input.children,
      source: input.source,
      groupBlockId: block.id,
      total: toDecimalString(rateMinor * BigInt(nights.length), ctx.currency),
    },
  });
  return made;
}

/** What the group has paid towards its deposits: payments less refunds on the block's house account. */
export async function groupPaidMinor(tx: DbExecutor, ctx: { orgId: string }, folioId: string) {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(-sum(${folioPosting.amountMinor}), 0)::text` })
    .from(folioPosting)
    .where(and(eq(folioPosting.orgId, ctx.orgId), eq(folioPosting.folioId, folioId), inArray(folioPosting.kind, ['payment', 'refund'])));
  return BigInt(row!.total);
}
