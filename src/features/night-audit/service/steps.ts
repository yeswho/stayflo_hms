import type { AuditStep } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, count, eq, inArray, isNotNull, isNull, lte, sql, sum } from 'drizzle-orm';
import { journalizeBusinessDate } from '@/features/accounting';
import { postCancellationFee, postRoomNight } from '@/features/folio';
import { generateTasks } from '@/features/housekeeping';
import { moneyOutOn } from '@/features/payables';
import { queueAuditExports } from '@/features/reports';
import { markNoShow } from '@/features/reservations';
import { advanceBusinessDay } from '@/features/tenancy';
import { businessDay, folioPosting, property, ratePlan, reservation, reservationNight, room, roomAssignment } from '@/models/Schema';
import { addDays } from '@/utils/BusinessDate';
import { dailyStat } from '../schema';
import 'server-only';

// The six steps of a night audit (ARCHITECTURE §7.3, Unit 4.10). Each runs in its own savepoint of the
// step job's transaction and is safe to run again: what it did before is found and skipped.

export type StepEnv = {
  /** The property's context on the audited business date, acting as the user who started the run. */
  ctx: TenantContext;
  audit: (entry: AuditEntry) => Promise<void>;
  runId: string;
};

/** Half-up integer division of non-negative bigints; 0 when dividing by 0. */
function divide(a: bigint, b: bigint): bigint {
  return b === 0n ? 0n : (2n * a + b) / (2n * b);
}

/** Step 1: guests still due to arrive (acknowledged at pre-check) become no-shows, with their plan's fee (FR-6.5). */
async function noShows(tx: DbExecutor, { ctx, audit }: StepEnv) {
  const due = await tx
    .select({ id: reservation.id, version: reservation.version, taxInclusive: ratePlan.taxInclusive })
    .from(reservation)
    .innerJoin(ratePlan, eq(ratePlan.id, reservation.ratePlanId))
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.status, 'confirmed'), lte(reservation.arrival, ctx.businessDate)))
    .orderBy(asc(reservation.arrival), asc(reservation.confirmationNo));
  let feesMinor = 0n;
  for (const row of due) {
    const marked = await markNoShow(ctx, tx, { id: row.id, version: row.version, waiveFee: false }, audit);
    // Posted here, on the audited day; the reservation.cancelled job then finds it already posted
    const fee = await postCancellationFee(tx, ctx, { reservationId: row.id, kind: 'no_show', feeMinor: BigInt(marked.feeMinor), taxInclusive: row.taxInclusive });
    if (fee.posted) {
      feesMinor += BigInt(fee.totalMinor);
    }
  }
  return { noShows: due.length, feesMinor: feesMinor.toString() };
}

/** Step 2: each in-house night of the business date gets its room charge and taxes, once (posted_posting_id). */
async function roomCharges(tx: DbExecutor, { ctx }: StepEnv) {
  const nights = await tx
    .select({
      reservationId: reservationNight.reservationId,
      stayDate: reservationNight.stayDate,
      amountMinor: reservationNight.amountMinor,
      taxInclusive: ratePlan.taxInclusive,
      persons: sql<number>`${reservation.adults} + ${reservation.children}`.mapWith(Number),
      roomNumber: sql<string | null>`(
        select ${room.number} from ${roomAssignment} join ${room} on ${room.id} = ${roomAssignment.roomId}
        where ${roomAssignment.reservationId} = ${reservation.id} and ${roomAssignment.releasedAt} is null
          and ${roomAssignment.startDate} <= ${reservationNight.stayDate} and ${roomAssignment.endDate} > ${reservationNight.stayDate}
        limit 1)`,
    })
    .from(reservationNight)
    .innerJoin(reservation, eq(reservation.id, reservationNight.reservationId))
    .innerJoin(ratePlan, eq(ratePlan.id, reservationNight.ratePlanId))
    .where(and(
      eq(reservationNight.orgId, ctx.orgId),
      eq(reservationNight.propertyId, ctx.propertyId),
      eq(reservationNight.stayDate, ctx.businessDate),
      isNull(reservationNight.postedPostingId),
      eq(reservation.status, 'checked_in'),
    ))
    .orderBy(asc(reservation.confirmationNo))
    .for('update', { of: reservationNight });
  let totalMinor = 0n;
  for (const night of nights) {
    const posted = await postRoomNight(tx, { ...ctx }, night);
    await tx
      .update(reservationNight)
      .set({ postedPostingId: posted.id })
      .where(and(eq(reservationNight.reservationId, night.reservationId), eq(reservationNight.stayDate, night.stayDate)));
    totalMinor += posted.totalMinor;
  }
  return { posted: nights.length, totalMinor: totalMinor.toString() };
}

/** Step 3: the day's postings into one balanced journal entry (Unit 4.7). */
async function journal(tx: DbExecutor, { ctx, audit }: StepEnv) {
  const entry = await journalizeBusinessDate(tx, ctx, ctx.businessDate, ctx.userId);
  if (!entry) {
    return { entryId: null, postings: 0 };
  }
  await audit({ action: 'journal.post', entityType: 'journal_entry', entityId: entry.entryId, after: { businessDate: ctx.businessDate, postings: entry.postings, totalMinor: entry.totalMinor.toString() } });
  return { entryId: entry.entryId, postings: entry.postings, totalMinor: entry.totalMinor.toString() };
}

