import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { roomTypeInventory } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { groupBlock, groupBlockNight } from '../schema';
import 'server-only';

// Selling and releasing a reservation's nights (ARCHITECTURE §7.1). A reservation of a group block (Unit
// 12.1, ADR-037) takes them from the block: while the block is open, from the rooms it holds (`picked` up to
// `held`, and back); once released, from the hotel like any booking, the block's count following so that
// `held` stays the block's share of `sold`. Locks run block row → inventory rows → block nights.

type Change = { roomTypeId: string; sell: string[]; release: string[] };

/**
 * The group block under its row lock (or read without it), VERSION_CONFLICT when `version` is given and
 * someone changed the block since. NOT_FOUND when it isn't this property's.
 */
export async function lockGroupBlock(tx: DbExecutor, ctx: TenantContext, id: string, options: { version?: number; lock?: boolean } = {}) {
  const query = tx
    .select()
    .from(groupBlock)
    .where(and(eq(groupBlock.orgId, ctx.orgId), eq(groupBlock.propertyId, ctx.propertyId), eq(groupBlock.id, id)));
  const [row] = options.lock === false ? await query : await query.for('update');
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This group block does not exist at this property.', { fieldErrors: { blockId: ['not_found'] } });
  }
  if (options.version !== undefined && row.version !== options.version) {
    throw new DomainError('VERSION_CONFLICT', 'Someone changed this group block since you opened it.', { fieldErrors: { version: [String(row.version)] } });
  }
  return row;
}

/** Nights a change would sell that have no room left or are closed to sale, to name them in the refusal. */
async function hotelFullNights(tx: DbExecutor, ctx: TenantContext, changes: { roomTypeId: string; sell: string[] }[]) {
  const full: string[] = [];
  for (const change of changes.filter(c => c.sell.length > 0)) {
    const rows = await tx
      .select({ night: roomTypeInventory.stayDate })
      .from(roomTypeInventory)
      .where(and(
        eq(roomTypeInventory.orgId, ctx.orgId),
        eq(roomTypeInventory.roomTypeId, change.roomTypeId),
        inArray(roomTypeInventory.stayDate, change.sell),
        gte(sql`${roomTypeInventory.physical} - ${roomTypeInventory.outOfOrder} + ${roomTypeInventory.overbookAllowance} - ${roomTypeInventory.sold}`, 1),
        eq(roomTypeInventory.stopSell, false),
      ));
    full.push(...change.sell.filter(night => !rows.some(r => r.night === night)));
  }
  return full;
}

/**
 * Sells (+1) and releases (−1) nights, one UPDATE per room type in ascending type order, so concurrent
 * changes lock rows in the same order. A night to sell must not be stop-sell; the capacity CHECK refuses
 * overselling (→ NO_AVAILABILITY). Fewer rows than asked means a night can't be sold.
 */
async function adjustHotelInventory(tx: DbExecutor, ctx: TenantContext, changes: { roomTypeId: string; sell: string[]; release: string[] }[]) {
  for (const change of [...changes].sort((a, b) => a.roomTypeId.localeCompare(b.roomTypeId))) {
    if (change.sell.length + change.release.length === 0) {
      continue;
    }
    const selling = change.sell.length > 0 ? inArray(roomTypeInventory.stayDate, change.sell) : sql`false`;
    const releasing = change.release.length > 0 ? inArray(roomTypeInventory.stayDate, change.release) : sql`false`;
    const rows = await tx
      .update(roomTypeInventory)
      .set({ sold: sql`${roomTypeInventory.sold} + case when ${selling} then 1 else -1 end` })
      .where(and(
        eq(roomTypeInventory.orgId, ctx.orgId),
        eq(roomTypeInventory.roomTypeId, change.roomTypeId),
        or(releasing, and(selling, eq(roomTypeInventory.stopSell, false))),
      ))
      .returning({ night: roomTypeInventory.stayDate });
    if (rows.length !== change.sell.length + change.release.length) {
      const missing = change.sell.filter(night => !rows.some(r => r.night === night));
      if (missing.length > 0) {
        throw new DomainError('NO_AVAILABILITY', 'Some nights of this stay can\'t be sold.', { fieldErrors: { roomTypeId: ['sold_out'], nights: missing } });
      }
      throw new Error(`Inventory rows missing for reservation release on room type ${change.roomTypeId}`);
    }
    // The channel push follows what is sellable (Unit 9.3): modifications, cancellations, no-shows, stay changes
    const nights = [...change.sell, ...change.release].sort();
    await emit(tx, 'ari.changed', { propertyId: ctx.propertyId, roomTypeId: change.roomTypeId, from: nights[0]!, to: nights.at(-1)!, availabilityOnly: true });
  }
}

