import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, count, desc, eq, inArray, ne } from 'drizzle-orm';
import { makeRoomFor } from '@/features/inventory';
import { reservation } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { toDecimalString } from '@/utils/money';
import { channelBooking, channelBookingRoom, channelConnection } from '../schema';
import { refusalOf, revisionOf, roomsNeeded, settle } from './bookings';
import { mappingChoices } from './mappings';
import 'server-only';

// Staff resolving the OTA bookings that need attention (Unit 9.4, ARCHITECTURE §7.5). Each resolve locks
// the connection first, like the worker's apply, so the two never apply the same booking at once. The
// booking is applied with the staff member's context and audit; a resolve that is refused again leaves
// it waiting with the new reason, and says why.

type Audit = (entry: AuditEntry) => Promise<void>;

async function waiting(tx: DbExecutor, ctx: TenantContext, id: string) {
  const [row] = await tx
    .select()
    .from(channelBooking)
    .where(and(eq(channelBooking.orgId, ctx.orgId), eq(channelBooking.propertyId, ctx.propertyId), eq(channelBooking.id, id)));
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This channel booking does not exist at this property.');
  }
  // The connection's lock serializes resolves with the worker's apply
  await tx.select({ id: channelConnection.id }).from(channelConnection).where(eq(channelConnection.id, row.connectionId)).for('update');
  const [current] = await tx.select().from(channelBooking).where(eq(channelBooking.id, row.id)).for('update');
  if (current!.status !== 'needs_attention') {
    throw new DomainError('CONFLICT', 'This channel booking no longer needs attention.', { fieldErrors: { status: [current!.status] } });
  }
  return current!;
}

/** `channel_booking.retry`: applies it again as sent, after a room was freed or the mapping fixed. */
export async function retryChannelBooking(ctx: TenantContext, tx: DbExecutor, id: string, audit: Audit) {
  const row = await waiting(tx, ctx, id);
  const outcome = await settle(tx, ctx, row, { resolution: 'retry', audit });
  await audit({ action: 'channel_booking.retry', entityType: 'channel_booking', entityId: row.id, after: outcome });
  return outcome;
}

/** `channel_booking.book_as`: books every room as another room type and plan, at the OTA's prices. */
export async function bookChannelBookingAs(ctx: TenantContext, tx: DbExecutor, input: { id: string; roomTypeId: string; ratePlanId: string }, audit: Audit) {
  const row = await waiting(tx, ctx, input.id);
  const override = { roomTypeId: input.roomTypeId, ratePlanId: input.ratePlanId };
  const outcome = await settle(tx, ctx, row, { resolution: 'room_type', override, audit });
  await audit({ action: 'channel_booking.book_as', entityType: 'channel_booking', entityId: row.id, after: { ...override, ...outcome } });
  return outcome;
}

/**
 * `channel_booking.overbook` (`reservation.overbook`): raises the overbooking allowance on the nights that
 * are short, through the inventory service so the capacity CHECK still holds, then books it. All or
 * nothing: if it is still refused, the allowance goes back too.
 */
export async function overbookChannelBooking(ctx: TenantContext, tx: DbExecutor, input: { id: string; reason: string }, audit: Audit) {
  const row = await waiting(tx, ctx, input.id);
  let groups: Awaited<ReturnType<typeof roomsNeeded>>;
  try {
    groups = await roomsNeeded(tx, ctx, row);
  } catch (error) {
    const reason = refusalOf(error);
    throw new DomainError('CONFLICT', 'This booking can\'t be overbooked as it stands.', { fieldErrors: { id: [reason ?? 'unreadable'] }, cause: error });
  }
  const outcome = await settle(tx, ctx, row, {
    resolution: 'overbook',
    audit,
    before: async (sp) => {
      for (const group of groups) {
        await makeRoomFor(ctx, sp, { ...group, reason: input.reason }, audit);
      }
    },
  });
  await audit({ action: 'channel_booking.overbook', entityType: 'channel_booking', entityId: row.id, after: outcome, reason: input.reason });
  return outcome;
}

/** `channel_booking.reject`: declines it. Nothing is sent to the OTA: staff contact it, as most OTAs require. */
export async function rejectChannelBooking(ctx: TenantContext, tx: DbExecutor, input: { id: string; reason: string }, audit: Audit) {
  const row = await waiting(tx, ctx, input.id);
  await tx
    .update(channelBooking)
    .set({ status: 'rejected', resolvedBy: ctx.userId, resolution: 'reject', detail: { ...row.detail, rejectReason: input.reason } })
    .where(eq(channelBooking.id, row.id));
  await audit({ action: 'channel_booking.reject', entityType: 'channel_booking', entityId: row.id, before: { reason: row.reason }, after: { otaName: row.otaName, otaCode: row.otaCode }, reason: input.reason });
  return { status: 'rejected' as const, reason: row.reason };
}

/**
 * `channel_booking.reveal` (`guest.pii.read`): the guest's contact details as the OTA sent them, decrypted
 * for one view and audited. The card is only ever its type and last four digits.
 */
export async function revealChannelGuest(ctx: TenantContext, tx: DbExecutor, id: string, audit: Audit) {
  const [row] = await tx
    .select()
    .from(channelBooking)
    .where(and(eq(channelBooking.orgId, ctx.orgId), eq(channelBooking.propertyId, ctx.propertyId), eq(channelBooking.id, id)));
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This channel booking does not exist at this property.');
  }
  let revision: Awaited<ReturnType<typeof revisionOf>>;
  try {
    revision = await revisionOf(row, ctx.currency);
  } catch {
    throw new DomainError('CONFLICT', 'This revision can\'t be read.', { fieldErrors: { id: ['unreadable'] } });
  }
  await audit({ action: 'channel_booking.reveal', entityType: 'channel_booking', entityId: row.id, after: { fields: ['email', 'phone', 'country', 'notes'] } });
  return { ...revision.guest, notes: revision.notes, card: revision.card };
}

