import type { CheckInData, CheckOutData, OpenIdScanData, RegistrationData, UpdateRegistrationData, WalkInData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, sql } from 'drizzle-orm';
import { billLinkedWindows } from '@/features/city-ledger';
import { reservationBalance } from '@/features/folio';
import { ensureDepartureTask } from '@/features/housekeeping';
import { markRoomDirty } from '@/features/inventory';
import { issueReservationInvoices } from '@/features/invoicing';
import { checkInStay, checkOutStay, createReservation, writeVehicles } from '@/features/reservations';
import { openOrdersFor } from '@/features/restaurant';
import { guest, reservation } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { can } from '@/server/rbac';
import { isOwnKey, presignDownload } from '@/server/storage';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { toDecimalString } from '@/utils/money';
import { MAX_ID_SCANS } from '../model';
import { registration } from '../schema';
import 'server-only';

// The front desk (PRD FR-8.2–8.4, ARCHITECTURE §7.1): check-in with its registration record, walk-in, and
// check-out. Status, nights, inventory and rooms change through the reservation services; this file adds
// what the desk records around them, in the same transaction.

type Audit = (entry: AuditEntry) => Promise<void>;

/** The longest walk-in stay (as a booking). */
const MAX_WALK_IN_NIGHTS = 30;

function checkRegistration(ctx: TenantContext, input: RegistrationData) {
  if (input.idScanKeys.some(key => !isOwnKey(ctx, 'id_scan', key))) {
    throw new DomainError('VALIDATION_ERROR', 'An ID scan isn\'t one uploaded for this property.', { fieldErrors: { idScanKeys: ['invalid'] } });
  }
  const pii = (['passportNo', 'visaNo'] as const).filter(field => input[field] !== undefined && input[field] !== null);
  if (pii.length > 0 && !can(ctx, 'guest.pii.read')) {
    throw new DomainError('FORBIDDEN', 'You can\'t record passport or visa details.', { fieldErrors: Object.fromEntries(pii.map(f => [f, ['forbidden']])) });
  }
  return pii;
}

/** Writes the registration of a stay just checked in, and the passport and visa given at the desk. */
async function register(ctx: TenantContext, tx: DbExecutor, stay: { id: string; guestId: string }, input: RegistrationData, pii: ('passportNo' | 'visaNo')[], audit: Audit) {
  if (pii.length > 0) {
    await tx
      .update(guest)
      .set(Object.fromEntries(pii.map(field => [field, input[field]])))
      .where(and(eq(guest.orgId, ctx.orgId), eq(guest.id, stay.guestId)));
    // Like the guest service: the audit names the PII fields, never their values
    await audit({ action: 'guest.update', entityType: 'guest', entityId: stay.guestId, after: { piiFields: pii }, reason: 'check-in' });
  }
  await tx.insert(registration).values({
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    reservationId: stay.id,
    guestIds: [stay.guestId],
    purposeOfVisit: input.purposeOfVisit,
    arrivedFrom: input.arrivedFrom,
    nextDestination: input.nextDestination,
    signedAt: input.cardSigned ? sql`now()` : null,
    idScanKeys: input.idScanKeys,
    createdBy: ctx.userId,
  });
  await audit({
    action: 'frontdesk.register',
    entityType: 'reservation',
    entityId: stay.id,
    after: {
      purposeOfVisit: input.purposeOfVisit,
      arrivedFrom: input.arrivedFrom,
      nextDestination: input.nextDestination,
      cardSigned: input.cardSigned,
      idScans: input.idScanKeys.length,
    },
  });
}

/** Check-in (FR-8.2): the stay (room, readiness), then the registration. */
export async function checkIn(ctx: TenantContext, tx: DbExecutor, input: CheckInData, audit: Audit) {
  const pii = checkRegistration(ctx, input);
  const stay = await checkInStay(ctx, tx, { id: input.reservationId, version: input.version, roomId: input.roomId, roomNotReady: input.roomNotReady }, audit);
  await register(ctx, tx, stay, input, pii, audit);
  if (input.vehicles) {
    await writeVehicles(ctx, tx, stay.id, input.vehicles, audit);
  }
  return { id: stay.id, version: stay.version, roomNumber: stay.roomNumber };
}

