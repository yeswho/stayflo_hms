import type { ChannelRevision, RevisionRoom } from '../providers/revision';
import type { Http, RawRevision } from '../providers/types';
import type { ChannelSale } from '@/features/reservations';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { OrgContext, TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import { otaAccount } from '@/features/city-ledger';
import { addRoutingRule, addWindow } from '@/features/folio';
import { normalizePhone } from '@/features/guests';
import { createGuest, ImportedGuestInput } from '@/features/guests/server';
import { cancelReservation, createReservation, CreateReservationInput, modifyReservation, ModifyReservationInput } from '@/features/reservations';
import { loadKeyring } from '@/libs/KeyringEnv';
import { guest, property, reservation, reservationNight } from '@/models/Schema';
import { recordSystemAudit } from '@/server/audit';
import { DomainError, translatePgError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { ORG_ROLE } from '@/server/rbac';
import { decryptSecret, encryptSecret } from '@/server/secrets';
import { COUNTRY_CODES } from '@/utils/countries';
import { channelProviderFor } from '../providers';
import { parseRevision } from '../providers/revision';
import { ChannelError } from '../providers/types';
import { channelBooking, channelBookingRoom, channelConnection, channelMapping } from '../schema';
import { storedKey } from './connections';
import 'server-only';

// OTA bookings in (Unit 9.4, FR-21.4–21.5, ARCHITECTURE §7.5). Three jobs, all through the outbox:
// - `channel.pull` reads the partner's feed of unacknowledged revisions and stores each one, encrypted, once
//   (unique per connection and revision); then queues the ack and the apply. Revisions are stored before
//   they are acknowledged because the partner drops the guest's contact details after the ack.
// - `channel.ack` acknowledges what is stored, after the pull committed.
// - `channel.apply` takes the connection's oldest received revision under the connection's row lock and
//   applies it through the reservation services, as the system: the latest revision states the whole
//   booking, so it is compared with the reservations the booking already has (book, change, cancel), and
//   older revisions still waiting are superseded. A refusal (no room left, unmapped, unreadable) rolls back
//   to a savepoint and leaves the revision `needs_attention`, with nothing taken.

type Scope = { orgId: string; propertyId: string };
type Audit = (entry: AuditEntry) => Promise<void>;

/** Connections whose bookings are read: a paused one still receives the OTA's bookings. */
const RECEIVING = ['active', 'paused', 'error'] as const;
/** The reason an OTA price is recorded under, like a rate override (FR-6.2). */
const OTA_PRICE = 'OTA price';

const payloadContext = (connectionId: string, revisionId: string) => `channel_booking:${connectionId}:${revisionId}`;

function keyring() {
  const ring = loadKeyring();
  if (!ring) {
    throw new DomainError('CONFLICT', 'ENCRYPTION_KEY isn\'t configured on the server.');
  }
  return ring;
}

async function receivingConnection(tx: DbExecutor, scope: Scope, connectionId: string, lock = false) {
  const query = tx
    .select()
    .from(channelConnection)
    .where(and(eq(channelConnection.orgId, scope.orgId), eq(channelConnection.propertyId, scope.propertyId), eq(channelConnection.id, connectionId)));
  const [row] = lock ? await query.for('update') : await query;
  return row && (RECEIVING as readonly string[]).includes(row.status) ? row : undefined;
}

async function propertyCurrency(tx: DbExecutor, scope: Scope) {
  const [row] = await tx.select({ currency: property.currency }).from(property).where(and(eq(property.orgId, scope.orgId), eq(property.id, scope.propertyId)));
  return row!.currency;
}

/** The queue's columns for a revision, read without failing: an unreadable one is stored and waits for a person. */
function summaryOf(raw: RawRevision, currency: string) {
  try {
    const revision = parseRevision(raw, currency);
    return {
      revision,
      columns: {
        kind: revision.kind,
        otaName: revision.otaName,
        otaCode: revision.otaCode,
        guestName: `${revision.guest.firstName} ${revision.guest.lastName}`.trim(),
        arrival: revision.arrival,
        departure: revision.departure,
        rooms: revision.rooms.length,
        amountMinor: revision.amountMinor,
        commissionMinor: revision.commissionMinor,
        currency: revision.currency,
      },
    };
  } catch {
    const a = raw.attributes;
    const status = typeof a.status === 'string' ? a.status : '';
    return {
      revision: null,
      columns: {
        kind: status === 'cancelled' ? 'cancel' as const : status === 'modified' ? 'modify' as const : status === 'new' ? 'new' as const : null,
        otaName: typeof a.ota_name === 'string' ? a.ota_name.slice(0, 100) : null,
        otaCode: typeof a.ota_reservation_code === 'string' ? a.ota_reservation_code.slice(0, 100) : null,
      },
    };
  }
}

export type PullOutcome = { fetched: number; stored: number } | { error: string };

/**
 * `channel.pull`: stores the revisions the partner hasn't had acknowledged. A transient partner failure
 * throws (the job retries); a refused key marks the connection, like a failed push.
 */
export async function pullBookings(tx: DbExecutor, scope: Scope, connectionId: string, http?: Http): Promise<PullOutcome> {
  const connection = await receivingConnection(tx, scope, connectionId);
  if (!connection) {
    return { fetched: 0, stored: 0 };
  }
  const apiKey = await storedKey(tx, scope, connection.provider);
  if (apiKey === null && connection.provider !== 'fake') {
    return { error: 'no_key' };
  }
  const config = { apiKey: apiKey ?? '', testMode: connection.testMode, partnerPropertyId: connection.partnerPropertyId };
  let raws: RawRevision[];
  try {
    raws = await channelProviderFor(connection.provider).fetchBookings(config, http);
  } catch (error) {
    if (error instanceof ChannelError && error.reason !== 'unavailable' && error.reason !== 'rate_limited') {
      await tx
        .update(channelConnection)
        .set({ lastError: error.reason, updatedAt: new Date(), ...(connection.status === 'active' && { status: 'error' as const }) })
        .where(eq(channelConnection.id, connection.id));
      return { error: error.reason };
    }
    throw error;
  }

  const currency = await propertyCurrency(tx, scope);
  const ring = keyring();
  let stored = 0;
  for (const raw of raws) {
    if (!raw.id || raw.id.length > 100) {
      continue;
    }
    const { revision, columns } = summaryOf(raw, currency);
    const sealed = encryptSecret(ring, payloadContext(connection.id, raw.id), JSON.stringify(raw.attributes));
    const bookingId = revision?.bookingId ?? (typeof raw.attributes.booking_id === 'string' ? raw.attributes.booking_id : raw.id);
    const receivedAt = revision?.receivedAt ? new Date(`${revision.receivedAt.replace(/Z?$/, 'Z')}`) : new Date();
    const inserted = await tx
      .insert(channelBooking)
      .values({
        orgId: scope.orgId,
        propertyId: scope.propertyId,
        connectionId: connection.id,
        bookingId: bookingId.slice(0, 100),
        revisionId: raw.id,
        ...columns,
        receivedAt: Number.isNaN(receivedAt.getTime()) ? new Date() : receivedAt,
        payloadCiphertext: sealed.ciphertext,
        payloadKeyVersion: sealed.keyVersion,
      })
      .onConflictDoNothing({ target: [channelBooking.connectionId, channelBooking.revisionId] })
      .returning({ id: channelBooking.id });
    stored += inserted.length;
  }
  await tx.update(channelConnection).set({ bookingsPulledAt: new Date() }).where(eq(channelConnection.id, connection.id));
  if (raws.length > 0) {
    // After this commit: tell the partner they are safe, and apply them
    await emit(tx, 'channel.ack', { propertyId: scope.propertyId, connectionId: connection.id }, { dedupeKey: `${connection.id}:${raws.map(r => r.id).sort().join(',').slice(0, 200)}` });
    await requestApply(tx, scope, connection.id);
  }
  return { fetched: raws.length, stored };
}

/** `channel.ack`: acknowledges every stored revision the partner still offers. */
export async function ackBookings(tx: DbExecutor, scope: Scope, connectionId: string, http?: Http) {
  const connection = await receivingConnection(tx, scope, connectionId);
  if (!connection) {
    return { acked: 0 };
  }
  const pending = await tx
    .select({ id: channelBooking.id, revisionId: channelBooking.revisionId })
    .from(channelBooking)
    .where(and(eq(channelBooking.orgId, scope.orgId), eq(channelBooking.connectionId, connection.id), isNull(channelBooking.ackedAt)))
    .orderBy(asc(channelBooking.receivedAt))
    .limit(200);
  if (pending.length === 0) {
    return { acked: 0 };
  }
  const apiKey = await storedKey(tx, scope, connection.provider);
  const config = { apiKey: apiKey ?? '', testMode: connection.testMode, partnerPropertyId: connection.partnerPropertyId };
  const provider = channelProviderFor(connection.provider);
  const done: string[] = [];
  for (const row of pending) {
    try {
      await provider.ackBooking(config, row.revisionId, http);
      done.push(row.id);
    } catch (error) {
      // Already gone at the partner: nothing left to acknowledge
      if (error instanceof ChannelError && error.reason === 'not_found') {
        done.push(row.id);
        continue;
      }
      // The job retries; what was acknowledged is acknowledged again, which the partner accepts
      throw error;
    }
  }
  await tx.update(channelBooking).set({ ackedAt: new Date() }).where(inArray(channelBooking.id, done));
  return { acked: done.length };
}

/** Queues `channel.apply` for a connection (deduplicated while one is waiting). */
function requestApply(tx: DbExecutor, scope: Scope, connectionId: string) {
  return emit(tx, 'channel.apply', { propertyId: scope.propertyId, connectionId }, { dedupeKey: `${connectionId}:${crypto.randomUUID()}` });
}

/** The property as a context for the system acting on it: every permission, audited as `system`. */
export async function systemContext(tx: DbExecutor, scope: Scope, userId = 'system'): Promise<TenantContext> {
  const [row] = await tx
    .select({ slug: property.slug, name: property.name, timezone: property.timezone, currency: property.currency, fiscalCalendar: property.fiscalCalendar, country: property.country, businessDate: property.currentBusinessDate })
    .from(property)
    .where(and(eq(property.orgId, scope.orgId), eq(property.id, scope.propertyId)));
  return {
    scope: 'property',
    orgId: scope.orgId,
    propertyId: scope.propertyId,
    userId,
    orgRole: ORG_ROLE.ADMIN,
    role: null,
    impersonatorUserId: null,
    grants: [],
    requestId: crypto.randomUUID(),
    propertySlug: row!.slug,
    propertyName: row!.name,
    timezone: row!.timezone,
    currency: row!.currency,
    businessDate: row!.businessDate,
    fiscalCalendar: row!.fiscalCalendar,
    country: row!.country,
  };
}

/** A refusal while applying: the revision waits for a person with this reason. */
class Attention extends Error {
  constructor(public readonly reason: string, public readonly detail: Record<string, unknown> = {}) {
    super(reason);
  }
}

/** The reason a refused apply shows in the queue, from the service's error. */
function attentionOf(error: unknown): Attention | undefined {
  if (error instanceof Attention) {
    return error;
  }
  const domain = error instanceof DomainError ? error : translatePgError(error);
  if (!domain) {
    return undefined;
  }
  const fields = (domain.fieldErrors ?? {}) as Record<string, string[] | undefined>;
  const reason = domain.code === 'NO_AVAILABILITY'
    ? 'sold_out'
    : fields.arrival?.[0] === 'past' || fields.arrival?.[0] === 'passed'
      ? 'arrival_passed'
      : fields.departure?.[0] === 'beyond_horizon'
        ? 'beyond_horizon'
        : fields.ratePlanId?.[0] === 'restricted'
          ? 'occupancy'
          : fields.ratePlanId?.[0] === 'unavailable'
            ? 'plan_unavailable'
            : fields.status
              ? 'not_confirmed'
              : domain.code === 'NOT_FOUND'
                ? 'room_type_unavailable'
                : domain.code.toLowerCase();
  return new Attention(reason, { message: domain.message, ...fields });
}

/** The revision's raw attributes, decrypted. */
async function rawOf(row: typeof channelBooking.$inferSelect): Promise<RawRevision> {
  const json = decryptSecret(keyring(), payloadContext(row.connectionId, row.revisionId), { ciphertext: row.payloadCiphertext, keyVersion: row.payloadKeyVersion });
  return { id: row.revisionId, attributes: JSON.parse(json) as Record<string, unknown> };
}

/** The guest for a booking: the one its reservations already have, else a match by email or phone, else a new profile. */
async function guestFor(tx: DbExecutor, ctx: TenantContext, revision: ChannelRevision, existing: string | null, audit: Audit) {
  if (existing) {
    return existing;
  }
  const { email, country } = revision.guest;
  const phone = revision.guest.phone ? normalizePhone(revision.guest.phone, country ?? ctx.country) : null;
  if (email || phone) {
    const [match] = await tx
      .select({ id: guest.id })
      .from(guest)
      .where(and(eq(guest.orgId, ctx.orgId), or(email ? eq(guest.email, email) : undefined, phone ? eq(guest.phone, phone) : undefined)))
      .orderBy(asc(guest.createdAt))
      .limit(1);
    if (match) {
      return match.id;
    }
  }
  const org: OrgContext = { scope: 'org', orgId: ctx.orgId, userId: ctx.userId, orgRole: ctx.orgRole, impersonatorUserId: null, grants: [], requestId: ctx.requestId };
  const nationality = country && (COUNTRY_CODES as readonly string[]).includes(country) ? country : '';
  const input = ImportedGuestInput.parse({
    firstName: revision.guest.firstName,
    lastName: revision.guest.lastName,
    email: email && z.email().safeParse(email).success ? email : '',
    phone: phone ?? '',
    nationality,
    idDocType: '',
    dob: '',
    address: { line: '', city: '', country: '' },
    company: '',
    notes: `Booked on ${revision.otaName}`,
    vip: false,
    marketingConsent: false,
    ignoreDuplicates: true,
  });
  return (await createGuest(org, tx, input, audit)).id;
}

/** The room type and plan a revision room sells as: staff's choice when resolving, else the mapping. */
async function mappedRoom(tx: DbExecutor, scope: Scope, connectionId: string, room: RevisionRoom, override: Override = {}) {
  if (override.roomTypeId && override.ratePlanId) {
    return { roomTypeId: override.roomTypeId, ratePlanId: override.ratePlanId };
  }
  const rows = await tx
    .select({ room: channelMapping.channelRoomCode, rate: channelMapping.channelRateCode, roomTypeId: channelMapping.roomTypeId, ratePlanId: channelMapping.ratePlanId })
    .from(channelMapping)
    .where(and(eq(channelMapping.orgId, scope.orgId), eq(channelMapping.connectionId, connectionId), eq(channelMapping.channelRoomCode, room.roomCode ?? '')));
  const roomRow = rows.find(r => r.rate === null);
  if (!room.roomCode || !roomRow?.roomTypeId) {
    throw new Attention('unmapped_room', { roomCode: room.roomCode });
  }
  const rateRow = rows.find(r => r.rate !== null && r.rate === room.rateCode);
  if (!room.rateCode || !rateRow?.ratePlanId) {
    throw new Attention('unmapped_rate', { rateCode: room.rateCode });
  }
  return { roomTypeId: roomRow.roomTypeId, ratePlanId: rateRow.ratePlanId };
}

type Links = { roomKey: string; reservationId: string; roomTypeId: string; status: string; version: number; guestId: string }[];

async function linksOf(tx: DbExecutor, scope: Scope, connectionId: string, bookingId: string): Promise<Links> {
  return tx
    .select({
      roomKey: channelBookingRoom.roomKey,
      reservationId: channelBookingRoom.reservationId,
      roomTypeId: reservation.roomTypeId,
      status: reservation.status,
      version: reservation.version,
      guestId: reservation.guestId,
    })
    .from(channelBookingRoom)
    .innerJoin(reservation, eq(reservation.id, channelBookingRoom.reservationId))
    .where(and(eq(channelBookingRoom.orgId, scope.orgId), eq(channelBookingRoom.connectionId, connectionId), eq(channelBookingRoom.bookingId, bookingId)));
}

export type Override = { roomTypeId?: string; ratePlanId?: string };

/**
 * Makes the booking's reservations match `revision`. Throws Attention (or a DomainError) when it can't:
 * the caller rolls the savepoint back. `override` books every room as another room type or plan (a
 * resolve by staff).
 */
async function applyRevision(tx: DbExecutor, ctx: TenantContext, connectionId: string, revision: ChannelRevision, audit: Audit, override: Override = {}) {
  const links = await linksOf(tx, ctx, connectionId, revision.bookingId);
  const live = links.filter(l => l.status === 'confirmed');
  const sale = (room: RevisionRoom): ChannelSale => ({ channelRef: revision.otaCode, channel: revision.otaName, nights: new Map(room.nights.map(n => [n.night, n.amountMinor])), reason: OTA_PRICE });
  const cancel = async (link: Links[number]) => {
    await cancelReservation(ctx, tx, { id: link.reservationId, version: link.version, reason: `Cancelled on ${revision.otaName} (${revision.otaCode})`.slice(0, 500), waiveFee: true }, audit);
  };

  if (revision.kind === 'cancel') {
    if (links.some(l => l.status === 'checked_in' || l.status === 'checked_out')) {
      throw new Attention('in_house');
    }
    for (const link of live) {
      await cancel(link);
    }
    return { booked: 0, changed: 0, cancelled: live.length };
  }
  if (revision.rooms.length === 0) {
    throw new Attention('no_rooms');
  }

  const guarantee = revision.paymentCollect === 'ota' ? 'company' : revision.card ? 'card' : 'none';
  const specialRequests = revision.notes ?? '';
  const guestId = await guestFor(tx, ctx, revision, links[0]?.guestId ?? null, audit);
  const counts = { booked: 0, changed: 0, cancelled: 0 };
  const wanted = new Set(revision.rooms.map(r => r.key));
  for (const link of live.filter(l => !wanted.has(l.roomKey))) {
    await cancel(link);
    counts.cancelled++;
  }
  for (const room of revision.rooms) {
    const mapped = await mappedRoom(tx, ctx, connectionId, room, override);
    const stay = { roomTypeId: mapped.roomTypeId, ratePlanId: mapped.ratePlanId, arrival: room.arrival, departure: room.departure, adults: room.adults, children: room.children };
    const link = links.find(l => l.roomKey === room.key);
    if (link && (link.status === 'checked_in' || link.status === 'checked_out')) {
      throw new Attention('in_house');
    }
    if (link?.status === 'confirmed') {
      const result = await modifyReservation(ctx, tx, ModifyReservationInput.parse({ id: link.reservationId, version: link.version, ...stay, guarantee, specialRequests, override: null }), audit, sale(room));
      counts.changed += result.changed ? 1 : 0;
      continue;
    }
    const made = await createReservation(ctx, tx, CreateReservationInput.parse({ guestId, ...stay, source: 'direct', guarantee, specialRequests, override: null }), audit, undefined, sale(room));
    counts.booked++;
    if (link) {
      await tx.update(channelBookingRoom).set({ reservationId: made.id }).where(and(eq(channelBookingRoom.connectionId, connectionId), eq(channelBookingRoom.bookingId, revision.bookingId), eq(channelBookingRoom.roomKey, room.key)));
    } else {
      await tx.insert(channelBookingRoom).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, connectionId, bookingId: revision.bookingId, roomKey: room.key, reservationId: made.id });
    }
    if (revision.paymentCollect === 'ota') {
      // Prepaid on the OTA: the room is billed to the OTA on window 2, which settles in the city ledger under
      // the OTA's company account (Unit 11.3); extras stay with the guest (window 1)
      const ota = await otaAccount(tx, ctx, revision.otaName);
      const window = await addWindow(ctx, tx, { reservationId: made.id, payeeType: 'company', payeeName: ota.name, payeePan: ota.taxId }, audit, { companyAccountId: ota.id });
      await addRoutingRule(ctx, tx, { reservationId: made.id, match: { kind: 'category', category: 'room' }, targetFolioId: window.id, validFrom: null, validTo: null }, audit);
    }
  }
  return counts;
}

