import type { AddWindowData, CreateHouseAccountData, PostChargeData, ReversePostingData, TransferData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray, isNull, max, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { chargeTaxesIn, computeTaxes } from '@/features/accounting';
import { chargeCode, invoice, invoicePosting, property, reservation } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { checkTaxId } from '@/server/taxId';
import { toMinor } from '@/utils/money';
import { folio, folioPosting } from '../schema';
import { routeCharge } from './routing';
import 'server-only';

// The folio ledger (Unit 4.2, ADR-008). Postings are only ever inserted, on the property's current
// business date (the database checks both). A charge posts its net amount and one tax line per tax;
// a mistake is reversed, never edited.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

const notFound = (what: string) => new DomainError('NOT_FOUND', `This ${what} does not exist at this property.`);

/**
 * Locks a folio of this property for a posting; refuses a missing one, and a closed one unless
 * `allowClosed` (money a gateway already took, Unit 4.5).
 */
export async function lockFolio(tx: DbExecutor, scope: Scope, folioId: string, options: { allowClosed?: boolean } = {}) {
  const [row] = await tx
    .select()
    .from(folio)
    .where(and(eq(folio.orgId, scope.orgId), eq(folio.propertyId, scope.propertyId), eq(folio.id, folioId)))
    .for('update');
  if (!row) {
    throw notFound('folio');
  }
  if (row.status !== 'open' && !options.allowClosed) {
    throw new DomainError('CONFLICT', 'This folio is no longer open.', { fieldErrors: { folioId: [row.status] } });
  }
  return row;
}

const creditNote = alias(invoice, 'credit_note');

/**
 * Refuses postings on an invoice that hasn't been credited (FR-13.2, Unit 4.8): once billed, a charge is
 * corrected only by a credit note, which reverses it itself.
 */
async function refuseInvoiced(tx: DbExecutor, postingIds: string[], field: 'postingId' | 'postingIds') {
  if (postingIds.length === 0) {
    return;
  }
  const [billed] = await tx
    .select({ number: invoice.number, fiscalYear: invoice.fiscalYear })
    .from(invoicePosting)
    .innerJoin(invoice, eq(invoice.id, invoicePosting.invoiceId))
    .leftJoin(creditNote, eq(creditNote.refInvoiceId, invoice.id))
    .where(and(inArray(invoicePosting.postingId, postingIds), eq(invoice.series, 'invoice'), isNull(creditNote.id)))
    .limit(1);
  if (billed) {
    throw new DomainError('CONFLICT', `This charge is on invoice ${billed.fiscalYear}-${billed.number}. Issue a credit note to correct it.`, { fieldErrors: { [field]: ['invoiced'] } });
  }
}

type ChargeToPost = {
  folioId: string;
  chargeCodeId: string;
  quantity: number;
  unitAmountMinor: bigint;
  taxInclusive: boolean;
  description: string;
  persons: number;
  source: 'manual' | 'cancellation' | 'night_audit' | 'restaurant' | 'event';
  sourceRef: string | null;
  businessDate: string;
  currency: string;
  userId: string;
};

/** Inserts a charge and its tax lines. The caller has checked the folio and the charge code. */
async function insertCharge(tx: DbExecutor, scope: Scope, charge: ChargeToPost) {
  const gross = charge.unitAmountMinor * BigInt(charge.quantity);
  const lines = computeTaxes(
    { amountMinor: gross, currency: charge.currency, nights: 1, persons: charge.persons, inclusive: charge.taxInclusive, businessDate: charge.businessDate },
    await chargeTaxesIn(tx, scope, { id: charge.chargeCodeId }),
  );
  const net = gross - lines.filter(l => l.inclusive).reduce((sum, l) => sum + l.amountMinor, 0n);
  const common = { ...scope, folioId: charge.folioId, businessDate: charge.businessDate, chargeCodeId: charge.chargeCodeId, currency: charge.currency, source: charge.source, createdBy: charge.userId };
  const [base] = await tx
    .insert(folioPosting)
    .values({ ...common, kind: 'charge', quantity: charge.quantity, unitAmountMinor: charge.unitAmountMinor, amountMinor: net, taxInclusive: charge.taxInclusive, description: charge.description, sourceRef: charge.sourceRef })
    .returning({ id: folioPosting.id });
  if (lines.length > 0) {
    await tx.insert(folioPosting).values(lines.map(line => ({
      ...common,
      kind: 'tax' as const,
      taxCodeId: line.taxCodeId,
      parentPostingId: base!.id,
      unitAmountMinor: line.amountMinor,
      amountMinor: line.amountMinor,
      taxInclusive: line.inclusive,
      description: line.name,
      sourceRef: charge.sourceRef,
    })));
  }
  return { id: base!.id, netMinor: net, taxMinor: lines.reduce((sum, l) => sum + l.amountMinor, 0n), totalMinor: net + lines.reduce((sum, l) => sum + l.amountMinor, 0n) };
}

async function guestsOn(tx: DbExecutor, scope: Scope, reservationId: string | null) {
  if (!reservationId) {
    return 1;
  }
  const [row] = await tx.select({ adults: reservation.adults, children: reservation.children }).from(reservation).where(and(eq(reservation.orgId, scope.orgId), eq(reservation.id, reservationId)));
  return row ? row.adults + row.children : 1;
}

/** Posts a charge by charge code: quantity × unit price, with its taxes as separate lines (FR-10.2). */
export async function postCharge(ctx: TenantContext, tx: DbExecutor, input: PostChargeData, audit: Audit) {
  const aimed = await lockFolio(tx, ctx, input.folioId);
  const [code] = await tx
    .select({ id: chargeCode.id, name: chargeCode.name, isActive: chargeCode.isActive })
    .from(chargeCode)
    .where(and(eq(chargeCode.orgId, ctx.orgId), eq(chargeCode.propertyId, ctx.propertyId), eq(chargeCode.id, input.chargeCodeId)));
  if (!code) {
    throw new DomainError('VALIDATION_ERROR', 'That charge code does not exist at this property.', { fieldErrors: { chargeCodeId: ['not_found'] } });
  }
  if (!code.isActive) {
    throw new DomainError('VALIDATION_ERROR', 'That charge code is switched off.', { fieldErrors: { chargeCodeId: ['inactive'] } });
  }
  let unitAmountMinor: bigint;
  try {
    unitAmountMinor = toMinor(input.unitPrice, ctx.currency);
  } catch {
    throw new DomainError('VALIDATION_ERROR', 'Too many decimal places for this currency.', { fieldErrors: { unitPrice: ['decimals'] } });
  }
  // Routing rules may send a charge aimed at window 1 to another window (Unit 4.3)
  const route = await routeCharge(tx, ctx, aimed, { chargeCodeId: code.id, businessDate: ctx.businessDate });
  const target = route.routed ? await lockFolio(tx, ctx, route.folioId) : aimed;
  const posted = await insertCharge(tx, ctx, {
    folioId: target.id,
    chargeCodeId: code.id,
    quantity: input.quantity,
    unitAmountMinor,
    taxInclusive: input.taxInclusive,
    description: input.description ?? code.name,
    persons: await guestsOn(tx, ctx, target.reservationId),
    source: 'manual',
    sourceRef: null,
    businessDate: ctx.businessDate,
    currency: ctx.currency,
    userId: ctx.userId,
  });
  await audit({
    action: 'folio.post',
    entityType: 'folio',
    entityId: target.id,
    after: { postingId: posted.id, chargeCodeId: code.id, quantity: input.quantity, unitPrice: input.unitPrice, taxInclusive: input.taxInclusive, total: posted.totalMinor.toString(), routedFrom: route.routed ? aimed.id : undefined },
  });
  return { id: posted.id, totalMinor: posted.totalMinor.toString(), folioId: target.id, windowNo: target.windowNo, routed: route.routed };
}

/**
 * Reverses a charge and its tax lines with a reason (FR-10.5): negated copies on today's business date,
 * each pointing at the line it reverses. Once only (a unique key), and never a reversal or a lone tax line.
 */
export async function reversePosting(ctx: TenantContext, tx: DbExecutor, input: ReversePostingData, audit: Audit, options: { creditNote?: boolean } = {}) {
  const [original] = await tx
    .select()
    .from(folioPosting)
    .where(and(eq(folioPosting.orgId, ctx.orgId), eq(folioPosting.propertyId, ctx.propertyId), eq(folioPosting.id, input.postingId)));
  if (!original) {
    throw notFound('posting');
  }
  if (original.reversesPostingId) {
    throw new DomainError('CONFLICT', 'A reversal can\'t be reversed. Post the charge again instead.', { fieldErrors: { postingId: ['is_reversal'] } });
  }
  if (original.kind === 'tax') {
    throw new DomainError('CONFLICT', 'Reverse the charge this tax belongs to; its taxes go with it.', { fieldErrors: { postingId: ['tax_line'] } });
  }
  if (original.kind !== 'charge' && original.kind !== 'adjustment') {
    throw new DomainError('CONFLICT', 'Only charges are reversed here.', { fieldErrors: { postingId: ['kind'] } });
  }
  if (original.movesPostingId) {
    throw new DomainError('CONFLICT', 'This line records a transfer. Reverse the charge where it was moved to.', { fieldErrors: { postingId: ['transfer_line'] } });
  }
  await lockFolio(tx, ctx, original.folioId);
  if (!options.creditNote) {
    await refuseInvoiced(tx, [original.id], 'postingId');
  }
  const [moved] = await tx.select({ id: folioPosting.id }).from(folioPosting).where(eq(folioPosting.movesPostingId, original.id));
  if (moved) {
    throw new DomainError('CONFLICT', 'This charge was moved to another window. Reverse it there.', { fieldErrors: { postingId: ['moved'] } });
  }
  const [already] = await tx.select({ id: folioPosting.id }).from(folioPosting).where(eq(folioPosting.reversesPostingId, original.id));
  if (already) {
    throw new DomainError('CONFLICT', 'This charge has already been reversed.', { fieldErrors: { postingId: ['reversed'] } });
  }
  const taxes = await tx.select().from(folioPosting).where(and(eq(folioPosting.parentPostingId, original.id), isNull(folioPosting.reversesPostingId)));
  const negate = (row: typeof original, parentPostingId: string | null) => ({
    orgId: row.orgId,
    propertyId: row.propertyId,
    folioId: row.folioId,
    businessDate: ctx.businessDate,
    kind: row.kind,
    chargeCodeId: row.chargeCodeId,
    taxCodeId: row.taxCodeId,
    parentPostingId,
    quantity: -row.quantity,
    unitAmountMinor: row.unitAmountMinor,
    amountMinor: -row.amountMinor,
    taxInclusive: row.taxInclusive,
    currency: row.currency,
    description: row.description,
    reversesPostingId: row.id,
    reason: input.reason,
    source: 'manual' as const,
    createdBy: ctx.userId,
  });
  const [reversal] = await tx.insert(folioPosting).values(negate(original, null)).returning({ id: folioPosting.id });
  if (taxes.length > 0) {
    await tx.insert(folioPosting).values(taxes.map(tax => negate(tax, reversal!.id)));
  }
  const total = original.amountMinor + taxes.reduce((sum, t) => sum + t.amountMinor, 0n);
  await audit({ action: 'folio.reverse', entityType: 'folio', entityId: original.folioId, before: { postingId: original.id, total: total.toString(), businessDate: original.businessDate }, after: { reversalId: reversal!.id, reason: input.reason } });
  return { id: reversal!.id, totalMinor: (-total).toString() };
}

/**
 * Another window on a reservation, e.g. the company that pays the room (FR-10.1). Up to 9. A window billed to
 * a city ledger account (Unit 11.3: an OTA's prepaid stay) names it in `companyAccountId`.
 */
export async function addWindow(ctx: TenantContext, tx: DbExecutor, input: AddWindowData, audit: Audit, options: { companyAccountId?: string } = {}) {
  checkTaxId(ctx.country, 'payeePan', input.payeePan);
  const [booking] = await tx
    .select({ id: reservation.id })
    .from(reservation)
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, input.reservationId)))
    .for('update');
  if (!booking) {
    throw notFound('reservation');
  }
  const [last] = await tx.select({ windowNo: max(folio.windowNo) }).from(folio).where(and(eq(folio.orgId, ctx.orgId), eq(folio.reservationId, input.reservationId)));
  const windowNo = (last?.windowNo ?? 0) + 1;
  if (windowNo > 9) {
    throw new DomainError('CONFLICT', 'A reservation has at most 9 windows.', { fieldErrors: { reservationId: ['windows'] } });
  }
  const [created] = await tx
    .insert(folio)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, reservationId: input.reservationId, windowNo, payeeType: input.payeeType, payeeName: input.payeeName, payeePan: input.payeePan, companyAccountId: options.companyAccountId ?? null })
    .returning({ id: folio.id });
  await audit({ action: 'folio.add_window', entityType: 'folio', entityId: created!.id, after: { ...input, windowNo, companyAccountId: options.companyAccountId } });
  return { id: created!.id, windowNo };
}

