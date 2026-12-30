import type { SaveVehiclesData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import type { VehicleData, VehicleKind } from '@/utils/vehicles';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { MAX_VEHICLES, plateKey } from '@/utils/vehicles';
import { reservation, reservationVehicle } from '../schema';
import 'server-only';

// Vehicle details on a stay (Unit 14.1, FR-26.1): which guest owns which vehicle, for the security desk.
// Saving replaces the stay's list: plates kept are updated in place, new ones added, missing ones removed.

type Audit = (entry: AuditEntry) => Promise<void>;

/** Stays whose vehicles can still change: booked or in the house. */
const OPEN = new Set(['confirmed', 'checked_in']);

const view = (v: { plate: string; kind: string; note: string | null }) => ({ plate: v.plate, kind: v.kind, note: v.note });

/**
 * Write `vehicles` as the stay's list, under the reservation row's lock, and audit the change (nothing when
 * the list is the same). CONFLICT for a stay checked out, cancelled or a no-show; NOT_FOUND for another
 * property's. Used by the save action, by booking and by check-in.
 */
export async function writeVehicles(ctx: TenantContext, tx: DbExecutor, reservationId: string, vehicles: VehicleData[], audit: Audit) {
  if (vehicles.length > MAX_VEHICLES) {
    throw new DomainError('VALIDATION_ERROR', `A stay lists at most ${MAX_VEHICLES} vehicles.`, { fieldErrors: { vehicles: ['too_many'] } });
  }
  const [stay] = await tx
    .select({ status: reservation.status })
    .from(reservation)
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, reservationId)))
    .for('update');
  if (!stay) {
    throw new DomainError('NOT_FOUND', 'Reservation not found.', { fieldErrors: { reservationId: ['not_found'] } });
  }
  if (!OPEN.has(stay.status)) {
    throw new DomainError('CONFLICT', 'Vehicles can change only until the guest checks out.', { fieldErrors: { status: [stay.status] } });
  }
  const current = await tx
    .select({ id: reservationVehicle.id, plate: reservationVehicle.plate, plateKey: reservationVehicle.plateKey, kind: reservationVehicle.kind, note: reservationVehicle.note, sort: reservationVehicle.sort })
    .from(reservationVehicle)
    .where(and(eq(reservationVehicle.orgId, ctx.orgId), eq(reservationVehicle.reservationId, reservationId)))
    .orderBy(reservationVehicle.sort, reservationVehicle.createdAt);
  const wanted = vehicles.map(v => ({ ...v, plateKey: plateKey(v.plate) }));
  if (new Set(wanted.map(v => v.plateKey)).size !== wanted.length) {
    throw new DomainError('VALIDATION_ERROR', 'The same plate is listed twice.', { fieldErrors: { vehicles: ['duplicate'] } });
  }
  const byKey = new Map(current.map(v => [v.plateKey, v]));
  const gone = current.filter(v => !wanted.some(w => w.plateKey === v.plateKey));
  if (gone.length > 0) {
    await tx.delete(reservationVehicle).where(and(eq(reservationVehicle.orgId, ctx.orgId), inArray(reservationVehicle.id, gone.map(v => v.id))));
  }
  let changed = gone.length > 0;
  for (const [sort, v] of wanted.entries()) {
    const kept = byKey.get(v.plateKey);
    if (!kept) {
      await tx.insert(reservationVehicle).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, reservationId, plate: v.plate, plateKey: v.plateKey, kind: v.kind, note: v.note, sort, createdBy: ctx.userId });
      changed = true;
    } else if (kept.plate !== v.plate || kept.kind !== v.kind || kept.note !== v.note || kept.sort !== sort) {
      await tx.update(reservationVehicle).set({ plate: v.plate, kind: v.kind, note: v.note, sort }).where(eq(reservationVehicle.id, kept.id));
      changed = true;
    }
  }
  if (changed) {
    await audit({
      action: 'reservation.vehicles_saved',
      entityType: 'reservation',
      entityId: reservationId,
      before: { vehicles: current.map(view) },
      after: { vehicles: vehicles.map(view) },
    });
  }
  return { reservationId, vehicles: vehicles.length };
}

/** The save action's handler: replace a stay's vehicles. Always audits, so a no-op save still commits. */
export async function saveVehicles(ctx: TenantContext, tx: DbExecutor, input: SaveVehiclesData, audit: Audit) {
  let audited = false;
  const result = await writeVehicles(ctx, tx, input.reservationId, input.vehicles, async (entry) => {
    audited = true;
    await audit(entry);
  });
  if (!audited) {
    await audit({ action: 'reservation.vehicles_saved', entityType: 'reservation', entityId: input.reservationId, after: { unchanged: true } });
  }
  return result;
}

/** A vehicle of a stay as the desk sees it (FR-26.1). */
export type VehicleView = { plate: string; kind: VehicleKind; note: string | null };

/** The vehicles of each stay, in the order they were added; a stay without any is absent. */
export async function vehiclesOf(tx: DbExecutor, ctx: TenantContext, reservationIds: string[]): Promise<Map<string, VehicleView[]>> {
  const byStay = new Map<string, VehicleView[]>();
  if (reservationIds.length === 0) {
    return byStay;
  }
  const rows = await tx
    .select({ reservationId: reservationVehicle.reservationId, plate: reservationVehicle.plate, kind: reservationVehicle.kind, note: reservationVehicle.note })
    .from(reservationVehicle)
    .where(and(eq(reservationVehicle.orgId, ctx.orgId), eq(reservationVehicle.propertyId, ctx.propertyId), inArray(reservationVehicle.reservationId, reservationIds)))
    .orderBy(asc(reservationVehicle.sort), asc(reservationVehicle.createdAt));
  for (const { reservationId, ...vehicle } of rows) {
    byStay.set(reservationId, [...(byStay.get(reservationId) ?? []), vehicle]);
  }
  return byStay;
}
