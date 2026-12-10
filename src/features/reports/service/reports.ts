import type { ReportQueryData, ReportRow, ReportTable } from '../model';
import type { DbExecutor } from '@/server/db';
import { and, asc, between, eq, gt, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { trialBalanceRows } from '@/features/accounting';
import { chargeCode, dailyStat, folioPosting, guest, payment, reservation, room, roomAssignment, roomType, taxCode } from '@/models/Schema';
import { divRoundHalfUp } from '@/utils/money';
import { REPORT_SPEC } from '../model';
import 'server-only';

// The reports (FR-14.5, FR-12.3, Unit 4.11). Each returns rows keyed by its REPORT_SPEC columns, over the
// business dates `from`–`to` inclusive (or as of `to`). Reads only; the page and the export job share them.

type Scope = { orgId: string; propertyId: string };
type Totals = ReportRow | null;

const big = (value: string | null | undefined) => BigInt(value ?? '0');

/** Daily revenue by charge code: net charges, their taxes and the total, reversals included. */
async function revenue(tx: DbExecutor, scope: Scope, from: string, to: string): Promise<[ReportRow[], Totals]> {
  const rows = await tx
    .select({
      date: folioPosting.businessDate,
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
      between(folioPosting.businessDate, from, to),
      inArray(folioPosting.kind, ['charge', 'tax']),
    ))
    .groupBy(folioPosting.businessDate, chargeCode.code, chargeCode.name)
    .orderBy(asc(folioPosting.businessDate), asc(chargeCode.code));
  let net = 0n;
  let tax = 0n;
  const out = rows.map((row) => {
    net += big(row.net);
    tax += big(row.tax);
    return { ...row, total: (big(row.net) + big(row.tax)).toString() };
  });
  return [out, { net: net.toString(), tax: tax.toString(), total: (net + tax).toString() }];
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

/** Who was in house on the night of `date`: checked in (or since out) with the night in their stay. */
async function inHouse(tx: DbExecutor, scope: Scope, date: string): Promise<[ReportRow[], Totals]> {
  const rows = await tx
    .select({
      room: roomOn(date),
      confirmation: reservation.confirmationNo,
      guest: sql<string>`${guest.firstName} || ' ' || ${guest.lastName}`,
      arrival: reservation.arrival,
      departure: reservation.departure,
      guests: sql<number>`${reservation.adults} + ${reservation.children}`.mapWith(Number),
    })
    .from(reservation)
    .innerJoin(guest, eq(guest.id, reservation.guestId))
    .where(and(
      eq(reservation.orgId, scope.orgId),
      eq(reservation.propertyId, scope.propertyId),
      inArray(reservation.status, ['checked_in', 'checked_out']),
      lte(reservation.arrival, date),
      gt(reservation.departure, date),
    ));
  rows.sort((a, b) => (a.room ?? '').localeCompare(b.room ?? '', undefined, { numeric: true }) || a.confirmation.localeCompare(b.confirmation));
  return [rows, { guests: rows.reduce((sum, r) => sum + r.guests, 0) }];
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

/** Runs one report. An as-of report (in-house, trial balance) uses `to` and reports it as both ends. */
export async function runReport(tx: DbExecutor, scope: Scope, query: ReportQueryData): Promise<ReportTable> {
  const { report, to } = query;
  const from = REPORT_SPEC[report].asOf ? to : query.from;
  const [rows, totals] = await {
    revenue: () => revenue(tx, scope, from, to),
    occupancy: () => occupancy(tx, scope, from, to),
    movements: () => movements(tx, scope, from, to),
    in_house: () => inHouse(tx, scope, to),
    payments: () => payments(tx, scope, from, to),
    tax: () => tax(tx, scope, from, to),
    trial_balance: () => trialBalance(tx, scope, to),
  }[report]();
  return { report, from, to, columns: REPORT_SPEC[report].columns, rows, totals };
}
