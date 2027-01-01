import type { ReportQueryData, ReportRow, ReportTable } from '../model';
import type { DbExecutor } from '@/server/db';
import { and, asc, between, desc, eq, gt, inArray, isNotNull, lte, notInArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { trialBalanceRows } from '@/features/accounting';
import { agingByAccount } from '@/features/city-ledger';
import { cbmsDate, invoiceNumber, salesSplit } from '@/features/invoicing';
import { agingByVendor, cashCountOn, expensesBetween, moneyOutOn, purchasesBetween } from '@/features/payables';
import { consumptionBetween, foodCostBetween, kitchenIssuedOn, stockMovementsBetween, stockOnHand } from '@/features/stores';
import { auditLog, cbmsSync, channelBooking, channelBookingRoom, chargeCode, companyAccount, dailyStat, event, eventDay, folio, folioPosting, groupBlock, guest, invoice, orgMember, payment, property, ratePlan, reservation, reservationNight, room, roomAssignment, roomType, taxCode } from '@/models/Schema';
import { daysBetween } from '@/utils/BusinessDate';
import { divRoundHalfUp } from '@/utils/money';
import { PAGE_ROWS, REPORT_SPEC, REVENUE_BY_CODE, VENDOR_PAYMENTS_BY_METHOD } from '../model';
import 'server-only';

// The reports (FR-14.5, FR-12.3, Unit 4.11). Each returns rows keyed by its REPORT_SPEC columns, over the
// business dates `from`–`to` inclusive (or as of `to`). Reads only; the page and the export job share them.

type Scope = { orgId: string; propertyId: string };
type Totals = ReportRow | null;

const big = (value: string | null | undefined) => BigInt(value ?? '0');

/** Revenue by charge code on one business date: net charges, their taxes and the total, reversals included. */
async function revenueByCode(tx: DbExecutor, scope: Scope, date: string): Promise<[ReportRow[], Totals]> {
  const rows = await tx
    .select({
      code: chargeCode.code,
      name: chargeCode.name,
      net: sql<string>`coalesce(sum(${folioPosting.amountMinor}) filter (where ${folioPosting.kind} = 'charge'), 0)::text`,
      tax: sql<string>`coalesce(sum(${folioPosting.amountMinor}) filter (where ${folioPosting.kind} = 'tax'), 0)::text`,
    })
    .from(folioPosting)
    .innerJoin(chargeCode, eq(chargeCode.id, folioPosting.chargeCodeId))
    .where(and(
      eq(folioPosting.orgId, scope.orgId),
      eq(folioPosting.propertyId, scope.propertyId),
      eq(folioPosting.businessDate, date),
      inArray(folioPosting.kind, ['charge', 'tax']),
    ))
    .groupBy(chargeCode.code, chargeCode.name)
    .orderBy(asc(chargeCode.code));
  let net = 0n;
  let tax = 0n;
  const out = rows.map((row) => {
    net += big(row.net);
    tax += big(row.tax);
    return { ...row, total: (big(row.net) + big(row.tax)).toString() };
  });
  return [out, out.length === 0 ? null : { net: net.toString(), tax: tax.toString(), total: (net + tax).toString() }];
}

/** Occupancy, ADR and RevPAR from the closed days' statistics (night audit step 4). */
async function occupancy(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const stats = await tx
    .select()
    .from(dailyStat)
    .where(and(eq(dailyStat.orgId, scope.orgId), eq(dailyStat.propertyId, scope.propertyId), between(dailyStat.businessDate, from, to)))
    .orderBy(asc(dailyStat.businessDate));
  const sum = { available: 0, sold: 0, revenue: 0n, arrivals: 0, departures: 0, noShows: 0 };
  const rows = stats.map((s) => {
    sum.available += s.roomsAvailable;
    sum.sold += s.roomsSold;
    sum.revenue += s.roomRevenueMinor;
    sum.arrivals += s.arrivals;
    sum.departures += s.departures;
    sum.noShows += s.noShows;
    return {
      date: s.businessDate,
      rooms_available: s.roomsAvailable,
      rooms_sold: s.roomsSold,
      occupancy: s.occupancyBps,
      room_revenue: s.roomRevenueMinor.toString(),
      adr: s.adrMinor.toString(),
      revpar: s.revparMinor.toString(),
      arrivals: s.arrivals,
      departures: s.departures,
      no_shows: s.noShows,
    };
  });
  if (rows.length === 0) {
    return [rows, null];
  }
  const ratio = (a: bigint, b: number) => (b === 0 ? '0' : divRoundHalfUp(a, BigInt(b)).toString());
  return [rows, {
    rooms_available: sum.available,
    rooms_sold: sum.sold,
    occupancy: sum.available === 0 ? 0 : Math.round((sum.sold * 10000) / sum.available),
    room_revenue: sum.revenue.toString(),
    adr: ratio(sum.revenue, sum.sold),
    revpar: ratio(sum.revenue, sum.available),
    arrivals: sum.arrivals,
    departures: sum.departures,
    no_shows: sum.noShows,
  }];
}

/** The room a reservation holds on `date` (or its last one), as a subquery. */
const roomOn = (date: string | typeof reservation.arrival) => sql<string | null>`(
  select ${room.number} from ${roomAssignment} join ${room} on ${room.id} = ${roomAssignment.roomId}
  where ${roomAssignment.reservationId} = ${reservation.id} and ${roomAssignment.releasedAt} is null
    and ${roomAssignment.startDate} <= ${date}
  order by ${roomAssignment.startDate} desc limit 1)`;

/** Arrivals and departures by date: every booking arriving or leaving in the range, with its outcome. */
async function movements(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const found = await tx
    .select({
      arrival: reservation.arrival,
      departure: reservation.departure,
      confirmation: reservation.confirmationNo,
      guest: sql<string>`${guest.firstName} || ' ' || ${guest.lastName}`,
      roomType: roomType.code,
      room: roomOn(reservation.arrival),
      status: reservation.status,
    })
    .from(reservation)
    .innerJoin(guest, eq(guest.id, reservation.guestId))
    .innerJoin(roomType, eq(roomType.id, reservation.roomTypeId))
    .where(and(
      eq(reservation.orgId, scope.orgId),
      eq(reservation.propertyId, scope.propertyId),
      or(between(reservation.arrival, from, to), between(reservation.departure, from, to)),
    ));
  const rows: ReportRow[] = [];
  for (const r of found) {
    const base = { confirmation: r.confirmation, guest: r.guest, room_type: r.roomType, room: r.room, status: r.status };
    if (r.arrival >= from && r.arrival <= to) {
      rows.push({ date: r.arrival, movement: 'arrival', ...base });
    }
    // A booking that never arrived doesn't leave
    if (r.departure >= from && r.departure <= to && !['cancelled', 'no_show'].includes(r.status)) {
      rows.push({ date: r.departure, movement: 'departure', ...base });
    }
  }
  rows.sort((a, b) => `${a.date}${a.movement}${a.confirmation}`.localeCompare(`${b.date}${b.movement}${b.confirmation}`));
  return [rows, null];
}

/**
 * Who was in house on the night of `date`: checked in (or since out) with the night in their stay. With the
 * account, group or OTA it was booked through, the night's own plan and price, the days to check-out, and what
 * the stay's folios owed at the end of that business date.
 */
async function inHouse(tx: DbExecutor, scope: Scope, date: string): Promise<[ReportRow[], Totals]> {
  const found = await tx
    .select({
      room: roomOn(date),
      guest: sql<string>`${guest.firstName} || ' ' || ${guest.lastName}`,
      // The account it is billed to, else the group it came from, else the OTA
      bookedBy: sql<string | null>`coalesce(${companyAccount.name}, ${groupBlock.name}, ${reservation.channel})`,
      source: reservation.source,
      planCode: ratePlan.code,
      mealPlan: ratePlan.mealPlan,
      rate: sql<string | null>`${reservationNight.amountMinor}::text`,
      arrival: reservation.arrival,
      departure: reservation.departure,
      confirmation: reservation.confirmationNo,
      guests: sql<number>`${reservation.adults} + ${reservation.children}`.mapWith(Number),
      balance: sql<string>`(
        select coalesce(sum(${folioPosting.amountMinor}), 0) from ${folioPosting}
        join ${folio} on ${folio.id} = ${folioPosting.folioId}
        where ${folio.orgId} = ${reservation.orgId} and ${folio.reservationId} = ${reservation.id}
          and ${folioPosting.businessDate} <= ${date})::text`,
    })
    .from(reservation)
    .innerJoin(guest, eq(guest.id, reservation.guestId))
    .leftJoin(reservationNight, and(eq(reservationNight.reservationId, reservation.id), eq(reservationNight.stayDate, date)))
    .leftJoin(ratePlan, eq(ratePlan.id, sql`coalesce(${reservationNight.ratePlanId}, ${reservation.ratePlanId})`))
    .leftJoin(companyAccount, eq(companyAccount.id, reservation.companyAccountId))
    .leftJoin(groupBlock, eq(groupBlock.id, reservation.groupBlockId))
    .where(and(
      eq(reservation.orgId, scope.orgId),
      eq(reservation.propertyId, scope.propertyId),
      inArray(reservation.status, ['checked_in', 'checked_out']),
      lte(reservation.arrival, date),
      gt(reservation.departure, date),
    ));
  const rows = found.map(r => ({
    room: r.room,
    guest: r.guest,
    booked_by: r.bookedBy,
    source: r.source,
    plan: r.planCode ? `${r.planCode} · ${r.mealPlan}` : null,
    rate: r.rate,
    arrival: r.arrival,
    departure: r.departure,
    days_left: daysBetween(date, r.departure),
    balance: r.balance,
    confirmation: r.confirmation,
    guests: r.guests,
  }));
  rows.sort((a, b) => (a.room ?? '').localeCompare(b.room ?? '', undefined, { numeric: true }) || a.confirmation.localeCompare(b.confirmation));
  if (rows.length === 0) {
    return [rows, null];
  }
  const sum = (key: 'rate' | 'balance') => rows.reduce((total, r) => total + big(r[key]), 0n).toString();
  return [rows, { rate: sum('rate'), balance: sum('balance'), guests: rows.reduce((total, r) => total + r.guests, 0) }];
}

/** Payments and refunds by method, by the business date they were taken. */
async function payments(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const rows = await tx
    .select({
      method: payment.method,
      payments: sql<number>`count(*) filter (where ${payment.kind} = 'payment')`.mapWith(Number),
      received: sql<string>`coalesce(sum(${payment.amountMinor}) filter (where ${payment.kind} = 'payment'), 0)::text`,
      refunds: sql<number>`count(*) filter (where ${payment.kind} = 'refund')`.mapWith(Number),
      refunded: sql<string>`coalesce(sum(${payment.amountMinor}) filter (where ${payment.kind} = 'refund'), 0)::text`,
    })
    .from(payment)
    .where(and(eq(payment.orgId, scope.orgId), eq(payment.propertyId, scope.propertyId), between(payment.businessDate, from, to)))
    .groupBy(payment.method)
    .orderBy(asc(payment.method));
  const sum = { payments: 0, received: 0n, refunds: 0, refunded: 0n };
  const out = rows.map((r) => {
    sum.payments += r.payments;
    sum.received += big(r.received);
    sum.refunds += r.refunds;
    sum.refunded += big(r.refunded);
    return { ...r, net: (big(r.received) - big(r.refunded)).toString() };
  });
  return [out, { payments: sum.payments, received: sum.received.toString(), refunds: sum.refunds, refunded: sum.refunded.toString(), net: (sum.received - sum.refunded).toString() }];
}

/**
 * Tax summary by tax code: the tax, and what it was charged on. A compound tax's base includes the taxes
 * before it on the same charge (VAT on room plus service charge, ADR-012).
 */
async function tax(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const parent = alias(folioPosting, 'parent');
  const rows = await tx
    .select({
      code: taxCode.code,
      name: taxCode.name,
      // The charge, plus the taxes on it that come earlier in the compound order
      taxable: sql<string>`coalesce(sum(${parent.amountMinor} + coalesce((
        select sum(sibling.amount_minor) from ${folioPosting} sibling join ${taxCode} sibling_code on sibling_code.id = sibling.tax_code_id
        where sibling.parent_posting_id = ${parent.id} and sibling_code.compound_order < ${taxCode.compoundOrder}), 0)), 0)::text`,
      tax: sql<string>`coalesce(sum(${folioPosting.amountMinor}), 0)::text`,
    })
    .from(folioPosting)
    .innerJoin(taxCode, eq(taxCode.id, folioPosting.taxCodeId))
    .innerJoin(parent, eq(parent.id, folioPosting.parentPostingId))
    .where(and(
      eq(folioPosting.orgId, scope.orgId),
      eq(folioPosting.propertyId, scope.propertyId),
      between(folioPosting.businessDate, from, to),
      eq(folioPosting.kind, 'tax'),
      isNotNull(folioPosting.taxCodeId),
    ))
    .groupBy(taxCode.code, taxCode.name, taxCode.compoundOrder)
    .orderBy(asc(taxCode.compoundOrder), asc(taxCode.code));
  return [rows, { tax: rows.reduce((sum, r) => sum + big(r.tax), 0n).toString() }];
}

/** The trial balance as of `date` (Unit 4.7's, as a report). */
async function trialBalance(tx: DbExecutor, scope: Scope, date: string): Promise<[ReportRow[], Totals]> {
  const { rows, debit, credit } = await trialBalanceRows(tx, scope, date);
  return [
    rows.map(r => ({ code: r.code, account: r.name, type: r.type, debit: r.debitMinor, credit: r.creditMinor })),
    { debit: debit.toString(), credit: credit.toString() },
  ];
}

/** Bookings that never stayed: they sold no room nights. */
const UNSOLD = ['cancelled', 'no_show'] as const;

/** Each OTA booking's latest readable revision: what the OTA says the booking is now. */
async function latestRevisions(tx: DbExecutor, scope: Scope, bookings?: { connectionId: string; bookingId: string }[]) {
  if (bookings && bookings.length === 0) {
    return [];
  }
  return tx
    .selectDistinctOn([channelBooking.connectionId, channelBooking.bookingId], {
      connectionId: channelBooking.connectionId,
      bookingId: channelBooking.bookingId,
      kind: channelBooking.kind,
      otaName: channelBooking.otaName,
      otaCode: channelBooking.otaCode,
      guestName: channelBooking.guestName,
      arrival: channelBooking.arrival,
      amountMinor: channelBooking.amountMinor,
      commissionMinor: channelBooking.commissionMinor,
    })
    .from(channelBooking)
    .where(and(
      eq(channelBooking.orgId, scope.orgId),
      eq(channelBooking.propertyId, scope.propertyId),
      isNotNull(channelBooking.kind),
      bookings && inArray(channelBooking.bookingId, [...new Set(bookings.map(b => b.bookingId))]),
    ))
    .orderBy(channelBooking.connectionId, channelBooking.bookingId, desc(channelBooking.receivedAt));
}

/** What each reservation's nights come to, by reservation ID. */
async function nightTotals(tx: DbExecutor, scope: Scope, reservationIds: string[]) {
  if (reservationIds.length === 0) {
    return new Map<string, bigint>();
  }
  const rows = await tx
    .select({ id: reservationNight.reservationId, total: sql<string>`sum(${reservationNight.amountMinor})::text` })
    .from(reservationNight)
    .where(and(eq(reservationNight.orgId, scope.orgId), inArray(reservationNight.reservationId, [...new Set(reservationIds)])))
    .groupBy(reservationNight.reservationId);
  return new Map(rows.map(row => [row.id, big(row.total)]));
}

const bookingKey = (b: { connectionId: string; bookingId: string }) => `${b.connectionId}|${b.bookingId}`;

/**
 * Production by channel (Unit 9.5): the room nights sold on the stay dates in range, by source and OTA,
 * with their revenue, ADR and the OTA's commission. A booking's commission is spread over its nights in
 * proportion to their price, so a range that cuts a stay gets its share.
 */
async function channelProduction(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const stays = await tx
    .select({
      id: reservation.id,
      source: reservation.source,
      channel: reservation.channel,
      nights: sql<number>`count(*) filter (where ${reservationNight.stayDate} between ${from} and ${to})`.mapWith(Number),
      inRange: sql<string>`coalesce(sum(${reservationNight.amountMinor}) filter (where ${reservationNight.stayDate} between ${from} and ${to}), 0)::text`,
      total: sql<string>`coalesce(sum(${reservationNight.amountMinor}), 0)::text`,
    })
    .from(reservation)
    .innerJoin(reservationNight, eq(reservationNight.reservationId, reservation.id))
    .where(and(
      eq(reservation.orgId, scope.orgId),
      eq(reservation.propertyId, scope.propertyId),
      notInArray(reservation.status, [...UNSOLD]),
      sql`${reservation.stay} && daterange(${from}::date, ${to}::date, '[]')`,
    ))
    .groupBy(reservation.id);
  const sold = stays.filter(s => s.nights > 0);
  // The OTA's commission is per booking: shared by its rooms' reservations by their price
  const ota = sold.filter(s => s.source === 'ota').map(s => s.id);
  const links = ota.length === 0
    ? []
    : await tx
        .select({ reservationId: channelBookingRoom.reservationId, connectionId: channelBookingRoom.connectionId, bookingId: channelBookingRoom.bookingId })
        .from(channelBookingRoom)
        .where(and(eq(channelBookingRoom.orgId, scope.orgId), inArray(channelBookingRoom.reservationId, ota)));
  const allLinks = links.length === 0
    ? []
    : await tx
        .select({ reservationId: channelBookingRoom.reservationId, connectionId: channelBookingRoom.connectionId, bookingId: channelBookingRoom.bookingId })
        .from(channelBookingRoom)
        .where(and(eq(channelBookingRoom.orgId, scope.orgId), inArray(channelBookingRoom.bookingId, [...new Set(links.map(l => l.bookingId))])));
  const bookingTotals = new Map<string, bigint>();
  const linkedTotals = await nightTotals(tx, scope, allLinks.map(link => link.reservationId));
  for (const link of allLinks) {
    bookingTotals.set(bookingKey(link), (bookingTotals.get(bookingKey(link)) ?? 0n) + (linkedTotals.get(link.reservationId) ?? 0n));
  }
  const commissions = new Map((await latestRevisions(tx, scope, links)).map(r => [bookingKey(r), r.commissionMinor ?? 0n]));
  const linkOf = new Map(links.map(l => [l.reservationId, l]));

  const groups = new Map<string, { source: string; channel: string | null; nights: number; revenue: bigint; commission: bigint }>();
  for (const s of sold) {
    const key = `${s.source}|${s.channel ?? ''}`;
    const group = groups.get(key) ?? { source: s.source, channel: s.channel, nights: 0, revenue: 0n, commission: 0n };
    group.nights += s.nights;
    group.revenue += big(s.inRange);
    const link = linkOf.get(s.id);
    const bookingTotal = link ? bookingTotals.get(bookingKey(link)) ?? 0n : 0n;
    if (link && bookingTotal > 0n) {
      group.commission += divRoundHalfUp((commissions.get(bookingKey(link)) ?? 0n) * big(s.inRange), bookingTotal);
    }
    groups.set(key, group);
  }
  const adr = (revenue: bigint, nights: number) => (nights === 0 ? '0' : divRoundHalfUp(revenue, BigInt(nights)).toString());
  const rows = [...groups.values()]
    .sort((a, b) => (b.revenue > a.revenue ? 1 : b.revenue < a.revenue ? -1 : `${a.source}${a.channel}`.localeCompare(`${b.source}${b.channel}`)))
    .map(g => ({ source: g.source, channel: g.channel, room_nights: g.nights, revenue: g.revenue.toString(), adr: adr(g.revenue, g.nights), commission: g.commission.toString(), net: (g.revenue - g.commission).toString() }));
  if (rows.length === 0) {
    return [rows, null];
  }
  const sum = [...groups.values()].reduce((t, g) => ({ nights: t.nights + g.nights, revenue: t.revenue + g.revenue, commission: t.commission + g.commission }), { nights: 0, revenue: 0n, commission: 0n });
  return [rows, { room_nights: sum.nights, revenue: sum.revenue.toString(), adr: adr(sum.revenue, sum.nights), commission: sum.commission.toString(), net: (sum.revenue - sum.commission).toString() }];
}

/** What a reconciliation row says about an OTA booking and StayFlo's side of it. */
type Flag = 'ok' | 'missing' | 'cancelled_in_stayflo' | 'cancelled_on_ota' | 'price_difference' | 'not_from_channel';

/**
 * Channel reconciliation (Unit 9.5): every OTA booking arriving in the range, as the OTA last stated it,
 * against the reservations it became. Flags a booking StayFlo doesn't hold, one cancelled on one side
 * only, a price that differs, and OTA-sourced reservations no channel sent (typed in by hand). Mismatches
 * come first.
 */
async function channelReconciliation(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const revisions = (await latestRevisions(tx, scope)).filter(r => r.arrival !== null && r.arrival >= from && r.arrival <= to);
  const links = revisions.length === 0
    ? []
    : await tx
        .select({
          connectionId: channelBookingRoom.connectionId,
          bookingId: channelBookingRoom.bookingId,
          reservationId: reservation.id,
          confirmationNo: reservation.confirmationNo,
          status: reservation.status,
        })
        .from(channelBookingRoom)
        .innerJoin(reservation, eq(reservation.id, channelBookingRoom.reservationId))
        .where(and(eq(channelBookingRoom.orgId, scope.orgId), eq(channelBookingRoom.propertyId, scope.propertyId), inArray(channelBookingRoom.bookingId, [...new Set(revisions.map(r => r.bookingId))])))
        .orderBy(reservation.confirmationNo);
  const totals = await nightTotals(tx, scope, links.map(l => l.reservationId));
  const rows: (ReportRow & { flag: Flag })[] = revisions.map((r) => {
    const held = links.filter(l => bookingKey(l) === bookingKey(r));
    const live = held.filter(l => l.status !== 'cancelled');
    const otaCancelled = r.kind === 'cancel';
    const stayflo = live.reduce((sum, l) => sum + (totals.get(l.reservationId) ?? 0n), 0n);
    const ota = otaCancelled ? 0n : (r.amountMinor ?? stayflo);
    const flag: Flag = otaCancelled
      ? (live.length > 0 ? 'cancelled_on_ota' : 'ok')
      : held.length === 0 ? 'missing' : live.length === 0 ? 'cancelled_in_stayflo' : ota !== stayflo ? 'price_difference' : 'ok';
    return {
      arrival: r.arrival,
      channel: r.otaName,
      ota_code: r.otaCode ?? r.bookingId,
      guest: r.guestName,
      ota_status: otaCancelled ? 'cancelled' : 'booked',
      confirmation: held.map(l => l.confirmationNo).join(', ') || null,
      stayflo_status: live[0]?.status ?? (held.length > 0 ? 'cancelled' : 'none'),
      ota_amount: ota.toString(),
      stayflo_amount: stayflo.toString(),
      difference: (stayflo - ota).toString(),
      commission: otaCancelled ? '0' : (r.commissionMinor ?? 0n).toString(),
      flag,
    };
  });
  // Reservations marked OTA that no channel booking holds: typed in by hand, so the OTA may not know them
  const typed = await tx
    .select({
      arrival: reservation.arrival,
      channelRef: reservation.channelRef,
      confirmationNo: reservation.confirmationNo,
      status: reservation.status,
      id: reservation.id,
      guest: sql<string>`btrim(${guest.firstName} || ' ' || ${guest.lastName})`,
    })
    .from(reservation)
    .innerJoin(guest, eq(guest.id, reservation.guestId))
    .where(and(
      eq(reservation.orgId, scope.orgId),
      eq(reservation.propertyId, scope.propertyId),
      eq(reservation.source, 'ota'),
      between(reservation.arrival, from, to),
      sql`not exists (select 1 from ${channelBookingRoom} where ${channelBookingRoom.reservationId} = ${reservation.id})`,
    ));
  const typedTotals = await nightTotals(tx, scope, typed.map(r => r.id));
  for (const r of typed) {
    const stayflo = r.status === 'cancelled' ? 0n : (typedTotals.get(r.id) ?? 0n);
    rows.push({ arrival: r.arrival, channel: null, ota_code: r.channelRef, guest: r.guest, ota_status: null, confirmation: r.confirmationNo, stayflo_status: r.status, ota_amount: null, stayflo_amount: stayflo.toString(), difference: null, commission: null, flag: 'not_from_channel' });
  }
  rows.sort((a, b) => Number(a.flag === 'ok') - Number(b.flag === 'ok') || `${a.arrival}${a.ota_code}`.localeCompare(`${b.arrival}${b.ota_code}`));
  const total = (key: string) => rows.reduce((sum, r) => sum + big(r[key] as string | null), 0n).toString();
  return [rows, rows.length === 0 ? null : { ota_amount: total('ota_amount'), stayflo_amount: total('stayflo_amount'), difference: total('difference'), commission: total('commission') }];
}

// Nepal (Unit 11.1): IRD's certification pack and the documents not yet in CBMS.

/** An instant as the property's wall clock: `2026-12-28 14:05:09`. */
const localTime = (at: Date | null, timeZone: string) => at
  ? new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(at)
  : null;

async function timeZoneOf(tx: DbExecutor, scope: Scope) {
  const [row] = await tx.select({ timezone: property.timezone }).from(property).where(eq(property.id, scope.propertyId));
  return row?.timezone ?? 'Asia/Kathmandu';
}

const issuedIn = (scope: Scope, from: string, to: string) =>
  and(eq(invoice.orgId, scope.orgId), eq(invoice.propertyId, scope.propertyId), between(invoice.issuedBusinessDate, from, to));

/** The sales book: every invoice and credit note issued in the range, with its VAT split. */
async function salesRegister(tx: DbExecutor, scope: Scope, from: string, to: string, limit: number | null): Promise<[ReportRow[], Totals]> {
  const docs = await tx
    .select()
    .from(invoice)
    .where(issuedIn(scope, from, to))
    .orderBy(asc(invoice.issuedBusinessDate), asc(invoice.issuedAt), asc(invoice.series), asc(invoice.number))
    .limit(limit ?? Number.MAX_SAFE_INTEGER);
  const sums = { total_sales: 0n, exempt_sales: 0n, taxable: 0n, vat: 0n };
  const rows = docs.map((doc) => {
    const split = salesSplit(doc.totals);
    sums.total_sales += split.total;
    sums.exempt_sales += split.exempt;
    sums.taxable += split.taxable;
    sums.vat += split.vat;
    return {
      date: doc.issuedBusinessDate,
      date_bs: cbmsDate(doc.issuedBusinessDate),
      number: invoiceNumber(doc),
      document: doc.series,
      buyer: doc.buyerName,
      buyer_pan: doc.buyerPan,
      total_sales: split.total.toString(),
      exempt_sales: split.exempt.toString(),
      export_sales: '0',
      taxable: split.taxable.toString(),
      vat: split.vat.toString(),
    };
  });
  return [rows, rows.length === 0 ? null : { ...Object.fromEntries(Object.entries(sums).map(([key, value]) => [key, value.toString()])), export_sales: '0' }];
}

/**
 * IRD's materialized view of the bills: each document with whether it reached CBMS, was printed and is
 * still active (an invoice with a credit note isn't), who issued and who last printed it. StayFlo has no
 * discounts on invoices, and doesn't record a payment method, VAT refund or transaction ID per bill.
 */
async function materializedView(tx: DbExecutor, scope: Scope, from: string, to: string, limit: number | null): Promise<[ReportRow[], Totals]> {
  const timeZone = await timeZoneOf(tx, scope);
  const credited = alias(invoice, 'credited');
  const printedBy = sql<string | null>`(
    select coalesce(m.display_name, a.actor_user_id) from ${auditLog} a
    left join ${orgMember} m on m.org_id = a.org_id and m.user_id = a.actor_user_id
    where a.org_id = ${invoice.orgId} and a.entity_type = 'invoice' and a.entity_id = ${invoice.id}::text and a.action in ('invoice.print', 'invoice.download')
    order by a.at desc limit 1)`;
  const docs = await tx
    .select({ doc: invoice, sync: { status: cbmsSync.status, realtime: cbmsSync.realtime }, creditNote: credited.id, enteredBy: orgMember.displayName, printedBy })
    .from(invoice)
    .leftJoin(cbmsSync, eq(cbmsSync.invoiceId, invoice.id))
    .leftJoin(credited, eq(credited.refInvoiceId, invoice.id))
    .leftJoin(orgMember, and(eq(orgMember.orgId, invoice.orgId), eq(orgMember.userId, invoice.issuedBy)))
    .where(issuedIn(scope, from, to))
    .orderBy(asc(invoice.issuedBusinessDate), asc(invoice.issuedAt), asc(invoice.series), asc(invoice.number))
    .limit(limit ?? Number.MAX_SAFE_INTEGER);
  const yes = (value: boolean) => (value ? 'yes' : 'no');
  const rows = docs.map(({ doc, sync, creditNote, enteredBy, printedBy: printer }) => {
    const split = salesSplit(doc.totals);
    return {
      fiscal_year: doc.fiscalYear,
      bill_no: invoiceNumber(doc),
      customer_name: doc.buyerName,
      customer_pan: doc.buyerPan,
      bill_date: cbmsDate(doc.issuedBusinessDate),
      amount: (split.taxable + split.exempt).toString(),
      discount: '0',
      taxable_amount: split.taxable.toString(),
      tax_amount: split.vat.toString(),
      total_amount: split.total.toString(),
      sync_with_ird: yes(sync?.status === 'synced'),
      is_bill_printed: yes(doc.printCount > 0),
      is_bill_active: yes(creditNote === null),
      printed_time: localTime(doc.lastPrintedAt, timeZone),
      entered_by: enteredBy ?? doc.issuedBy,
      printed_by: printer,
      is_realtime: yes(sync?.status === 'synced' && sync.realtime),
      payment_method: null,
      vat_refund_amount: null,
      transaction_id: null,
    };
  });
  const total = (key: 'amount' | 'taxable_amount' | 'tax_amount' | 'total_amount') => rows.reduce((sum, r) => sum + big(r[key]), 0n).toString();
  return [rows, rows.length === 0 ? null : { amount: total('amount'), discount: '0', taxable_amount: total('taxable_amount'), tax_amount: total('tax_amount'), total_amount: total('total_amount') }];
}

/** The audit trail of the property over the range's days (property time): who did what, without the data. */
async function auditTrail(tx: DbExecutor, scope: Scope, from: string, to: string, limit: number | null): Promise<[ReportRow[], Totals]> {
  const timeZone = await timeZoneOf(tx, scope);
  const day = sql`(${auditLog.at} at time zone ${timeZone})::date`;
  const rows = await tx
    .select({ at: auditLog.at, actor: auditLog.actorType, userId: auditLog.actorUserId, name: orgMember.displayName, action: auditLog.action, entity: auditLog.entityType, entityId: auditLog.entityId, outcome: auditLog.outcome })
    .from(auditLog)
    .leftJoin(orgMember, and(eq(orgMember.orgId, auditLog.orgId), eq(orgMember.userId, auditLog.actorUserId)))
    .where(and(eq(auditLog.orgId, scope.orgId), eq(auditLog.propertyId, scope.propertyId), sql`${day} between ${from}::date and ${to}::date`))
    .orderBy(asc(auditLog.at), asc(auditLog.id))
    .limit(limit ?? Number.MAX_SAFE_INTEGER);
  return [rows.map(r => ({
    time: localTime(r.at, timeZone),
    user: r.name ?? r.userId,
    actor: r.actor,
    action: r.action,
    entity: r.entity,
    entity_id: r.entityId,
    outcome: r.outcome,
  })), null];
}

/** Documents issued in the range that aren't in CBMS yet, and why. */
async function cbmsUnsynced(tx: DbExecutor, scope: Scope, from: string, to: string, limit: number | null): Promise<[ReportRow[], Totals]> {
  const timeZone = await timeZoneOf(tx, scope);
  const docs = await tx
    .select({ doc: invoice, sync: cbmsSync })
    .from(cbmsSync)
    .innerJoin(invoice, eq(invoice.id, cbmsSync.invoiceId))
    .where(and(issuedIn(scope, from, to), sql`${cbmsSync.status} <> 'synced'`))
    .orderBy(asc(invoice.issuedBusinessDate), asc(invoice.issuedAt), asc(invoice.series), asc(invoice.number))
    .limit(limit ?? Number.MAX_SAFE_INTEGER);
  return [docs.map(({ doc, sync }) => ({
    date: doc.issuedBusinessDate,
    number: invoiceNumber(doc),
    buyer: doc.buyerName,
    total: doc.totals.totalMinor,
    status: sync.status,
    reason: sync.reason ?? 'queued',
    attempts: sync.attempts,
    last_code: sync.lastCode,
    last_attempt: localTime(sync.lastAttemptAt, timeZone),
  })), null];
}

/** What each company account owed on the date, by age (Unit 11.3); the credit limit isn't summed. */
async function arAging(tx: DbExecutor, scope: Scope, asOf: string): Promise<[ReportRow[], Totals]> {
  const accounts = await agingByAccount(tx, scope, asOf);
  const sum = (key: 'days_0_30' | 'days_31_60' | 'days_61_90' | 'days_90_plus' | 'total') => accounts.reduce((total, a) => total + a.aging[key], 0n).toString();
  return [
    accounts.map(a => ({
      account: a.name,
      kind: a.kind,
      days_0_30: a.aging.days_0_30.toString(),
      days_31_60: a.aging.days_31_60.toString(),
      days_61_90: a.aging.days_61_90.toString(),
      days_90_plus: a.aging.days_90_plus.toString(),
      total: a.aging.total.toString(),
      credit_limit: a.creditLimitMinor?.toString() ?? null,
    })),
    accounts.length === 0 ? null : { days_0_30: sum('days_0_30'), days_31_60: sum('days_31_60'), days_61_90: sum('days_61_90'), days_90_plus: sum('days_90_plus'), total: sum('total') },
  ];
}

/** What the hotel owed each vendor on the date, by the age of its open bills (Unit 15.1, FR-28.1). */
async function apAging(tx: DbExecutor, scope: Scope, asOf: string): Promise<[ReportRow[], Totals]> {
  const vendors = await agingByVendor(tx, scope, asOf);
  const sum = (pick: (v: (typeof vendors)[number]) => bigint) => vendors.reduce((total, v) => total + pick(v), 0n).toString();
  return [
    vendors.map(v => ({
      vendor: v.name,
      tax_id: v.taxId,
      days_0_30: v.aging.days_0_30.toString(),
      days_31_60: v.aging.days_31_60.toString(),
      days_61_90: v.aging.days_61_90.toString(),
      days_90_plus: v.aging.days_90_plus.toString(),
      total: v.aging.total.toString(),
      overdue: v.overdueMinor.toString(),
    })),
    vendors.length === 0
      ? null
      : { days_0_30: sum(v => v.aging.days_0_30), days_31_60: sum(v => v.aging.days_31_60), days_61_90: sum(v => v.aging.days_61_90), days_90_plus: sum(v => v.aging.days_90_plus), total: sum(v => v.aging.total), overdue: sum(v => v.overdueMinor) },
  ];
}

/** Purchases by vendor and account over the range, less credit notes (Unit 15.1, FR-28.1). */
async function purchases(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const rows = await purchasesBetween(tx, scope, from, to);
  const net = rows.reduce((sum, r) => sum + r.netMinor, 0n);
  const vat = rows.reduce((sum, r) => sum + r.vatMinor, 0n);
  return [
    rows.map(r => ({ vendor: r.vendor, code: r.code, account: r.account, bills: r.bills, net: r.netMinor.toString(), vat: r.vatMinor.toString(), total: (r.netMinor + r.vatMinor).toString() })),
    rows.length === 0 ? null : { bills: rows.reduce((sum, r) => sum + r.bills, 0), net: net.toString(), vat: vat.toString(), total: (net + vat).toString() },
  ];
}

/** Quick expenses by category over the range, on the day each was journaled, less reversals (Unit 15.2, FR-28.2). */
async function expenses(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const rows = await expensesBetween(tx, scope, from, to);
  const net = rows.reduce((sum, r) => sum + r.netMinor, 0n);
  const vat = rows.reduce((sum, r) => sum + r.vatMinor, 0n);
  return [
    rows.map(r => ({ category: r.category, code: r.code, expenses: r.expenses, net: r.netMinor.toString(), vat: r.vatMinor.toString(), total: (r.netMinor + r.vatMinor).toString() })),
    rows.length === 0 ? null : { expenses: rows.reduce((sum, r) => sum + r.expenses, 0), net: net.toString(), vat: vat.toString(), total: (net + vat).toString() },
  ];
}

/** Stock on hand at the end of a date (Unit 15.4), with each line's average cost of one unit. */
async function stockOnHandRows(tx: DbExecutor, scope: Scope, asOf: string): Promise<[ReportRow[], Totals]> {
  const rows = await stockOnHand(tx, scope, asOf);
  const value = rows.reduce((sum, r) => sum + r.valueMinor, 0n);
  return [
    rows.map(r => ({ store: r.store, item: r.item, unit: r.unit, quantity: r.quantity, average_cost: divRoundHalfUp(r.valueMinor * 1000n, r.quantityMilli).toString(), value: r.value })),
    rows.length === 0 ? null : { value: value.toString() },
  ];
}

/** Every stock movement in the range (Unit 15.4); a long list, cut when paged. */
async function stockMovementRows(tx: DbExecutor, scope: Scope, from: string, to: string, limit: number | null): Promise<[ReportRow[], Totals]> {
  const rows = await stockMovementsBetween(tx, scope, from, to, limit);
  return [rows.map(r => ({ date: r.date, store: r.store, item: r.item, movement: r.kind, department: r.department, quantity: r.quantity, unit: r.unit, value: r.value, reason: r.reason })), null];
}

/** Stock issued in the range by department and item (Unit 15.4). */
async function consumptionRows(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const rows = await consumptionBetween(tx, scope, from, to);
  const value = rows.reduce((sum, r) => sum + r.valueMinor, 0n);
  return [
    rows.map(r => ({ department: r.department, item: r.item, quantity: r.quantity, unit: r.unit, value: r.value })),
    rows.length === 0 ? null : { value: value.toString() },
  ];
}

/** The kitchen's expected use against what it was issued, per item (Unit 15.5, FR-28.5). */
async function foodCostRows(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const rows = await foodCostBetween(tx, scope, from, to);
  const sum = (pick: (r: (typeof rows)[number]) => bigint) => rows.reduce((total, r) => total + pick(r), 0n).toString();
  return [
    rows.map(r => ({
      item: r.item,
      unit: r.unit,
      // Quantity columns carry thousandths, like the other stock reports
      expected: r.expectedMilli.toString(),
      expected_value: r.expectedMinor.toString(),
      issued: r.issuedMilli.toString(),
      issued_value: r.issuedMinor.toString(),
      difference: r.differenceMilli.toString(),
      difference_value: r.differenceMinor.toString(),
    })),
    rows.length === 0 ? null : { expected_value: sum(r => r.expectedMinor), issued_value: sum(r => r.issuedMinor), difference_value: sum(r => r.differenceMinor) },
  ];
}

/** Runs one report. An as-of report (in-house, trial balance) uses `to` and reports it as both ends. */
/**
 * Events by type and status (Unit 14.4, FR-27.4) whose first day is in the range: how many, their days, the
 * guaranteed people and the people billed (each day at the higher of guaranteed and actual), and revenue:
 * the charges before tax on their accounts from closing or a cancellation fee, less any reversals of them;
 * and (Unit 15.6) their costs before VAT and the margin: revenue less costs.
 */
async function events(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const perEvent = tx
    .select({
      id: event.id,
      type: event.type,
      status: event.status,
      folioId: event.folioId,
      first: sql<string>`min(${eventDay.date})`.as('first'),
      days: sql<number>`count(*)::int`.as('days'),
      guaranteed: sql<number>`sum(${eventDay.guaranteed})::int`.as('guaranteed'),
      headcount: sql<number>`sum(greatest(${eventDay.guaranteed}, coalesce(${eventDay.actual}, ${eventDay.guaranteed})))::int`.as('headcount'),
    })
    .from(event)
    .innerJoin(eventDay, and(eq(eventDay.orgId, event.orgId), eq(eventDay.eventId, event.id)))
    .where(and(eq(event.orgId, scope.orgId), eq(event.propertyId, scope.propertyId)))
    .groupBy(event.id)
    .as('per_event');
  // Raw SQL with its own aliases: the posting and the one it reverses
  const revenue = sql<string>`coalesce((
    select sum(p.amount_minor) from folio_posting p
    left join folio_posting o on o.id = p.reverses_posting_id
    where p.folio_id = ${perEvent.folioId} and p.kind = 'charge' and (p.source = 'event' or o.source = 'event')
  ), 0)`;
  // Unit 15.6: costs recorded for the event before VAT (expenses journaled and not undone, lines of bills not cancelled)
  const costs = sql<string>`(coalesce((
    select sum(e.total_minor - e.vat_minor) from expense e left join expense_reversal r on r.expense_id = e.id
    where e.event_id = ${perEvent.id} and e.journal_entry_id is not null and r.expense_id is null
  ), 0) + coalesce((
    select sum(l.amount_minor) from purchase_bill_line l left join bill_cancellation c on c.bill_id = l.bill_id
    where l.event_id = ${perEvent.id} and c.bill_id is null
  ), 0))`;
  const rows = await tx
    .select({
      type: perEvent.type,
      status: perEvent.status,
      events: sql<number>`count(*)::int`.mapWith(Number),
      event_days: sql<number>`sum(${perEvent.days})::int`.mapWith(Number),
      guaranteed: sql<number>`sum(${perEvent.guaranteed})::int`.mapWith(Number),
      headcount: sql<number>`sum(${perEvent.headcount})::int`.mapWith(Number),
      revenue: sql<string>`sum(${revenue})::text`,
      costs: sql<string>`sum(${costs})::text`,
      margin: sql<string>`sum(${revenue} - ${costs})::text`,
    })
    .from(perEvent)
    .where(between(perEvent.first, from, to))
    .groupBy(perEvent.type, perEvent.status)
    .orderBy(asc(perEvent.type), asc(perEvent.status));
  const sum = { events: 0, event_days: 0, guaranteed: 0, headcount: 0, revenue: 0n, costs: 0n, margin: 0n };
  for (const r of rows) {
    sum.events += r.events;
    sum.event_days += r.event_days;
    sum.guaranteed += r.guaranteed;
    sum.headcount += r.headcount;
    sum.revenue += big(r.revenue);
    sum.costs += big(r.costs);
    sum.margin += big(r.margin);
  }
  return [rows, { ...sum, revenue: sum.revenue.toString(), costs: sum.costs.toString(), margin: sum.margin.toString() }];
}

export async function runReport(tx: DbExecutor, scope: Scope, query: ReportQueryData, options: { page?: boolean } = {}): Promise<ReportTable> {
  const { report, to } = query;
  const from = REPORT_SPEC[report].asOf ? to : query.from;
  // The long lists ask for one row more than the page shows, to know there are more
  const limit = options.page ? PAGE_ROWS + 1 : null;
  const [rows, totals] = await {
    occupancy: () => occupancy(tx, scope, from, to),
    movements: () => movements(tx, scope, from, to),
    in_house: () => inHouse(tx, scope, to),
    payments: () => payments(tx, scope, from, to),
    tax: () => tax(tx, scope, from, to),
    trial_balance: () => trialBalance(tx, scope, to),
    channel_production: () => channelProduction(tx, scope, from, to),
    channel_reconciliation: () => channelReconciliation(tx, scope, from, to),
    sales_register: () => salesRegister(tx, scope, from, to, limit),
    materialized_view: () => materializedView(tx, scope, from, to, limit),
    audit_trail: () => auditTrail(tx, scope, from, to, limit),
    cbms_unsynced: () => cbmsUnsynced(tx, scope, from, to, limit),
    ar_aging: () => arAging(tx, scope, to),
    ap_aging: () => apAging(tx, scope, to),
    purchases: () => purchases(tx, scope, from, to),
    expenses: () => expenses(tx, scope, from, to),
    events: () => events(tx, scope, from, to),
    stock_on_hand: () => stockOnHandRows(tx, scope, to),
    stock_movements: () => stockMovementRows(tx, scope, from, to, limit),
    consumption: () => consumptionRows(tx, scope, from, to),
    food_cost: () => foodCostRows(tx, scope, from, to),
  }[report]();
  const truncated = options.page === true && rows.length > PAGE_ROWS;
  // A cut list's totals would add up only what is shown, so they go with the cut
  return { report, from, to, columns: REPORT_SPEC[report].columns, rows: truncated ? rows.slice(0, PAGE_ROWS) : rows, totals: truncated ? null : totals, truncated };
}

/** The closed day's statistics (night audit step 4), or null for a day the audit hasn't closed. */
type DayStatistics = { roomsAvailable: number; roomsSold: number; occupancyBps: number; adrMinor: string; revparMinor: string; roomRevenueMinor: string; arrivals: number; departures: number; noShows: number };

/**
 * Everything night audit's workbook shows for a closed business date: the day's statistics, the guests in
 * house with their rates and balances, revenue by charge code, and the payments and taxes of the day.
 */
export async function nightAuditData(tx: DbExecutor, scope: Scope, date: string) {
  const [stat] = await tx.select().from(dailyStat).where(and(eq(dailyStat.orgId, scope.orgId), eq(dailyStat.propertyId, scope.propertyId), eq(dailyStat.businessDate, date)));
  const day = { from: date, to: date };
  const [byCode, byCodeTotals] = await revenueByCode(tx, scope, date);
  return {
    statistics: stat
      ? {
        roomsAvailable: stat.roomsAvailable,
        roomsSold: stat.roomsSold,
        occupancyBps: stat.occupancyBps,
        adrMinor: stat.adrMinor.toString(),
        revparMinor: stat.revparMinor.toString(),
        roomRevenueMinor: stat.roomRevenueMinor.toString(),
        arrivals: stat.arrivals,
        departures: stat.departures,
        noShows: stat.noShows,
      } satisfies DayStatistics
      : null,
    inHouse: await runReport(tx, scope, { report: 'in_house', ...day }),
    revenue: { columns: REVENUE_BY_CODE, rows: byCode, totals: byCodeTotals },
    payments: await runReport(tx, scope, { report: 'payments', ...day }),
    tax: await runReport(tx, scope, { report: 'tax', ...day }),
    moneyOut: await moneyOutData(tx, scope, date, BigInt(byCodeTotals?.net ?? '0')),
  };
}

/**
 * The night audit report's money out (Unit 15.3, FR-28.3): expenses by category, vendor payments by method,
 * the day's cash count, and an estimated profit: revenue before tax less the day's expenses and bills before
 * VAT. An estimate, because bills are counted on the day they are recorded, not the day they are used.
 */
async function moneyOutData(tx: DbExecutor, scope: Scope, date: string, revenueNetMinor: bigint) {
  const out = await moneyOutOn(tx, scope, date);
  const count = await cashCountOn(tx, scope, date);
  let paid = 0n;
  let withheld = 0n;
  let payments = 0;
  const rows = out.vendorPayments.map((p) => {
    paid += p.amountMinor;
    withheld += p.tdsMinor;
    payments += p.payments;
    return { method: p.method, payments: p.payments, amount: p.amountMinor.toString(), tds: p.tdsMinor.toString(), paid_out: (p.amountMinor - p.tdsMinor).toString() };
  });
  return {
    expenses: await runReport(tx, scope, { report: 'expenses', from: date, to: date }),
    vendorPayments: {
      columns: VENDOR_PAYMENTS_BY_METHOD,
      rows,
      totals: rows.length === 0 ? null : { payments, amount: paid.toString(), tds: withheld.toString(), paid_out: (paid - withheld).toString() },
    },
    cash: count
      ? {
          opening: count.previousCountId === null,
          openingMinor: count.openingMinor.toString(),
          inMinor: count.cashInMinor.toString(),
          outMinor: count.cashOutMinor.toString(),
          bankedMinor: count.bankedMinor.toString(),
          expectedMinor: count.expectedMinor.toString(),
          countedMinor: count.countedMinor.toString(),
          differenceMinor: count.differenceMinor.toString(),
          reason: count.reason,
        }
      : null,
    expensesMinor: out.expensesMinor.toString(),
    billsMinor: out.billsMinor.toString(),
    vendorPaidMinor: paid.toString(),
    revenueNetMinor: revenueNetMinor.toString(),
    expensesNetMinor: out.expensesNetMinor.toString(),
    billsNetMinor: out.billsNetMinor.toString(),
    profitMinor: (revenueNetMinor - out.expensesNetMinor - out.billsNetMinor).toString(),
    food: await foodCostOn(tx, scope, date),
  };
}

/**
 * The day's food cost (Unit 15.5, FR-28.5): stock issued to the kitchen at cost, against food and drink
 * revenue before tax (charges under `fnb` codes), and the share it is. What the kitchen used may have been
 * issued on another day, so a single day's share swings; the food cost report over a period is steadier.
 */
async function foodCostOn(tx: DbExecutor, scope: Scope, date: string) {
  const issuedMinor = await kitchenIssuedOn(tx, scope, date);
  const [row] = await tx
    .select({ net: sql<string>`coalesce(sum(${folioPosting.amountMinor}), 0)::text` })
    .from(folioPosting)
    .innerJoin(chargeCode, eq(chargeCode.id, folioPosting.chargeCodeId))
    .where(and(
      eq(folioPosting.orgId, scope.orgId),
      eq(folioPosting.propertyId, scope.propertyId),
      eq(folioPosting.businessDate, date),
      eq(folioPosting.kind, 'charge'),
      eq(chargeCode.category, 'fnb'),
    ));
  const revenueMinor = big(row?.net ?? '0');
  return {
    issuedMinor: issuedMinor.toString(),
    revenueMinor: revenueMinor.toString(),
    bps: revenueMinor > 0n ? Number(divRoundHalfUp(issuedMinor * 10000n, revenueMinor)) : null,
  };
}

/** What the night audit page shows of a closed day beside its report (Unit 15.3): money in, money out, profit, cash. */
export type DayMoney = {
  paymentsNetMinor: string;
  expensesMinor: string;
  vendorPaidMinor: string;
  billsMinor: string;
  profitMinor: string;
  /** The count's difference; null when the drawer wasn't counted, or for the opening count. */
  cashDifferenceMinor: string | null;
  cashCounted: boolean;
};

export async function dayMoney(tx: DbExecutor, scope: Scope, date: string): Promise<DayMoney> {
  const [, revenue] = await revenueByCode(tx, scope, date);
  const payments = await runReport(tx, scope, { report: 'payments', from: date, to: date });
  const out = await moneyOutData(tx, scope, date, BigInt(revenue?.net ?? '0'));
  return {
    paymentsNetMinor: String(payments.totals?.net ?? '0'),
    expensesMinor: out.expensesMinor,
    vendorPaidMinor: out.vendorPaidMinor,
    billsMinor: out.billsMinor,
    profitMinor: out.profitMinor,
    cashDifferenceMinor: out.cash && !out.cash.opening ? out.cash.differenceMinor : null,
    cashCounted: out.cash !== null,
  };
}
