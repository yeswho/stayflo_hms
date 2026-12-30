import type { BillingInput, Discount } from '../eventBilling';
import type { CloseEventData } from '../model';
import type { ChargeTax } from '@/features/accounting';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { chargeTaxesIn, computeTaxes } from '@/features/accounting';
import { balanceOf, createHouseAccount, postEventCharges } from '@/features/folio';
import { chargeCode, folioPosting } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { addDays } from '@/utils/BusinessDate';
import { bill, cancellationFee, postingPlan } from '../eventBilling';
import { event, eventDay, eventLine, eventMeal, eventSession, venue } from '../schema';
import { amountKind, eventTermsOf } from './settings';
import 'server-only';

// What an event charges, as stored (Unit 14.3, PRD FR-27.2, FR-27.3, ARCHITECTURE §7.14): the estimate the
// event screen shows, closing (every charge posted once to the event's account) and a late cancellation's
// fee. The arithmetic is `eventBilling.ts`; the taxes are the tax engine's, as posting will apply them.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };
type EventRow = typeof event.$inferSelect;

/** The charge codes an event posts to by role (Unit 14.3 template additions); null when a property has none active. */
export type EventCodes = { hall: string | null; package: string | null; extra: string | null; cancel: string | null };

export async function eventCodesOf(tx: DbExecutor, scope: Scope): Promise<EventCodes> {
  const rows = await tx
    .select({ id: chargeCode.id, key: chargeCode.systemKey })
    .from(chargeCode)
    .where(and(
      eq(chargeCode.orgId, scope.orgId),
      eq(chargeCode.propertyId, scope.propertyId),
      eq(chargeCode.isActive, true),
      inArray(chargeCode.systemKey, ['event_hall', 'event_package', 'event_extra', 'event_cancellation_fee']),
    ));
  const by = (key: string) => rows.find(r => r.key === key)?.id ?? null;
  return { hall: by('event_hall'), package: by('event_package'), extra: by('event_extra'), cancel: by('event_cancellation_fee') };
}

const discountOfRow = (kind: 'percent' | 'amount' | null, value: bigint | null): Discount | null => (kind && value !== null ? amountKind(kind, value) : null);

/** The event's days, sessions, meals and lines as the billing maths reads them. */
async function storedBilling(tx: DbExecutor, scope: Scope, ev: Pick<EventRow, 'id' | 'discountKind' | 'discountValue'>, codes: EventCodes): Promise<BillingInput> {
  const days = await tx.select({ date: eventDay.date, guaranteed: eventDay.guaranteed, actual: eventDay.actual }).from(eventDay).where(and(eq(eventDay.orgId, scope.orgId), eq(eventDay.eventId, ev.id))).orderBy(asc(eventDay.date));
  const sessions = await tx
    .select({ id: eventSession.id, date: eventDay.date, venue: venue.name, priceMinor: eventSession.priceMinor })
    .from(eventSession)
    .innerJoin(eventDay, eq(eventDay.id, eventSession.eventDayId))
    .innerJoin(venue, eq(venue.id, eventSession.venueId))
    .where(and(eq(eventSession.orgId, scope.orgId), eq(eventSession.eventId, ev.id)))
    .orderBy(asc(eventSession.startsAt));
  const meals = await tx
    .select({ id: eventMeal.id, date: eventDay.date, name: eventMeal.name, plannedPlates: eventMeal.plannedPlates, servedPlates: eventMeal.servedPlates, unitPriceMinor: eventMeal.unitPriceMinor, chargeCodeId: eventMeal.chargeCodeId })
    .from(eventMeal)
    .innerJoin(eventDay, eq(eventDay.id, eventMeal.eventDayId))
    .where(and(eq(eventMeal.orgId, scope.orgId), eq(eventMeal.eventId, ev.id)))
    .orderBy(asc(eventMeal.serveAt), asc(eventMeal.sort));
  const lines = await tx.select().from(eventLine).where(and(eq(eventLine.orgId, scope.orgId), eq(eventLine.eventId, ev.id))).orderBy(asc(eventLine.sort));
  return {
    days,
    sessions: sessions.map(s => ({ ref: `session:${s.id}`, date: s.date, venue: `${s.venue} · ${s.date}`, priceMinor: s.priceMinor, chargeCodeId: codes.hall })),
    meals: meals.map(m => ({ ...m, ref: `meal:${m.id}`, name: `${m.name} · ${m.date}` })),
    lines: lines.map(l => ({ ref: `line:${l.id}`, kind: l.kind, description: l.description, chargeCodeId: l.chargeCodeId, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, dates: l.dates, discount: discountOfRow(l.discountKind, l.discountValue) })),
    discount: discountOfRow(ev.discountKind, ev.discountValue),
  };
}

const LABELS = { discount: (description: string) => `Discount · ${description}` };

