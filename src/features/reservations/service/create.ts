import type { ChannelSale, CreateReservationData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { openReservationFolio } from '@/features/folio';
import { availabilityIn } from '@/features/rates';
import { guest, roomTypeInventory } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { can } from '@/server/rbac';
import { addDays } from '@/utils/BusinessDate';
import { toDecimalString, toMinor } from '@/utils/money';
import { channelBlocks, confirmationPrefix } from '../model';
import { confirmationSequence, reservation, reservationNight } from '../schema';
import { writeVehicles } from './vehicles';
import 'server-only';

// Creating a reservation (PRD FR-6.1, FR-6.2, FR-6.6, ARCHITECTURE §7.1, ADR-005), in one transaction:
// quote → sell one room on every night (the inventory CHECK refuses overselling) → number → reservation and
// night snapshot → folio window 1 → outbox → audit. Any failure rolls all of it back.

type Audit = (entry: AuditEntry) => Promise<void>;

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

/** Takes the property's next confirmation number under the sequence row's lock. */
async function nextConfirmationNo(tx: DbExecutor, ctx: TenantContext) {
  const result = await tx.execute(sql`
    insert into ${confirmationSequence} (org_id, property_id, prefix, next_value)
    values (${ctx.orgId}, ${ctx.propertyId}::uuid, ${confirmationPrefix(ctx.propertySlug)}, 100002)
    on conflict (property_id) do update set next_value = ${confirmationSequence}.next_value + 1
    returning prefix, next_value - 1 as value`);
  const [row] = rowsOf<{ prefix: string; value: number }>(result);
  return `${row!.prefix}-${row!.value}`;
}

/** The booker's name, for the folio's payee; NOT_FOUND when the guest isn't the organization's. */
export async function bookerName(tx: DbExecutor, ctx: TenantContext, guestId: string) {
  const [booker] = await tx
    .select({ firstName: guest.firstName, lastName: guest.lastName })
    .from(guest)
    .where(and(eq(guest.orgId, ctx.orgId), eq(guest.id, guestId)));
  if (!booker) {
    throw new DomainError('NOT_FOUND', 'This guest does not exist in your organization.', { fieldErrors: { guestId: ['not_found'] } });
  }
  return `${booker.firstName} ${booker.lastName}`.trim();
}

type NewReservation = Omit<typeof reservation.$inferInsert, 'orgId' | 'propertyId' | 'id' | 'confirmationNo' | 'createdBy'>;

/**
 * Numbers and stores a reservation whose nights are already taken from inventory: the reservation, its
 * night snapshot (in date order), folio window 1 and `reservation.created`. Shared by booking and the
 * group pick-up (Unit 12.1).
 */
export async function insertReservation(tx: DbExecutor, ctx: TenantContext, values: NewReservation, nights: { night: string; amountMinor: bigint; quotedMinor: bigint }[], payee: string) {
  const confirmationNo = await nextConfirmationNo(tx, ctx);
  const [created] = await tx
    .insert(reservation)
    .values({ ...values, orgId: ctx.orgId, propertyId: ctx.propertyId, confirmationNo, createdBy: ctx.userId })
    .returning({ id: reservation.id });
  const reservationId = created!.id;
  await tx.insert(reservationNight).values([...nights].sort((a, b) => a.night.localeCompare(b.night)).map(n => ({
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    reservationId,
    stayDate: n.night,
    ratePlanId: values.ratePlanId,
    amountMinor: n.amountMinor,
    quotedMinor: n.quotedMinor,
    currency: ctx.currency,
  })));
  await openReservationFolio(tx, ctx, reservationId, payee);
  await emit(tx, 'reservation.created', { propertyId: ctx.propertyId, reservationId });
  return { id: reservationId, confirmationNo };
}

/**
 * `imported`: the reservation comes from an import batch (Unit 6.4): its source is `import`, and it is tagged
 * with the batch so a rollback can find it. `channel`: an OTA sale (Unit 9.4), source `ota`, at the OTA's
 * nightly prices. `partner`: booked through the partner portal (Unit 12.2), source `portal`, on one of the
 * plans negotiated for that company account, and the account's to see.
 */
export async function createReservation(
  ctx: TenantContext,
  tx: DbExecutor,
  input: CreateReservationData,
  audit: Audit,
  imported?: { batchId: string },
  channel?: ChannelSale,
  partner?: { companyAccountId: string },
) {
  if (input.override && !can(ctx, 'reservation.override_rate')) {
    throw new DomainError('FORBIDDEN', 'You can\'t override the rate.', { fieldErrors: { override: ['forbidden'] } });
  }
  const payee = await bookerName(tx, ctx, input.guestId);

  // 1. Quote, exactly as the availability search does
  const found = await availabilityIn(tx, ctx, input, { roomTypeId: input.roomTypeId, ratePlanId: input.ratePlanId }, { accountId: partner?.companyAccountId });
  if (!found.ok) {
    throw new DomainError('VALIDATION_ERROR', found.reason === 'past' ? 'Arrival is before the business date.' : 'The stay ends beyond the sellable horizon.', {
      fieldErrors: found.reason === 'past' ? { arrival: ['past'], date: [found.date] } : { departure: ['beyond_horizon'], date: [found.date] },
    });
  }
  const type = found.types[0];
  if (!type) {
    throw new DomainError('NOT_FOUND', 'This room type does not exist or is inactive.', { fieldErrors: { roomTypeId: ['not_found'] } });
  }
  const plan = type.plans[0];
  if (!plan) {
    throw new DomainError('CONFLICT', 'This rate plan is not for sale.', { fieldErrors: { ratePlanId: ['unavailable'] } });
  }
  const quote = plan.quote;
  // An override supplies the price, so a night without one is fine; every other rule still applies
  const problems = quote.ok
    ? []
    : quote.problems.filter(p => (channel ? channelBlocks(p) : !(input.override && p.reason === 'no_price')));
  if (problems.length > 0) {
    throw new DomainError('CONFLICT', 'This rate plan can\'t be sold for this stay.', {
      fieldErrors: { ratePlanId: ['restricted'], reasons: [...new Set(problems.map(p => p.reason))] },
    });
  }
  if (type.remaining === 0) {
    throw new DomainError('NO_AVAILABILITY', 'This room type is sold out for these dates.', { fieldErrors: { roomTypeId: ['sold_out'] } });
  }

  const nights = found.nights;
  const quoted = new Map(quote.nights.map(n => [n.night, n.totalMinor]));
  let overrideMinor: bigint | null = null;
  if (input.override) {
    overrideMinor = toMinor(input.override.amount, ctx.currency);
    if (overrideMinor <= 0n) {
      throw new DomainError('VALIDATION_ERROR', 'The price must be above zero.', { fieldErrors: { 'override.amount': ['not_positive'] } });
    }
  }

  // 2. Sell one room on each night. Rows lock in index order; the CHECK refuses a sale past capacity
  //    (a race lost to another booking), which action() turns into NO_AVAILABILITY.
  const sold = await tx
    .update(roomTypeInventory)
    .set({ sold: sql`${roomTypeInventory.sold} + 1` })
    .where(and(
      eq(roomTypeInventory.orgId, ctx.orgId),
      eq(roomTypeInventory.roomTypeId, type.id),
      gte(roomTypeInventory.stayDate, input.arrival),
      lt(roomTypeInventory.stayDate, input.departure),
      eq(roomTypeInventory.stopSell, false),
    ))
    .returning({ night: roomTypeInventory.stayDate });
  // The channel push follows what is sellable (Unit 9.3); the push recomputes, the event only says what changed
  await emit(tx, 'ari.changed', { propertyId: ctx.propertyId, roomTypeId: type.id, from: input.arrival, to: addDays(input.departure, -1), availabilityOnly: true });
  if (sold.length !== nights) {
    throw new DomainError('NO_AVAILABILITY', 'Some nights of this stay can\'t be sold.', { fieldErrors: { roomTypeId: ['sold_out'] } });
  }

  // 3. Number, reservation, night snapshot, folio
  const source = channel ? 'ota' : imported ? 'import' : partner ? 'portal' : input.source;
  const snapshot = sold.map(({ night }) => {
    const quotedMinor = quoted.get(night) ?? 0n;
    return { night, quotedMinor, amountMinor: channel?.nights.get(night) ?? overrideMinor ?? quotedMinor };
  });
  const { id: reservationId, confirmationNo } = await insertReservation(tx, ctx, {
    guestId: input.guestId,
    roomTypeId: type.id,
    ratePlanId: plan.id,
    arrival: input.arrival,
    departure: input.departure,
    adults: input.adults,
    children: input.children,
    source,
    companyAccountId: partner?.companyAccountId ?? null,
    channelRef: channel?.channelRef ?? null,
    channel: channel?.channel.slice(0, 100) ?? null,
    importBatchId: imported?.batchId ?? null,
    guarantee: input.guarantee,
    specialRequests: input.specialRequests,
    rateOverrideReason: channel?.reason ?? input.override?.reason ?? null,
  }, snapshot, payee);
  if (input.vehicles && input.vehicles.length > 0) {
    await writeVehicles(ctx, tx, reservationId, input.vehicles, audit);
  }

  // 4. Record who did it
  const total = snapshot.reduce((sum, n) => sum + n.amountMinor, 0n);
  await audit({
    action: 'reservation.create',
    entityType: 'reservation',
    entityId: reservationId,
    after: {
      confirmationNo,
      guestId: input.guestId,
      roomTypeId: type.id,
      ratePlanId: plan.id,
      arrival: input.arrival,
      departure: input.departure,
      adults: input.adults,
      children: input.children,
      source,
      ...(partner && { companyAccountId: partner.companyAccountId }),
      ...(channel && { channelRef: channel.channelRef, restrictionsIgnored: quote.ok ? [] : [...new Set(quote.problems.map(p => p.reason))] }),
      total: toDecimalString(total, ctx.currency),
      overbooked: type.overbooking,
      ...(input.override && {
        override: {
          amount: toDecimalString(overrideMinor!, ctx.currency),
          quotedTotal: toDecimalString(snapshot.reduce((sum, n) => sum + n.quotedMinor, 0n), ctx.currency),
        },
      }),
    },
    reason: channel?.reason ?? input.override?.reason,
  });
  return { id: reservationId, confirmationNo };
}