export type ApplyOutcome = { applied: number; attention: number; remaining: boolean };

/**
 * `channel.apply`: applies the connection's oldest received revision. One booking's older revisions that
 * still wait (received or needing attention) are superseded by it: it states the booking as it is now.
 */
export async function applyNext(tx: DbExecutor, scope: Scope, connectionId: string): Promise<ApplyOutcome> {
  const connection = await receivingConnection(tx, scope, connectionId, true);
  if (!connection) {
    return { applied: 0, attention: 0, remaining: false };
  }
  const [row] = await tx
    .select()
    .from(channelBooking)
    .where(and(eq(channelBooking.orgId, scope.orgId), eq(channelBooking.connectionId, connection.id), eq(channelBooking.status, 'received')))
    .orderBy(asc(channelBooking.receivedAt), asc(channelBooking.createdAt))
    .limit(1);
  if (!row) {
    return { applied: 0, attention: 0, remaining: false };
  }
  const ctx = await systemContext(tx, scope);
  const outcome = await settle(tx, ctx, row, {});
  const [more] = await tx
    .select({ id: channelBooking.id })
    .from(channelBooking)
    .where(and(eq(channelBooking.orgId, scope.orgId), eq(channelBooking.connectionId, connection.id), eq(channelBooking.status, 'received')))
    .limit(1);
  if (more) {
    await requestApply(tx, scope, connection.id);
  }
  return { applied: outcome.status === 'applied' ? 1 : 0, attention: outcome.status === 'needs_attention' ? 1 : 0, remaining: Boolean(more) };
}

