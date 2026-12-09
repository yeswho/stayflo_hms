import type { AddWindowData, CreateHouseAccountData, PostChargeData, ReversePostingData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray, isNull, max, sql } from 'drizzle-orm';
import { chargeTaxesIn, computeTaxes } from '@/features/accounting';
import { chargeCode, property, reservation } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { toMinor } from '@/utils/money';
import { folio, folioPosting } from '../schema';
import 'server-only';

// The folio ledger (Unit 4.2, ADR-008). Postings are only ever inserted, on the property's current
// business date (the database checks both). A charge posts its net amount and one tax line per tax;
// a mistake is reversed, never edited.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

const notFound = (what: string) => new DomainError('NOT_FOUND', `This ${what} does not exist at this property.`);

async function lockFolio(tx: DbExecutor, scope: Scope, folioId: string) {
  const [row] = await tx
    .select()
    .from(folio)
    .where(and(eq(folio.orgId, scope.orgId), eq(folio.propertyId, scope.propertyId), eq(folio.id, folioId)))
    .for('update');
  if (!row) {
    throw notFound('folio');
  }
  if (row.status !== 'open') {
    throw new DomainError('CONFLICT', 'This folio is no longer open.', { fieldErrors: { folioId: [row.status] } });
  }
  return row;
}

type ChargeToPost = {
  folioId: string;
  chargeCodeId: string;
  quantity: number;
  unitAmountMinor: bigint;
  taxInclusive: boolean;
  description: string;
  persons: number;
  source: 'manual' | 'cancellation';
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
  const target = await lockFolio(tx, ctx, input.folioId);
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
  const posted = await insertCharge(tx, ctx, {
    folioId: target.id,
    chargeCodeId: code.id,
    quantity: input.quantity,
    unitAmountMinor: toMinor(input.unitPrice, ctx.currency),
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
    after: { postingId: posted.id, chargeCodeId: code.id, quantity: input.quantity, unitPrice: input.unitPrice, taxInclusive: input.taxInclusive, total: posted.totalMinor.toString() },
  });
  return { id: posted.id, totalMinor: posted.totalMinor.toString() };
}

/**
 * Reverses a charge and its tax lines with a reason (FR-10.5): negated copies on today's business date,
 * each pointing at the line it reverses. Once only (a unique key), and never a reversal or a lone tax line.
 */
export async function reversePosting(ctx: TenantContext, tx: DbExecutor, input: ReversePostingData, audit: Audit) {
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
  await lockFolio(tx, ctx, original.folioId);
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

/** Another window on a reservation, e.g. the company that pays the room (FR-10.1). Up to 9. */
export async function addWindow(ctx: TenantContext, tx: DbExecutor, input: AddWindowData, audit: Audit) {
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
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, reservationId: input.reservationId, windowNo, payeeType: input.payeeType, payeeName: input.payeeName, payeePan: input.payeePan })
    .returning({ id: folio.id });
  await audit({ action: 'folio.add_window', entityType: 'folio', entityId: created!.id, after: { ...input, windowNo } });
  return { id: created!.id, windowNo };
}

/** A folio without a reservation, for walk-in sales (FR-10.6). */
export async function createHouseAccount(ctx: TenantContext, tx: DbExecutor, input: CreateHouseAccountData, audit: Audit) {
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
    .select({ id: folio.id })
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
  const posted = await insertCharge(tx, scope, {
    folioId: window.id,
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