/** Walk-in (FR-8.3): book from the business date and check in, all or nothing. Needs `reservation.create` too. */
export async function walkIn(ctx: TenantContext, tx: DbExecutor, input: WalkInData, audit: Audit) {
  if (!can(ctx, 'reservation.create')) {
    throw new DomainError('FORBIDDEN', 'You can\'t create reservations.', { fieldErrors: { guestId: ['forbidden'] } });
  }
  if (input.departure <= ctx.businessDate || daysBetween(ctx.businessDate, input.departure) > MAX_WALK_IN_NIGHTS) {
    throw new DomainError('VALIDATION_ERROR', `A walk-in stays from tonight for 1 to ${MAX_WALK_IN_NIGHTS} nights.`, {
      fieldErrors: { departure: [input.departure <= ctx.businessDate ? 'past' : 'too_long'], date: [addDays(ctx.businessDate, 1)] },
    });
  }
  const pii = checkRegistration(ctx, input);
  const booked = await createReservation(ctx, tx, {
    guestId: input.guestId,
    roomTypeId: input.roomTypeId,
    ratePlanId: input.ratePlanId,
    arrival: ctx.businessDate,
    departure: input.departure,
    adults: input.adults,
    children: input.children,
    source: 'walk_in',
    guarantee: 'none',
    specialRequests: null,
    override: null,
    vehicles: input.vehicles,
  }, audit);
  const stay = await checkInStay(ctx, tx, { id: booked.id, version: 1, roomId: input.roomId, roomNotReady: input.roomNotReady }, audit);
  await register(ctx, tx, stay, input, pii, audit);
  return { id: stay.id, confirmationNo: booked.confirmationNo, roomNumber: stay.roomNumber };
}

/**
 * Check-out (FR-8.4): refused while the folios owe money, unless the user may leave a balance and says so.
 * Refused too while room-service orders are open (Unit 5.4). The room the guest leaves becomes dirty. Each
 * window is invoiced (Unit 4.8); a window billed to a company account is billed to the city ledger (Unit 11.3).
 */
export async function checkOut(ctx: TenantContext, tx: DbExecutor, input: CheckOutData, audit: Audit) {
  // Room service still cooking or not yet delivered would be left unbilled (ARCHITECTURE §7.4, Unit 5.4)
  const kitchen = await openOrdersFor(tx, ctx, input.reservationId);
  if (kitchen.length > 0) {
    throw new DomainError('CONFLICT', 'Deliver or cancel the room-service orders before checking out.', { fieldErrors: { kitchenOrders: kitchen.map(order => String(order.kotNo)) } });
  }
  // Windows billed to a company account move what they owe to the city ledger first (Unit 11.3)
  const billed = await billLinkedWindows(ctx, tx, input.reservationId, audit);
  const balance = await reservationBalance(tx, ctx, input.reservationId);
  if (balance !== 0n) {
    if (!input.settleWithBalance) {
      throw new DomainError('CONFLICT', 'Settle the folio before checking out.', { fieldErrors: { balance: [toDecimalString(balance, ctx.currency)] } });
    }
    if (!can(ctx, 'folio.settle_with_balance')) {
      throw new DomainError('FORBIDDEN', 'You can\'t check a guest out with a balance.', { fieldErrors: { settleWithBalance: ['forbidden'] } });
    }
  }
  const stay = await checkOutStay(ctx, tx, { id: input.reservationId, version: input.version }, audit);
  // One invoice per window with charges not yet invoiced (FR-8.4, Unit 4.8)
  const invoices = await issueReservationInvoices(ctx, tx, input.reservationId, audit);
  if (stay.roomId) {
    await markRoomDirty(tx, ctx, stay.roomId, 'check_out');
    await ensureDepartureTask(tx, ctx, stay.roomId, ctx.businessDate);
  }
  if (balance !== 0n) {
    await audit({ action: 'frontdesk.checkout_with_balance', entityType: 'reservation', entityId: stay.id, after: { balance: toDecimalString(balance, ctx.currency) } });
  }
  return { id: stay.id, version: stay.version, early: stay.early, departure: stay.departure, invoices: [...billed.flatMap(b => (b.invoiced ? [b.invoiced] : [])), ...invoices.map(i => i.number)], cityLedger: billed.length };
}