/**
 * Applies one stored revision in a savepoint: `applied`, or `needs_attention` with nothing taken. A staff
 * resolve passes its own `audit` (the change is theirs), the `override` they chose and the `resolution`;
 * the worker's apply is audited as the system.
 */
export async function settle(tx: DbExecutor, ctx: TenantContext, row: typeof channelBooking.$inferSelect, options: { override?: Override; resolution?: string; audit?: Audit; before?: (sp: DbExecutor, revision: ChannelRevision) => Promise<void> }) {
  const scope = { orgId: ctx.orgId, propertyId: ctx.propertyId };
  const base: Audit = options.audit ?? (entry => recordSystemAudit(tx, scope, entry));
  const audit: Audit = entry => base({ ...entry, after: { ...(entry.after as object | undefined), channelBooking: row.id } });
  // Older revisions of this booking still waiting are replaced by this one
  await tx
    .update(channelBooking)
    .set({ status: 'superseded' })
    .where(and(
      eq(channelBooking.orgId, ctx.orgId),
      eq(channelBooking.connectionId, row.connectionId),
      eq(channelBooking.bookingId, row.bookingId),
      ne(channelBooking.id, row.id),
      inArray(channelBooking.status, ['received', 'needs_attention']),
      sql`(${channelBooking.receivedAt}, ${channelBooking.createdAt}) < (${row.receivedAt}, ${row.createdAt})`,
    ));

  let revision: ChannelRevision;
  try {
    revision = parseRevision(await rawOf(row), ctx.currency);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const reason = message.startsWith('currency_mismatch') ? 'currency_mismatch' : 'unreadable';
    await markAttention(tx, ctx, row, new Attention(reason, { message: message.slice(0, 300) }), options.audit);
    return { status: 'needs_attention' as const, reason };
  }
  try {
    const counts = await tx.transaction(async (sp) => {
      await options.before?.(sp, revision);
      return applyRevision(sp, ctx, row.connectionId, revision, audit, options.override);
    });
    await tx
      .update(channelBooking)
      .set({ status: 'applied', reason: null, detail: null, appliedAt: new Date(), ...(options.resolution && { resolvedBy: ctx.userId, resolution: options.resolution }) })
      .where(eq(channelBooking.id, row.id));
    await audit({ action: 'channel_booking.apply', entityType: 'channel_booking', entityId: row.id, after: { kind: revision.kind, otaName: revision.otaName, otaCode: revision.otaCode, ...counts, ...(options.resolution && { resolution: options.resolution }) } });
    return { status: 'applied' as const, reason: null };
  } catch (error) {
    const attention = attentionOf(error);
    if (!attention) {
      throw error;
    }
    await markAttention(tx, ctx, row, attention, options.audit);
    return { status: 'needs_attention' as const, reason: attention.reason };
  }
}