/** Step 4: the day's statistics, money out included (Unit 15.3), rewritten when the step runs again. */
async function statistics(tx: DbExecutor, { ctx }: StepEnv) {
  const date = ctx.businessDate;
  const [rooms] = await tx
    .select({ n: count() })
    .from(room)
    .where(and(
      eq(room.orgId, ctx.orgId),
      eq(room.propertyId, ctx.propertyId),
      eq(room.isActive, true),
      sql`not exists (select 1 from ${roomAssignment} where ${roomAssignment.roomId} = ${room.id} and ${roomAssignment.blockType} = 'out_of_order'
        and ${roomAssignment.releasedAt} is null and ${roomAssignment.startDate} <= ${date} and ${roomAssignment.endDate} > ${date})`,
    ));
  const [sold] = await tx
    .select({ n: count(), revenue: sum(folioPosting.amountMinor) })
    .from(reservationNight)
    .innerJoin(folioPosting, eq(folioPosting.id, reservationNight.postedPostingId))
    .where(and(eq(reservationNight.orgId, ctx.orgId), eq(reservationNight.propertyId, ctx.propertyId), eq(reservationNight.stayDate, date), isNotNull(reservationNight.postedPostingId)));
  const counted = (status: ('checked_in' | 'checked_out' | 'no_show')[], column: typeof reservation.arrival | typeof reservation.departure) => tx
    .select({ n: count() })
    .from(reservation)
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), inArray(reservation.status, status), eq(column, date)))
    .then(([row]) => row!.n);

  // Money out beside money in (Unit 15.3)
  const out = await moneyOutOn(tx, ctx, date);
  const vendorPaidMinor = out.vendorPayments.reduce((total, p) => total + p.amountMinor, 0n);

  const roomsAvailable = rooms!.n;
  const roomsSold = sold!.n;
  const revenue = BigInt(sold!.revenue ?? '0');
  const row = {
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    businessDate: date,
    roomsAvailable,
    roomsSold,
    roomRevenueMinor: revenue,
    occupancyBps: roomsAvailable === 0 ? 0 : Math.round((roomsSold * 10000) / roomsAvailable),
    adrMinor: divide(revenue, BigInt(roomsSold)),
    revparMinor: divide(revenue, BigInt(roomsAvailable)),
    arrivals: await counted(['checked_in', 'checked_out'], reservation.arrival),
    departures: await counted(['checked_out'], reservation.departure),
    noShows: await counted(['no_show'], reservation.arrival),
    expensesMinor: out.expensesMinor,
    billsMinor: out.billsMinor,
    vendorPaidMinor,
  };
  await tx
    .insert(dailyStat)
    .values(row)
    .onConflictDoUpdate({ target: [dailyStat.propertyId, dailyStat.businessDate], set: { ...row, computedAt: sql`now()` } });
  return {
    roomsAvailable,
    roomsSold,
    occupancyBps: row.occupancyBps,
    roomRevenueMinor: revenue.toString(),
    adrMinor: row.adrMinor.toString(),
    revparMinor: row.revparMinor.toString(),
    expensesMinor: out.expensesMinor.toString(),
    billsMinor: out.billsMinor.toString(),
    vendorPaidMinor: vendorPaidMinor.toString(),
  };
}

/**
 * Step 5, atomic: closes the day, moves the property to the next business date, opens that day and
 * generates its housekeeping tasks (Unit 3.2). From here on postings go to the new date.
 */
async function closeDay(tx: DbExecutor, { ctx, audit }: StepEnv) {
  const next = addDays(ctx.businessDate, 1);
  await advanceBusinessDay(tx, ctx, ctx.businessDate, 'closed', ctx.userId);
  await tx
    .update(property)
    .set({ currentBusinessDate: next })
    .where(and(eq(property.orgId, ctx.orgId), eq(property.id, ctx.propertyId), eq(property.currentBusinessDate, ctx.businessDate)));
  await tx.insert(businessDay).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, businessDate: next });
  const tasks = await generateTasks({ ...ctx, businessDate: next }, tx, { date: next }, audit);
  await audit({ action: 'business_day.close', entityType: 'property', entityId: ctx.propertyId, before: { businessDate: ctx.businessDate }, after: { businessDate: next } });
  return { closed: ctx.businessDate, businessDate: next, hkTasks: tasks.created };
}

/** Step 6: the closed day's standard reports, queued as XLSX exports (Unit 4.11; none without storage). */
async function exportsStep(tx: DbExecutor, { ctx, runId }: StepEnv) {
  return queueAuditExports(tx, ctx, ctx.businessDate, runId, ctx.userId);
}

export const STEP_RUNNERS: Record<AuditStep, (tx: DbExecutor, env: StepEnv) => Promise<Record<string, unknown>>> = {
  no_shows: noShows,
  room_charges: roomCharges,
  journal,
  statistics,
  close_day: closeDay,
  exports: exportsStep,
};