/**
 * Completes the registration of a stay in the house or checked out (FR-8.2): purpose, arrived from and
 * next destination as given now, the card signed later (the signature's time is when it was recorded, and
 * a recorded one is never removed), and ID scans uploaded later, added to those on file. Audited with the
 * fields before and after; scans by count, as at check-in.
 */
export async function updateRegistration(ctx: TenantContext, tx: DbExecutor, input: UpdateRegistrationData, audit: Audit) {
  if (input.addIdScanKeys.some(key => !isOwnKey(ctx, 'id_scan', key))) {
    throw new DomainError('VALIDATION_ERROR', 'An ID scan isn\'t one uploaded for this property.', { fieldErrors: { addIdScanKeys: ['invalid'] } });
  }
  const [row] = await tx
    .select({
      id: registration.id,
      status: reservation.status,
      purposeOfVisit: registration.purposeOfVisit,
      arrivedFrom: registration.arrivedFrom,
      nextDestination: registration.nextDestination,
      signedAt: registration.signedAt,
      keys: registration.idScanKeys,
    })
    .from(registration)
    .innerJoin(reservation, eq(reservation.id, registration.reservationId))
    .where(and(eq(registration.orgId, ctx.orgId), eq(registration.propertyId, ctx.propertyId), eq(registration.reservationId, input.reservationId)))
    .for('update', { of: registration });
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This stay has no registration: check the guest in first.', { fieldErrors: { reservationId: ['not_found'] } });
  }
  if (row.status !== 'checked_in' && row.status !== 'checked_out') {
    throw new DomainError('CONFLICT', 'Only a stay checked in or out has a registration to complete.', { fieldErrors: { status: [row.status] } });
  }
  const keys = [...row.keys, ...input.addIdScanKeys.filter(key => !row.keys.includes(key))];
  if (keys.length > MAX_ID_SCANS) {
    throw new DomainError('VALIDATION_ERROR', `A registration keeps at most ${MAX_ID_SCANS} ID scans.`, { fieldErrors: { addIdScanKeys: ['too_many', String(MAX_ID_SCANS - row.keys.length)] } });
  }
  const signs = input.cardSigned && !row.signedAt;
  await tx
    .update(registration)
    .set({
      purposeOfVisit: input.purposeOfVisit,
      arrivedFrom: input.arrivedFrom,
      nextDestination: input.nextDestination,
      idScanKeys: keys,
      ...(signs && { signedAt: sql`now()` }),
    })
    .where(eq(registration.id, row.id));
  await audit({
    action: 'frontdesk.update_registration',
    entityType: 'reservation',
    entityId: input.reservationId,
    before: { purposeOfVisit: row.purposeOfVisit, arrivedFrom: row.arrivedFrom, nextDestination: row.nextDestination, cardSigned: row.signedAt !== null, idScans: row.keys.length },
    after: { purposeOfVisit: input.purposeOfVisit, arrivedFrom: input.arrivedFrom, nextDestination: input.nextDestination, cardSigned: row.signedAt !== null || signs, idScans: keys.length },
  });
  return { reservationId: input.reservationId, signed: row.signedAt !== null || signs, idScans: keys.length };
}

/** A one-minute link to an ID scan of a registration. ID scans are PII: every view is audited. */
export async function openIdScan(ctx: TenantContext, tx: DbExecutor, input: OpenIdScanData, audit: Audit) {
  const [row] = await tx
    .select({ keys: registration.idScanKeys })
    .from(registration)
    .where(and(eq(registration.orgId, ctx.orgId), eq(registration.propertyId, ctx.propertyId), eq(registration.reservationId, input.reservationId)));
  if (!row?.keys.includes(input.key)) {
    throw new DomainError('NOT_FOUND', 'This ID scan isn\'t on the registration.', { fieldErrors: { key: ['not_found'] } });
  }
  await audit({ action: 'frontdesk.id_scan_viewed', entityType: 'reservation', entityId: input.reservationId, after: { scan: row.keys.indexOf(input.key) + 1 } });
  return { url: await presignDownload(ctx, 'id_scan', input.key) };
}