/** A stored revision's details for the queue: the guest's contact, the rooms, and how each would sell. */
export async function revisionOf(row: typeof channelBooking.$inferSelect, currency: string) {
  return parseRevision(await rawOf(row), currency);
}

async function markAttention(tx: DbExecutor, ctx: TenantContext, row: typeof channelBooking.$inferSelect, attention: Attention, audit?: Audit) {
  await tx.update(channelBooking).set({ status: 'needs_attention', reason: attention.reason, detail: attention.detail }).where(eq(channelBooking.id, row.id));
  await (audit ?? (entry => recordSystemAudit(tx, { orgId: ctx.orgId, propertyId: ctx.propertyId }, entry)))({
    action: 'channel_booking.needs_attention',
    entityType: 'channel_booking',
    entityId: row.id,
    after: { reason: attention.reason, otaName: row.otaName, otaCode: row.otaCode },
  });
}

/** Connections whose feed is read every two minutes (platform job, system transaction). */
export function receivingConnections(tx: DbExecutor) {
  return tx
    .select({ orgId: channelConnection.orgId, propertyId: channelConnection.propertyId, id: channelConnection.id })
    .from(channelConnection)
    .where(inArray(channelConnection.status, [...RECEIVING]));
}

/**
 * What a deliberate overbooking of a waiting revision must make room for: per room type, the nights its
 * rooms need and how many rooms, leaving out nights a room already holds on the same type. Throws the
 * mapping's refusal (an unmapped room can't be overbooked into anything).
 */