/** One tax as the estimate totals it, e.g. Service charge 10 %. */
export type EstimateTax = { name: string; rateBps: number | null; amountMinor: bigint };

/**
 * The estimate (FR-27.2): every item at the higher of guaranteed and actual, the discounts, and the taxes the
 * tax engine would add on today's business date to exactly what closing would post. `uncoded`: items left
 * out because the property has no active charge code for them.
 */
export async function estimateOf(tx: DbExecutor, ctx: TenantContext, ev: Pick<EventRow, 'id' | 'discountKind' | 'discountValue'>, codes?: EventCodes) {
  const billed = bill(await storedBilling(tx, ctx, ev, codes ?? await eventCodesOf(tx, ctx)));
  const plan = postingPlan(ev.id, billed, LABELS);
  const rules = new Map<string, ChargeTax[]>();
  const taxes = new Map<string, EstimateTax>();
  for (const posting of plan) {
    if (!rules.has(posting.chargeCodeId)) {
      rules.set(posting.chargeCodeId, await chargeTaxesIn(tx, ctx, { id: posting.chargeCodeId }));
    }
    const lines = computeTaxes(
      { amountMinor: posting.unitAmountMinor * BigInt(posting.quantity), currency: ctx.currency, nights: 1, persons: posting.persons, inclusive: false, businessDate: ctx.businessDate },
      rules.get(posting.chargeCodeId)!,
    );
    for (const line of lines) {
      const key = `${line.name}|${line.rateBps ?? ''}`;
      const total = taxes.get(key) ?? { name: line.name, rateBps: line.rateBps, amountMinor: 0n };
      total.amountMinor += line.amountMinor;
      taxes.set(key, total);
    }
  }
  const taxList = [...taxes.values()];
  const taxMinor = taxList.reduce((sum, t) => sum + t.amountMinor, 0n);
  return {
    billed,
    taxes: taxList,
    taxMinor,
    totalMinor: billed.netMinor + taxMinor,
    uncoded: billed.items.filter(item => !item.chargeCodeId && item.grossMinor > 0n).length,
  };
}

/** What has been paid on the event's account: payments less refunds, and what is still owed (− is credit). */
export async function accountOf(tx: DbExecutor, scope: Scope, folioId: string | null) {
  if (!folioId) {
    return { paidMinor: 0n, balanceMinor: 0n };
  }
  const [row] = await tx
    .select({ paid: sql<string>`coalesce(-sum(${folioPosting.amountMinor}), 0)::text` })
    .from(folioPosting)
    .where(and(eq(folioPosting.orgId, scope.orgId), eq(folioPosting.folioId, folioId), inArray(folioPosting.kind, ['payment', 'refund'])));
  return { paidMinor: BigInt(row!.paid), balanceMinor: await balanceOf(tx, scope, [folioId]) };
}

/** The event's account, created now for an event booked before it had one (Unit 14.2). */
export async function ensureFolio(tx: DbExecutor, ctx: TenantContext, ev: Pick<EventRow, 'id' | 'folioId' | 'organiserName' | 'organiserPan'>, audit: Audit) {
  if (ev.folioId) {
    return ev.folioId;
  }
  const account = await createHouseAccount(ctx, tx, { payeeName: ev.organiserName, payeePan: ev.organiserPan }, audit);
  await tx.update(event).set({ folioId: account.id }).where(eq(event.id, ev.id));
  return account.id;
}

/** Cancelling on or before this date is free: the event's own date, else the property's days before the first day. */
export async function freeCancelUntilOf(tx: DbExecutor, scope: Scope, ev: Pick<EventRow, 'id' | 'freeCancelUntil'>, freeCancelDays?: number) {
  if (ev.freeCancelUntil) {
    return ev.freeCancelUntil;
  }
  const [first] = await tx.select({ date: sql<string | null>`min(${eventDay.date})::text` }).from(eventDay).where(and(eq(eventDay.orgId, scope.orgId), eq(eventDay.eventId, ev.id)));
  if (!first?.date) {
    return null;
  }
  return addDays(first.date, -(freeCancelDays ?? (await eventTermsOf(tx, scope)).freeCancelDays));
}

/** The fee cancelling now would charge, before tax: nothing on or before the free cancellation date. */
export async function cancellationDue(tx: DbExecutor, ctx: TenantContext, ev: EventRow, codes: EventCodes) {
  const freeUntil = await freeCancelUntilOf(tx, ctx, ev);
  if (freeUntil !== null && ctx.businessDate <= freeUntil) {
    return { freeUntil, feeMinor: 0n };
  }
  const { billed } = await estimateOf(tx, ctx, ev, codes);
  return { freeUntil, feeMinor: cancellationFee(billed.netMinor, amountKind(ev.cancelFeeKind, ev.cancelFeeValue)) };
}