/** A folio without a reservation, for walk-in sales (FR-10.6). */
export async function createHouseAccount(ctx: TenantContext, tx: DbExecutor, input: CreateHouseAccountData, audit: Audit) {
  checkTaxId(ctx.country, 'payeePan', input.payeePan);
  const [created] = await tx
    .insert(folio)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, reservationId: null, windowNo: 1, payeeType: input.payeePan ? 'company' : 'guest', payeeName: input.payeeName, payeePan: input.payeePan })
    .returning({ id: folio.id });
  await audit({ action: 'folio.create_house_account', entityType: 'folio', entityId: created!.id, after: input });
  return { id: created!.id };
}

/** Σ amount over folios: what is owed (+) or in credit (−), in minor units. */
export async function balanceOf(tx: DbExecutor, scope: Scope, folioIds: string[]): Promise<bigint> {
  if (folioIds.length === 0) {
    return 0n;
  }
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${folioPosting.amountMinor}), 0)::text` })
    .from(folioPosting)
    .where(and(eq(folioPosting.orgId, scope.orgId), inArray(folioPosting.folioId, folioIds)));
  return BigInt(row!.total);
}

/**
 * Posts a reservation's cancellation or no-show fee to its window 1 (the `reservation.cancelled` job).
 * Idempotent: one fee per reservation (source `cancellation`, unique source ref). Posted on the
 * property's business date when the job runs, by the charge code with the `cancellation_fee` role;
 * a property without one (no accounting setup) gets nothing posted.
 */
export async function postCancellationFee(
  tx: DbExecutor,
  scope: Scope,
  fee: { reservationId: string; kind: 'cancelled' | 'no_show'; feeMinor: bigint; taxInclusive: boolean },
): Promise<{ posted: false; why: string } | { posted: true; id: string; totalMinor: string }> {
  if (fee.feeMinor <= 0n) {
    return { posted: false, why: 'no fee' };
  }
  const [window] = await tx
    .select({ id: folio.id, reservationId: folio.reservationId, windowNo: folio.windowNo })
    .from(folio)
    .where(and(eq(folio.orgId, scope.orgId), eq(folio.propertyId, scope.propertyId), eq(folio.reservationId, fee.reservationId), eq(folio.windowNo, 1)));
  const [code] = await tx
    .select({ id: chargeCode.id, name: chargeCode.name })
    .from(chargeCode)
    .where(and(eq(chargeCode.orgId, scope.orgId), eq(chargeCode.propertyId, scope.propertyId), eq(chargeCode.systemKey, 'cancellation_fee')));
  if (!window || !code) {
    return { posted: false, why: !window ? 'no folio' : 'no cancellation charge code' };
  }
  const ref = `reservation:${fee.reservationId}`;
  const [existing] = await tx
    .select({ id: folioPosting.id })
    .from(folioPosting)
    .where(and(eq(folioPosting.orgId, scope.orgId), eq(folioPosting.source, 'cancellation'), eq(folioPosting.sourceRef, ref), isNull(folioPosting.parentPostingId), isNull(folioPosting.reversesPostingId)));
  if (existing) {
    return { posted: false, why: 'already posted' };
  }
  const [prop] = await tx.select({ businessDate: property.currentBusinessDate, currency: property.currency }).from(property).where(eq(property.id, scope.propertyId));
  const route = await routeCharge(tx, scope, window, { chargeCodeId: code.id, businessDate: prop!.businessDate });
  const posted = await insertCharge(tx, scope, {
    folioId: route.folioId,
    chargeCodeId: code.id,
    quantity: 1,
    unitAmountMinor: fee.feeMinor,
    taxInclusive: fee.taxInclusive,
    description: fee.kind === 'no_show' ? `${code.name} (no-show)` : code.name,
    persons: await guestsOn(tx, scope, fee.reservationId),
    source: 'cancellation',
    sourceRef: ref,
    businessDate: prop!.businessDate,
    currency: prop!.currency,
    userId: 'system',
  });
  return { posted: true, id: posted.id, totalMinor: posted.totalMinor.toString() };
}

/**
 * Posts one in-house night's room charge, with its taxes, to the reservation's window 1 or where routing
 * sends it (night audit step 2, Unit 4.10). The caller ties the night to the returned posting
 * (`reservation_night.posted_posting_id`), which is what makes the step idempotent.
 */
export async function postRoomNight(
  tx: DbExecutor,
  scope: Scope & { userId: string },
  night: { reservationId: string; stayDate: string; amountMinor: bigint; taxInclusive: boolean; persons: number; roomNumber: string | null },
) {
  const [window] = await tx
    .select({ id: folio.id, reservationId: folio.reservationId, windowNo: folio.windowNo })
    .from(folio)
    .where(and(eq(folio.orgId, scope.orgId), eq(folio.propertyId, scope.propertyId), eq(folio.reservationId, night.reservationId), eq(folio.windowNo, 1)));
  const [code] = await tx
    .select({ id: chargeCode.id, name: chargeCode.name })
    .from(chargeCode)
    .where(and(eq(chargeCode.orgId, scope.orgId), eq(chargeCode.propertyId, scope.propertyId), eq(chargeCode.systemKey, 'room')));
  if (!window || !code) {
    throw new DomainError('CONFLICT', !window ? `Reservation ${night.reservationId} has no folio.` : 'This property has no room charge code.', { fieldErrors: { [!window ? 'folio' : 'chargeCode']: ['missing'] } });
  }
  const [prop] = await tx.select({ currency: property.currency }).from(property).where(eq(property.id, scope.propertyId));
  const route = await routeCharge(tx, scope, window, { chargeCodeId: code.id, businessDate: night.stayDate });
  return insertCharge(tx, scope, {
    folioId: route.folioId,
    chargeCodeId: code.id,
    quantity: 1,
    unitAmountMinor: night.amountMinor,
    taxInclusive: night.taxInclusive,
    description: night.roomNumber ? `${code.name} · ${night.roomNumber}` : code.name,
    persons: night.persons,
    source: 'night_audit',
    sourceRef: `night:${night.reservationId}:${night.stayDate}`,
    businessDate: night.stayDate,
    currency: prop!.currency,
    userId: scope.userId,
  });
}

/**
 * Posts a delivered kitchen order (FR-20.7, Unit 5.7): one charge per charge code, aimed at the
 * reservation's window 1 and moved by routing rules, with the code's taxes, on the property's current
 * business date. `source = restaurant`, `source_ref = kot:<order>:<charge code>` (unique), so an order
 * posts each code once. The caller holds the order's lock and records the postings on its lines.
 */
export async function postRestaurantCharges(
  tx: DbExecutor,
  scope: Scope & { userId: string },
  order: { orderId: string; kotNo: number; reservationId: string; charges: { chargeCodeId: string; amountMinor: bigint }[] },
) {
  const [window] = await tx
    .select({ id: folio.id })
    .from(folio)
    .where(and(eq(folio.orgId, scope.orgId), eq(folio.propertyId, scope.propertyId), eq(folio.reservationId, order.reservationId), eq(folio.windowNo, 1)));
  if (!window) {
    throw new DomainError('CONFLICT', 'This stay has no folio to bill the order to.', { fieldErrors: { folio: ['missing'] } });
  }
  const aimed = await lockFolio(tx, scope, window.id);
  const [prop] = await tx.select({ businessDate: property.currentBusinessDate, currency: property.currency }).from(property).where(eq(property.id, scope.propertyId));
  const persons = await guestsOn(tx, scope, order.reservationId);
  const posted = [];
  for (const charge of order.charges) {
    const [code] = await tx
      .select({ id: chargeCode.id, name: chargeCode.name })
      .from(chargeCode)
      .where(and(eq(chargeCode.orgId, scope.orgId), eq(chargeCode.propertyId, scope.propertyId), eq(chargeCode.id, charge.chargeCodeId)));
    if (!code) {
      throw notFound('charge code');
    }
    const route = await routeCharge(tx, scope, aimed, { chargeCodeId: code.id, businessDate: prop!.businessDate });
    const target = route.routed ? await lockFolio(tx, scope, route.folioId) : aimed;
    const line = await insertCharge(tx, scope, {
      folioId: target.id,
      chargeCodeId: code.id,
      quantity: 1,
      unitAmountMinor: charge.amountMinor,
      taxInclusive: false,
      description: `KOT ${order.kotNo} · ${code.name}`,
      persons,
      source: 'restaurant',
      sourceRef: `kot:${order.orderId}:${code.id}`,
      businessDate: prop!.businessDate,
      currency: prop!.currency,
      userId: scope.userId,
    });
    posted.push({ chargeCodeId: code.id, postingId: line.id, folioId: target.id, windowNo: target.windowNo, totalMinor: line.totalMinor });
  }
  return posted;
}

/** One charge an event posts (Unit 14.3): `quantity` × `unitAmountMinor` under a charge code, keyed by `sourceRef`. */
export type EventCharge = { sourceRef: string; chargeCodeId: string; quantity: number; unitAmountMinor: bigint; description: string; persons: number };

/**
 * Posts an event's charges to its house account (Unit 14.3, FR-27.3) on the property's business date, each
 * with its taxes. Every `sourceRef` (`event:…`) posts once: the unique index refuses a second. The event
 * service holds the event's row lock, so a repeated close or cancel never gets this far.
 */
export async function postEventCharges(tx: DbExecutor, scope: Scope & { userId: string }, input: { folioId: string; charges: readonly EventCharge[] }) {
  await lockFolio(tx, scope, input.folioId);
  const [prop] = await tx.select({ businessDate: property.currentBusinessDate, currency: property.currency }).from(property).where(eq(property.id, scope.propertyId));
  const posted = [];
  for (const charge of input.charges) {
    const line = await insertCharge(tx, scope, {
      folioId: input.folioId,
      chargeCodeId: charge.chargeCodeId,
      quantity: charge.quantity,
      unitAmountMinor: charge.unitAmountMinor,
      taxInclusive: false,
      description: charge.description.slice(0, 200),
      persons: charge.persons,
      source: 'event',
      sourceRef: charge.sourceRef,
      businessDate: prop!.businessDate,
      currency: prop!.currency,
      userId: scope.userId,
    });
    posted.push({ sourceRef: charge.sourceRef, postingId: line.id, totalMinor: line.totalMinor });
  }
  return posted;
}

/** Keeps a house account's payee in step with who it bills (an event's organiser), while it is open. */
export async function setHouseAccountPayee(tx: DbExecutor, scope: Scope, folioId: string, payee: { payeeName: string; payeePan: string | null }) {
  await tx
    .update(folio)
    .set({ payeeName: payee.payeeName, payeePan: payee.payeePan, payeeType: payee.payeePan ? 'company' : 'guest' })
    .where(and(eq(folio.orgId, scope.orgId), eq(folio.propertyId, scope.propertyId), eq(folio.id, folioId), isNull(folio.reservationId), eq(folio.status, 'open')));
}

/** The folio a transfer goes to: by id, or by confirmation number and window, at this property and open. */
async function transferTarget(tx: DbExecutor, ctx: TenantContext, to: TransferData['to']) {
  const [row] = 'folioId' in to
    ? await tx.select({ id: folio.id }).from(folio).where(and(eq(folio.orgId, ctx.orgId), eq(folio.propertyId, ctx.propertyId), eq(folio.id, to.folioId)))
    : await tx
        .select({ id: folio.id })
        .from(folio)
        .innerJoin(reservation, eq(reservation.id, folio.reservationId))
        .where(and(eq(folio.orgId, ctx.orgId), eq(folio.propertyId, ctx.propertyId), eq(reservation.confirmationNo, to.confirmationNo), eq(folio.windowNo, to.windowNo)));
  if (!row) {
    throw new DomainError('VALIDATION_ERROR', 'There is no such folio window at this property.', { fieldErrors: { to: ['not_found'] } });
  }
  return row.id;
}

/**
 * Moves charges, each with its tax lines, to another folio of the same property (FR-10.4, Unit 4.3):
 * window to window, or to another reservation or a house account. Each line is moved by a negated copy on
 * its folio (`moves_posting_id`, unique, so a line moves once) and a copy on the target, all on today's
 * business date and sharing a `transfer_id`. The copies keep the line's kind, so revenue and taxes are
 * counted once and the target window's invoice has its tax lines. The sum over both folios is unchanged.
 */
export async function transferPostings(ctx: TenantContext, tx: DbExecutor, input: TransferData, audit: Audit) {
  const targetId = await transferTarget(tx, ctx, input.to);
  const ids = [...new Set(input.postingIds)];
  const roots = await tx
    .select()
    .from(folioPosting)
    .where(and(eq(folioPosting.orgId, ctx.orgId), eq(folioPosting.propertyId, ctx.propertyId), inArray(folioPosting.id, ids)));
  if (roots.length !== ids.length) {
    throw new DomainError('VALIDATION_ERROR', 'Some of these charges are not on a folio of this property.', { fieldErrors: { postingIds: ['not_found'] } });
  }
  const refuse = (reason: string, message: string) => new DomainError('CONFLICT', message, { fieldErrors: { postingIds: [reason] } });
  for (const root of roots) {
    if (root.parentPostingId || (root.kind !== 'charge' && root.kind !== 'adjustment')) {
      throw refuse('kind', 'Only charges are moved; their taxes go with them.');
    }
    if (root.reversesPostingId || root.movesPostingId) {
      throw refuse('kind', 'Reversals and transfer lines can\'t be moved.');
    }
    if (root.folioId === targetId) {
      throw refuse('same_folio', 'These charges are already on that window.');
    }
  }
  const done = await tx
    .select({ id: folioPosting.id })
    .from(folioPosting)
    .where(or(inArray(folioPosting.reversesPostingId, ids), inArray(folioPosting.movesPostingId, ids)));
  if (done.length > 0) {
    throw refuse('moved_or_reversed', 'Some of these charges were already reversed or moved.');
  }
  await refuseInvoiced(tx, ids, 'postingIds');
  // Lock every folio involved, in one order, so two transfers can't deadlock
  for (const id of [...new Set([...roots.map(r => r.folioId), targetId])].sort()) {
    await lockFolio(tx, ctx, id);
  }
  const children = await tx.select().from(folioPosting).where(inArray(folioPosting.parentPostingId, ids)).orderBy(asc(folioPosting.createdAt), asc(folioPosting.id));
  const transferId = crypto.randomUUID();
  type Line = typeof roots[number];
  const copy = (line: Line, folioId: string, sign: 1n | -1n, parentPostingId: string | null) => ({
    orgId: line.orgId,
    propertyId: line.propertyId,
    folioId,
    businessDate: ctx.businessDate,
    kind: line.kind,
    chargeCodeId: line.chargeCodeId,
    taxCodeId: line.taxCodeId,
    parentPostingId,
    quantity: sign === -1n ? -line.quantity : line.quantity,
    unitAmountMinor: line.unitAmountMinor,
    amountMinor: sign * line.amountMinor,
    taxInclusive: line.taxInclusive,
    currency: line.currency,
    description: line.description,
    source: 'transfer' as const,
    // The line being moved: names the other side of the move for both copies
    sourceRef: line.id,
    transferId,
    movesPostingId: sign === -1n ? line.id : null,
    createdBy: ctx.userId,
  });
  let total = 0n;
  for (const root of roots) {
    const taxes = children.filter(c => c.parentPostingId === root.id);
    const [out] = await tx.insert(folioPosting).values(copy(root, root.folioId, -1n, null)).returning({ id: folioPosting.id });
    const [into] = await tx.insert(folioPosting).values(copy(root, targetId, 1n, null)).returning({ id: folioPosting.id });
    if (taxes.length > 0) {
      await tx.insert(folioPosting).values([
        ...taxes.map(t => copy(t, root.folioId, -1n, out!.id)),
        ...taxes.map(t => copy(t, targetId, 1n, into!.id)),
      ]);
    }
    total += root.amountMinor + taxes.reduce((sum, t) => sum + t.amountMinor, 0n);
  }
  await audit({ action: 'folio.transfer', entityType: 'folio', entityId: targetId, after: { transferId, postingIds: ids, from: [...new Set(roots.map(r => r.folioId))], total: total.toString() } });
  return { transferId, moved: roots.length, totalMinor: total.toString() };
}

/**
 * Moves a window's balance to the city ledger (Unit 11.3, ADR-035): one `transfer` posting of −balance on
 * today's business date, journaled at night audit as Dr City ledger, Cr Guest ledger. `itemId` is the
 * city ledger item it makes (its source ref). The caller holds the folio's lock and checked the balance.
 */
export async function postCityLedgerTransfer(
  tx: DbExecutor,
  scope: Scope & { businessDate: string; currency: string; userId: string },
  input: { folioId: string; amountMinor: bigint; accountName: string; itemId: string },
) {
  const [posting] = await tx
    .insert(folioPosting)
    .values({
      orgId: scope.orgId,
      propertyId: scope.propertyId,
      folioId: input.folioId,
      businessDate: scope.businessDate,
      kind: 'transfer',
      quantity: 1,
      unitAmountMinor: input.amountMinor,
      amountMinor: -input.amountMinor,
      currency: scope.currency,
      // The account it went to; the folio shows it as "Billed to <account>"
      description: input.accountName.slice(0, 200),
      source: 'city_ledger',
      sourceRef: input.itemId,
      createdBy: scope.userId,
    })
    .returning({ id: folioPosting.id });
  return posting!.id;
}