/** What the queue and a reservation show of a revision: never the payload. */
const fields = {
  id: channelBooking.id,
  connectionId: channelBooking.connectionId,
  bookingId: channelBooking.bookingId,
  kind: channelBooking.kind,
  otaName: channelBooking.otaName,
  otaCode: channelBooking.otaCode,
  guestName: channelBooking.guestName,
  arrival: channelBooking.arrival,
  departure: channelBooking.departure,
  rooms: channelBooking.rooms,
  amountMinor: channelBooking.amountMinor,
  currency: channelBooking.currency,
  receivedAt: channelBooking.receivedAt,
  status: channelBooking.status,
  reason: channelBooking.reason,
  resolution: channelBooking.resolution,
};

type Row = Pick<typeof channelBooking.$inferSelect, keyof typeof fields>;

/** A revision as the client gets it: money as a decimal string, the time as ISO. */
function view({ amountMinor, ...row }: Row) {
  return {
    ...row,
    amount: amountMinor !== null && row.currency ? toDecimalString(amountMinor, row.currency) : null,
    receivedAt: row.receivedAt.toISOString(),
  };
}

export type ChannelBookingRow = ReturnType<typeof view> & { reservations: { id: string; confirmationNo: string; status: string }[] };

/** The reservations each booking became, for links from the queue. */
async function reservationsFor(tx: DbExecutor, ctx: TenantContext, rows: Row[]) {
  const bookings = [...new Set(rows.map(r => r.bookingId))];
  if (bookings.length === 0) {
    return [];
  }
  return tx
    .select({ connectionId: channelBookingRoom.connectionId, bookingId: channelBookingRoom.bookingId, id: reservation.id, confirmationNo: reservation.confirmationNo, status: reservation.status })
    .from(channelBookingRoom)
    .innerJoin(reservation, eq(reservation.id, channelBookingRoom.reservationId))
    .where(and(eq(channelBookingRoom.orgId, ctx.orgId), eq(channelBookingRoom.propertyId, ctx.propertyId), inArray(channelBookingRoom.bookingId, bookings)))
    .orderBy(reservation.confirmationNo);
}

const RECENT = 50;

/**
 * The OTA bookings page: every revision that needs attention (oldest first: the longest waiting), the
 * latest others, and the room types and plans to book one as.
 */
export async function bookingQueue(tx: DbExecutor, ctx: TenantContext) {
  const attention = await tx
    .select(fields)
    .from(channelBooking)
    .where(and(eq(channelBooking.orgId, ctx.orgId), eq(channelBooking.propertyId, ctx.propertyId), eq(channelBooking.status, 'needs_attention')))
    .orderBy(channelBooking.receivedAt);
  const recent = await tx
    .select(fields)
    .from(channelBooking)
    .where(and(eq(channelBooking.orgId, ctx.orgId), eq(channelBooking.propertyId, ctx.propertyId), ne(channelBooking.status, 'needs_attention')))
    .orderBy(desc(channelBooking.receivedAt))
    .limit(RECENT);
  const links = await reservationsFor(tx, ctx, [...attention, ...recent]);
  const withLinks = (row: Row): ChannelBookingRow => ({
    ...view(row),
    reservations: links.filter(l => l.connectionId === row.connectionId && l.bookingId === row.bookingId).map(({ id, confirmationNo, status }) => ({ id, confirmationNo, status })),
  });
  const [connected] = await tx
    .select({ n: count() })
    .from(channelConnection)
    .where(and(eq(channelConnection.orgId, ctx.orgId), eq(channelConnection.propertyId, ctx.propertyId), ne(channelConnection.status, 'disconnected')));
  return {
    connected: connected!.n > 0,
    attention: attention.map(withLinks),
    recent: recent.map(withLinks),
    choices: await mappingChoices(tx, ctx),
  };
}

/** How many OTA bookings wait for staff, for the front desk. */
export async function attentionCount(tx: DbExecutor, ctx: TenantContext) {
  const [row] = await tx
    .select({ n: count() })
    .from(channelBooking)
    .where(and(eq(channelBooking.orgId, ctx.orgId), eq(channelBooking.propertyId, ctx.propertyId), eq(channelBooking.status, 'needs_attention')));
  return row!.n;
}

/** The OTA booking a reservation came from: its revisions, newest first; null for any other reservation. */
export async function reservationChannel(tx: DbExecutor, ctx: TenantContext, reservationId: string) {
  const [link] = await tx
    .select({ connectionId: channelBookingRoom.connectionId, bookingId: channelBookingRoom.bookingId })
    .from(channelBookingRoom)
    .where(and(eq(channelBookingRoom.orgId, ctx.orgId), eq(channelBookingRoom.propertyId, ctx.propertyId), eq(channelBookingRoom.reservationId, reservationId)));
  if (!link) {
    return null;
  }
  const revisions = await tx
    .select(fields)
    .from(channelBooking)
    .where(and(eq(channelBooking.orgId, ctx.orgId), eq(channelBooking.connectionId, link.connectionId), eq(channelBooking.bookingId, link.bookingId)))
    .orderBy(desc(channelBooking.receivedAt));
  return { otaName: revisions[0]?.otaName ?? null, otaCode: revisions[0]?.otaCode ?? null, revisions: revisions.map(view) };
}