/**
 * Posts a late cancellation's fee to the event's account (FR-27.3), once (`event:<id>:cancel`). The caller
 * holds the event's row lock and has checked a waiver.
 */
export async function postCancellation(tx: DbExecutor, ctx: TenantContext, ev: EventRow, feeMinor: bigint, codes: EventCodes, audit: Audit) {
  if (feeMinor <= 0n) {
    return null;
  }
  if (!codes.cancel) {
    throw new DomainError('CONFLICT', 'There is no active event cancellation fee charge code to post the fee to. Set one up in Accounting, or waive the fee.', { fieldErrors: { chargeCodes: ['missing'] } });
  }
  const folioId = await ensureFolio(tx, ctx, ev, audit);
  const [posted] = await postEventCharges(tx, ctx, {
    folioId,
    charges: [{ sourceRef: `event:${ev.id}:cancel`, chargeCodeId: codes.cancel, quantity: 1, unitAmountMinor: feeMinor, description: `Cancellation fee · event ${ev.eventNo}`, persons: 1 }],
  });
  return posted!;
}

/**
 * Closes an event after its last day (FR-27.3): confirms each day's actual headcount and each meal's plates
 * served, posts every charge once to the event's account on the business date (taxes and all), and marks it
 * completed, after which nothing about it changes. A second close finds it completed; the unique source refs
 * back that up.
 */
export async function closeLocked(ctx: TenantContext, tx: DbExecutor, ev: EventRow, input: CloseEventData, audit: Audit) {
  if (ev.status !== 'confirmed') {
    throw new DomainError('CONFLICT', ev.status === 'completed' ? 'This event is already closed.' : 'Only a confirmed event can be closed.', { fieldErrors: { status: [ev.status] } });
  }
  const days = await tx.select({ id: eventDay.id, date: eventDay.date }).from(eventDay).where(and(eq(eventDay.orgId, ctx.orgId), eq(eventDay.eventId, ev.id)));
  const lastDay = days.map(d => d.date).sort().at(-1)!;
  if (lastDay > ctx.businessDate) {
    throw new DomainError('CONFLICT', 'An event is closed on or after its last day.', { fieldErrors: { status: ['not_over'], lastDay: [lastDay] } });
  }
  const actual = new Map(input.days.map(d => [d.date, d.actual]));
  if (actual.size !== days.length || days.some(d => !actual.has(d.date))) {
    throw new DomainError('VERSION_CONFLICT', 'The event\'s days changed. Reload it and close again.', { fieldErrors: { days: ['changed'] } });
  }
  const meals = await tx.select({ id: eventMeal.id }).from(eventMeal).where(and(eq(eventMeal.orgId, ctx.orgId), eq(eventMeal.eventId, ev.id)));
  const served = new Map(input.meals.map(m => [m.id, m.served]));
  if (served.size !== meals.length || meals.some(m => !served.has(m.id))) {
    throw new DomainError('VERSION_CONFLICT', 'The event\'s meals changed. Reload it and close again.', { fieldErrors: { meals: ['changed'] } });
  }
  for (const day of days) {
    await tx.update(eventDay).set({ actual: actual.get(day.date)! }).where(eq(eventDay.id, day.id));
  }
  for (const meal of meals) {
    await tx.update(eventMeal).set({ servedPlates: served.get(meal.id)! }).where(eq(eventMeal.id, meal.id));
  }

  const codes = await eventCodesOf(tx, ctx);
  const billed = bill(await storedBilling(tx, ctx, ev, codes));
  if (billed.items.some(item => !item.chargeCodeId && item.grossMinor > 0n)) {
    throw new DomainError('CONFLICT', 'There is no active hall hire charge code to post the venue hire to. Set one up in Accounting first.', { fieldErrors: { chargeCodes: ['missing'] } });
  }
  const folioId = await ensureFolio(tx, ctx, ev, audit);
  const posted = await postEventCharges(tx, ctx, { folioId, charges: postingPlan(ev.id, billed, LABELS) });
  const [row] = await tx
    .update(event)
    .set({ status: 'completed', closedAt: new Date(), closedBy: ctx.userId, version: sql`${event.version} + 1` })
    .where(eq(event.id, ev.id))
    .returning({ version: event.version });
  const totalMinor = posted.reduce((sum, p) => sum + p.totalMinor, 0n);
  await audit({
    action: 'event.close',
    entityType: 'event',
    entityId: ev.id,
    before: { status: ev.status },
    after: {
      status: 'completed',
      folioId,
      actuals: input.days,
      served: input.meals,
      grossMinor: billed.grossMinor.toString(),
      discountMinor: billed.discountMinor.toString(),
      netMinor: billed.netMinor.toString(),
      postings: posted.length,
      totalMinor: totalMinor.toString(),
    },
  });
  return { id: ev.id, version: row!.version, folioId, totalMinor: totalMinor.toString() };
}