export async function roomsNeeded(tx: DbExecutor, ctx: TenantContext, row: typeof channelBooking.$inferSelect, override: Override = {}) {
  const revision = await revisionOf(row, ctx.currency);
  const links = await linksOf(tx, ctx, row.connectionId, revision.bookingId);
  const need = new Map<string, number>();
  for (const room of revision.rooms) {
    const { roomTypeId } = await mappedRoom(tx, ctx, row.connectionId, room, override);
    const link = links.find(l => l.roomKey === room.key && l.status === 'confirmed' && l.roomTypeId === roomTypeId);
    const held = link
      ? new Set((await tx.select({ night: reservationNight.stayDate }).from(reservationNight).where(and(eq(reservationNight.orgId, ctx.orgId), eq(reservationNight.reservationId, link.reservationId)))).map(n => n.night))
      : new Set<string>();
    for (const { night } of room.nights.filter(n => !held.has(n.night))) {
      need.set(`${roomTypeId}|${night}`, (need.get(`${roomTypeId}|${night}`) ?? 0) + 1);
    }
  }
  const groups = new Map<string, { roomTypeId: string; rooms: number; nights: string[] }>();
  for (const [key, rooms] of need) {
    const [roomTypeId, night] = key.split('|') as [string, string];
    const group = groups.get(`${roomTypeId}|${rooms}`) ?? { roomTypeId, rooms, nights: [] };
    group.nights.push(night);
    groups.set(`${roomTypeId}|${rooms}`, group);
  }
  return [...groups.values()];
}

/** Whether an error is a mapping or payload refusal, and its reason. */
export const refusalOf = (error: unknown) => attentionOf(error)?.reason;
