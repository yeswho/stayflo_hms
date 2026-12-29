import type { PortalBookData, PortalCancelData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { PartnerContext } from '@/server/partner-action';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { chargeTaxesIn, computeTaxes } from '@/features/accounting';
import { itemsOf, linkWindow, lockCompanyAccount } from '@/features/city-ledger';
import { createGuest, ImportedGuestInput } from '@/features/guests/server';
import { availabilityIn } from '@/features/rates';
import { cancelReservation, createReservation } from '@/features/reservations';
import { folio, guest, property, ratePlan, reservation, reservationNight } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { ORG_ROLE } from '@/server/rbac';
import { toDecimalString } from '@/utils/money';
import 'server-only';

// Booking through the partner portal (Unit 12.2, FR-24.2, ARCHITECTURE §7.11). In one transaction, with the
// partner_scope policies on: check the account may book (active, under its credit limit) → find or create
// the guest → createReservation on one of the account's plans (source `portal`, the room sold, the OTAs
// told) → bill window 1 to the account → tell the hotel. A partner cancels its own bookings under the plan's
// policy, as a guest would on the website.

type Audit = (entry: AuditEntry) => Promise<void>;

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION_ERROR', ...detail: string[]) =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason, ...detail] } });

/**
 * The property as a context for the reservation and city ledger services, acting as the partner: no role,
 * so `can()` refuses every permission (no rate overrides, no fee waivers).
 */
export async function partnerActor(tx: DbExecutor, ctx: PartnerContext): Promise<TenantContext> {
  const [row] = await tx
    .select({ slug: property.slug, name: property.name, timezone: property.timezone, currency: property.currency, fiscalCalendar: property.fiscalCalendar, country: property.country, businessDate: property.currentBusinessDate })
    .from(property)
    .where(and(eq(property.orgId, ctx.orgId), eq(property.id, ctx.propertyId)));
  return {
    scope: 'property',
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    userId: ctx.userId,
    orgRole: ORG_ROLE.MEMBER,
    role: null,
    impersonatorUserId: null,
    grants: [],
    requestId: ctx.requestId,
    propertySlug: row!.slug,
    propertyName: row!.name,
    timezone: row!.timezone,
    currency: row!.currency,
    businessDate: row!.businessDate,
    fiscalCalendar: row!.fiscalCalendar,
    country: row!.country,
  };
}

/**
 * What booked stays come to with their taxes, as the quote prices them: each night's stored price taxed
 * per night, plus the exclusive taxes unless its plan includes them. The taxes are read once.
 */
export async function taxedTotals(tx: DbExecutor, scope: { orgId: string; propertyId: string; currency: string }, reservationIds: string[]): Promise<Map<string, bigint>> {
  if (reservationIds.length === 0) {
    return new Map();
  }
  const nights = await tx
    .select({ reservationId: reservation.id, night: reservationNight.stayDate, amountMinor: reservationNight.amountMinor, persons: sql<number>`${reservation.adults} + ${reservation.children}`, taxInclusive: ratePlan.taxInclusive })
    .from(reservationNight)
    .innerJoin(reservation, and(eq(reservation.orgId, reservationNight.orgId), eq(reservation.id, reservationNight.reservationId)))
    .innerJoin(ratePlan, eq(ratePlan.id, reservationNight.ratePlanId))
    .where(and(eq(reservation.orgId, scope.orgId), inArray(reservation.id, reservationIds)));
  const taxes = await chargeTaxesIn(tx, scope, { systemKey: 'room' });
  const totals = new Map<string, bigint>(reservationIds.map(id => [id, 0n]));
  for (const n of nights) {
    const added = computeTaxes({ amountMinor: n.amountMinor, currency: scope.currency, nights: 1, persons: Number(n.persons), inclusive: n.taxInclusive, businessDate: n.night }, taxes)
      .reduce((sum, line) => sum + (line.inclusive ? 0n : line.amountMinor), 0n);
    totals.set(n.reservationId, (totals.get(n.reservationId) ?? 0n) + n.amountMinor + added);
  }
  return totals;
}

/**
 * What the account has committed: its open city ledger items, plus its portal bookings not billed yet
 * (confirmed or in house) at what they come to with taxes.
 */
export async function exposureOf(tx: DbExecutor, scope: { orgId: string; propertyId: string; currency: string }, companyAccountId: string) {
  const open = (await itemsOf(tx, scope, companyAccountId, { openOnly: true })).reduce((sum, item) => sum + item.openMinor, 0n);
  const pending = await tx
    .select({ id: reservation.id })
    .from(reservation)
    .where(and(eq(reservation.orgId, scope.orgId), eq(reservation.propertyId, scope.propertyId), eq(reservation.companyAccountId, companyAccountId), inArray(reservation.status, ['confirmed', 'checked_in'])));
  const booked = [...(await taxedTotals(tx, scope, pending.map(r => r.id))).values()].reduce((sum, total) => sum + total, 0n);
  return open + booked;
}

/** The guest's profile: the one with this email and last name in the group, else a new one. */
async function guestFor(actor: TenantContext, tx: DbExecutor, input: PortalBookData, audit: Audit) {
  if (input.email) {
    const [match] = await tx
      .select({ id: guest.id })
      .from(guest)
      .where(and(eq(guest.orgId, actor.orgId), eq(guest.email, input.email), sql`lower(${guest.lastName}) = lower(${input.lastName})`))
      .orderBy(asc(guest.createdAt))
      .limit(1);
    if (match) {
      return match.id;
    }
  }
  const profile = ImportedGuestInput.parse({
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email ?? '',
    phone: input.phone?.replaceAll(/[\s-]/g, '') ?? '',
    nationality: '',
    idDocType: '',
    dob: '',
    address: { line: '', city: '', country: '' },
    company: '',
    notes: '',
    vip: false,
    marketingConsent: false,
    ignoreDuplicates: true,
  });
  const org = { scope: 'org' as const, orgId: actor.orgId, userId: actor.userId, orgRole: actor.orgRole, impersonatorUserId: null, grants: [], requestId: actor.requestId };
  return (await createGuest(org, tx, profile, audit)).id;
}

/** Books a stay for the account on one of its plans, confirmed at once and billed to it. */
export async function bookForPartner(ctx: PartnerContext, tx: DbExecutor, input: PortalBookData, audit: Audit) {
  const actor = await partnerActor(tx, ctx);
  const account = await lockCompanyAccount(tx, ctx, ctx.partnerAccountId);
  if (!account.isActive) {
    throw field('companyAccountId', 'inactive', 'Your account with the hotel is switched off. Please contact the hotel.', 'CONFLICT');
  }
  // Quote it as createReservation will, for the credit check; it refuses everything else
  const found = await availabilityIn(tx, actor, input, { roomTypeId: input.roomTypeId, ratePlanId: input.ratePlanId }, { accountId: account.id });
  const offer = found.ok ? found.types[0]?.plans[0] : undefined;
  if (!offer) {
    throw field('ratePlanId', 'unavailable', 'This rate isn\'t available to your account.', 'CONFLICT');
  }
  if (offer.quote.ok && account.creditLimitMinor !== null) {
    const exposure = await exposureOf(tx, actor, account.id);
    if (exposure + offer.quote.totalMinor > account.creditLimitMinor) {
      const left = account.creditLimitMinor > exposure ? account.creditLimitMinor - exposure : 0n;
      throw field('companyAccountId', 'over_credit_limit', 'This booking is over your account\'s credit limit. Please contact the hotel.', 'CONFLICT', toDecimalString(left, actor.currency));
    }
  }

  const guestId = await guestFor(actor, tx, input, audit);
  const requests = [input.reference && `Ref ${input.reference}`, input.requests].filter(Boolean).join(' · ') || null;
  const booked = await createReservation(actor, tx, {
    guestId,
    roomTypeId: input.roomTypeId,
    ratePlanId: input.ratePlanId,
    arrival: input.arrival,
    departure: input.departure,
    adults: input.adults,
    children: input.children,
    source: 'direct',
    guarantee: 'company',
    specialRequests: requests,
    override: null,
  }, audit, undefined, undefined, { companyAccountId: account.id });

  // The stay is the account's: window 1 is billed to it, so check-out moves it to the city ledger
  const [window] = await tx
    .select({ id: folio.id })
    .from(folio)
    .where(and(eq(folio.orgId, ctx.orgId), eq(folio.propertyId, ctx.propertyId), eq(folio.reservationId, booked.id), eq(folio.windowNo, 1)));
  await linkWindow(actor, tx, { folioId: window!.id, companyAccountId: account.id }, audit);

  const total = offer.quote.ok ? offer.quote.totalMinor : 0n;
  await audit({
    action: 'partner.book',
    entityType: 'reservation',
    entityId: booked.id,
    after: { confirmationNo: booked.confirmationNo, companyAccountId: account.id, memberId: ctx.memberId, total: toDecimalString(total, actor.currency), reference: input.reference },
  });
  await emit(tx, 'notification', {
    propertyId: ctx.propertyId,
    kind: 'partner_booking',
    audience: 'general_manager',
    refId: booked.id,
    since: new Date().toISOString(),
    detail: { confirmationNo: booked.confirmationNo, account: account.name.slice(0, 200), amount: toDecimalString(total, actor.currency), currency: actor.currency },
  }, { dedupeKey: `partner_booking:${booked.id}` });
  return { reservationId: booked.id, confirmationNo: booked.confirmationNo };
}

/**
 * Cancels one of the account's bookings under its plan's policy (the fee, if any, is charged as for any
 * cancellation). Only a confirmed booking: one in house or done is the hotel's to change.
 */
export async function cancelForPartner(ctx: PartnerContext, tx: DbExecutor, input: PortalCancelData, audit: Audit) {
  const actor = await partnerActor(tx, ctx);
  // The partner_scope policy hides other accounts' bookings; the account check says so in the code too
  const [row] = await tx
    .select({ id: reservation.id, confirmationNo: reservation.confirmationNo, companyAccountId: reservation.companyAccountId })
    .from(reservation)
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, input.reservationId)));
  if (!row || row.companyAccountId !== ctx.partnerAccountId) {
    throw field('reservationId', 'not_found', 'There is no such booking for your account.', 'NOT_FOUND');
  }
  const result = await cancelReservation(actor, tx, { id: row.id, version: input.version, waiveFee: false, reason: `Cancelled by ${ctx.accountName} in the partner portal`.slice(0, 500) }, audit);
  await emit(tx, 'notification', {
    propertyId: ctx.propertyId,
    kind: 'partner_cancellation',
    audience: 'general_manager',
    refId: row.id,
    since: new Date().toISOString(),
    detail: { confirmationNo: row.confirmationNo, account: ctx.accountName.slice(0, 200) },
  }, { dedupeKey: `partner_cancellation:${row.id}` });
  return result;
}