const blockNights = (ctx: TenantContext, blockId: string, roomTypeId: string, nights: string[]) => and(
  eq(groupBlockNight.orgId, ctx.orgId),
  eq(groupBlockNight.blockId, blockId),
  eq(groupBlockNight.roomTypeId, roomTypeId),
  inArray(groupBlockNight.stayDate, nights),
);

/**
 * Nights a change would sell that have no room left, to name them in the refusal. A reservation of an open
 * group block asks its block (a room held and not yet used); every other one asks the hotel.
 */
export async function fullNights(tx: DbExecutor, ctx: TenantContext, changes: { roomTypeId: string; sell: string[] }[], groupBlockId: string | null = null) {
  if (groupBlockId === null) {
    return hotelFullNights(tx, ctx, changes);
  }
  const block = await lockGroupBlock(tx, ctx, groupBlockId, { lock: false });
  if (block.status === 'released') {
    return hotelFullNights(tx, ctx, changes);
  }
  const full: string[] = [];
  for (const change of changes.filter(c => c.sell.length > 0)) {
    const spare = await tx
      .select({ night: groupBlockNight.stayDate })
      .from(groupBlockNight)
      .where(and(blockNights(ctx, groupBlockId, change.roomTypeId, change.sell), lt(groupBlockNight.picked, groupBlockNight.held)));
    full.push(...change.sell.filter(night => !spare.some(s => s.night === night)));
  }
  return full;
}

/**
 * Sells (+1) and releases (−1) a reservation's nights. Without a group block, on the hotel's inventory.
 * With one that is open, on the block: a night to sell needs a room the block holds and no reservation uses
 * (NO_AVAILABILITY naming the nights otherwise, `groupBlockId: ['full']`), and a released night goes back to
 * the block. With one already released, on the hotel's inventory, and the block's held and used counts follow.
 */
export async function adjustInventory(tx: DbExecutor, ctx: TenantContext, changes: Change[], groupBlockId: string | null = null) {
  if (groupBlockId === null) {
    return adjustHotelInventory(tx, ctx, changes);
  }
  const block = await lockGroupBlock(tx, ctx, groupBlockId);
  const sorted = [...changes].sort((a, b) => a.roomTypeId.localeCompare(b.roomTypeId));
  if (block.status === 'released') {
    await adjustHotelInventory(tx, ctx, sorted);
  }
  for (const change of sorted) {
    if (change.sell.length > 0) {
      if (block.status === 'open') {
        const taken = await tx
          .update(groupBlockNight)
          .set({ picked: sql`${groupBlockNight.picked} + 1` })
          .where(and(blockNights(ctx, block.id, change.roomTypeId, change.sell), lt(groupBlockNight.picked, groupBlockNight.held)))
          .returning({ night: groupBlockNight.stayDate });
        const missing = change.sell.filter(night => !taken.some(t => t.night === night));
        if (missing.length > 0) {
          throw new DomainError('NO_AVAILABILITY', 'The group block has no room left on some nights of this stay.', { fieldErrors: { groupBlockId: ['full'], nights: missing.sort() } });
        }
      } else {
        await tx
          .insert(groupBlockNight)
          .values(change.sell.map(night => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, blockId: block.id, roomTypeId: change.roomTypeId, stayDate: night, held: 1, picked: 1 })))
          .onConflictDoUpdate({
            target: [groupBlockNight.blockId, groupBlockNight.roomTypeId, groupBlockNight.stayDate],
            set: { held: sql`${groupBlockNight.held} + 1`, picked: sql`${groupBlockNight.picked} + 1` },
          });
      }
    }
    if (change.release.length > 0) {
      const given = await tx
        .update(groupBlockNight)
        .set(block.status === 'open'
          ? { picked: sql`${groupBlockNight.picked} - 1` }
          : { picked: sql`${groupBlockNight.picked} - 1`, held: sql`${groupBlockNight.held} - 1` })
        .where(blockNights(ctx, block.id, change.roomTypeId, change.release))
        .returning({ night: groupBlockNight.stayDate });
      if (given.length !== change.release.length) {
        throw new Error(`Group block ${block.id} has no night to release for room type ${change.roomTypeId}`);
      }
    }
  }
}
