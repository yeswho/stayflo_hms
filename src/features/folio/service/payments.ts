import type { RecordPaymentData, RefundData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, sum } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { convertAt, minorDigits, toDecimalString, toMinor } from '@/utils/money';
import { folioPosting, payment } from '../schema';
import { balanceOf, lockFolio } from './ledger';
import 'server-only';

// Manual payments and refunds (FR-11.1, FR-11.4; Unit 4.4). Each is one `payment` row and one posting on
// the folio, both append-only: a payment credits the folio (−amount), a refund debits it (+amount).

type Audit = (entry: AuditEntry) => Promise<void>;
type Method = (typeof payment.$inferInsert)['method'];
/** Who posts, where and on which business date: a staff member's context, or a gateway's system scope. */
export type PostingScope = { orgId: string; propertyId: string; businessDate: string; currency: string; userId: string };

/** ISO 4217 codes the runtime knows (Intl would format any three letters). */
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

const field = (name: string, reason: string, message: string, ...detail: string[]) =>
  new DomainError('VALIDATION_ERROR', message, { fieldErrors: { [name]: [reason, ...detail] } });

/** A decimal string in a currency → minor units, or a field error (too many decimals, unknown currency). */
function minorOf(amount: string, currency: string, name: string) {
  if (!CURRENCIES.has(currency)) {
    throw field('currency', 'unknown', 'That isn\'t a currency code.');
  }
  try {
    return toMinor(amount, currency);
  } catch {
    throw field(name, 'decimals', `${currency} has ${minorDigits(currency)} decimal places.`);
  }
}

/** Inserts the posting and the payment row together; `kind` decides the sign. */
async function insertPayment(
  tx: DbExecutor,
  ctx: PostingScope,
  row: Omit<typeof payment.$inferInsert, 'orgId' | 'propertyId' | 'id' | 'postingId' | 'businessDate' | 'createdBy' | 'currency'>,
) {
  const id = crypto.randomUUID();
  const sign = row.kind === 'payment' ? -1n : 1n;
  const [posting] = await tx
    .insert(folioPosting)
    .values({
      orgId: ctx.orgId,
      propertyId: ctx.propertyId,
      folioId: row.folioId,
      businessDate: ctx.businessDate,
      kind: row.kind,
      unitAmountMinor: row.amountMinor,
      amountMinor: sign * row.amountMinor,
      currency: ctx.currency,
      description: `${row.kind === 'payment' ? 'Payment' : 'Refund'} · ${row.method}`,
      source: 'payment',
      sourceRef: id,
      createdBy: ctx.userId,
    })
    .returning({ id: folioPosting.id });
  await tx.insert(payment).values({ ...row, id, orgId: ctx.orgId, propertyId: ctx.propertyId, currency: ctx.currency, postingId: posting!.id, businessDate: ctx.businessDate, createdBy: ctx.userId });
  return id;
}

/**
 * Records money received (FR-11.1): cash, a card terminal slip (last 4 digits), a bank transfer (its
 * reference) or other. Cash in another currency keeps the original amount and the rate; the folio is
 * credited the converted amount, rounded half up to the property's currency.
 */
export async function recordPayment(ctx: TenantContext, tx: DbExecutor, input: RecordPaymentData, audit: Audit) {
  const target = await lockFolio(tx, ctx, input.folioId);
  if (input.method === 'card_terminal' && !input.cardLast4) {
    throw field('cardLast4', 'required', 'Enter the last 4 digits from the card slip.');
  }
  if (input.method === 'bank' && !input.reference) {
    throw field('reference', 'required', 'Enter the bank transfer reference.');
  }
  const original = minorOf(input.amount, input.currency, 'amount');
  const foreign = input.currency !== ctx.currency;
  if (foreign && input.method !== 'cash') {
    throw field('currency', 'cash_only', `Only cash is taken in another currency; record the ${ctx.currency} amount.`);
  }
  if (foreign && !input.fxRate) {
    throw field('fxRate', 'required', `Enter the rate: ${ctx.currency} per 1 ${input.currency}.`);
  }
  if (!foreign && input.fxRate) {
    throw field('fxRate', 'not_needed', 'A rate is only for another currency.');
  }
  const amountMinor = foreign ? convertAt(original, input.currency, input.fxRate!, ctx.currency) : original;
  if (amountMinor <= 0n) {
    throw field('amount', 'too_small', 'That amount is less than the smallest unit.');
  }
  const id = await insertPayment(tx, ctx, {
    folioId: target.id,
    kind: 'payment',
    method: input.method,
    amountMinor,
    originalAmountMinor: foreign ? original : null,
    originalCurrency: foreign ? input.currency : null,
    fxRate: foreign ? input.fxRate : null,
    reference: input.reference,
    cardLast4: input.method === 'card_terminal' ? input.cardLast4 : null,
  });
  await audit({
    action: 'payment.record',
    entityType: 'folio',
    entityId: target.id,
    after: { paymentId: id, method: input.method, amount: toDecimalString(amountMinor, ctx.currency), original: foreign ? `${input.amount} ${input.currency} @ ${input.fxRate}` : undefined, reference: input.reference },
  });
  return { id, amountMinor: amountMinor.toString() };
}

/**
 * Pays money back (FR-11.4, manual). Against a payment: at most what hasn't been refunded of it, on the
 * folio it was taken on. On its own: at most the folio's credit. In the property's currency.
 */
export async function refundPayment(ctx: TenantContext | PostingScope, tx: DbExecutor, input: Omit<RefundData, 'method'> & { method: Method }, audit: Audit) {
  const target = await lockFolio(tx, ctx, input.folioId);
  const amountMinor = minorOf(input.amount, ctx.currency, 'amount');
  if (input.paymentId) {
    const [original] = await tx
      .select()
      .from(payment)
      .where(and(eq(payment.orgId, ctx.orgId), eq(payment.propertyId, ctx.propertyId), eq(payment.id, input.paymentId), eq(payment.kind, 'payment')));
    if (!original || original.folioId !== target.id) {
      throw field('paymentId', 'not_found', 'Refund a payment taken on this folio.');
    }
    const [refunded] = await tx.select({ total: sum(payment.amountMinor) }).from(payment).where(eq(payment.refundsPaymentId, original.id));
    const left = original.amountMinor - BigInt(refunded?.total ?? '0');
    if (amountMinor > left) {
      throw field('amount', 'over_payment', 'That is more than is left of the payment.', toDecimalString(left, ctx.currency));
    }
  } else {
    const credit = -(await balanceOf(tx, ctx, [target.id]));
    if (amountMinor > credit) {
      throw field('amount', 'over_credit', 'That is more than the folio\'s credit.', toDecimalString(credit > 0n ? credit : 0n, ctx.currency));
    }
  }
  const id = await insertPayment(tx, ctx, {
    folioId: target.id,
    kind: 'refund',
    method: input.method,
    amountMinor,
    reference: input.reference,
    refundsPaymentId: input.paymentId,
    reason: input.reason,
  });
  await audit({ action: 'payment.refund', entityType: 'folio', entityId: target.id, after: { refundId: id, paymentId: input.paymentId, method: input.method, amount: input.amount, reason: input.reason } });
  return { id, amountMinor: amountMinor.toString() };
}

/**
 * Records money a gateway took (Unit 4.5): called once the provider's lookup confirmed it, never from a
 * callback alone. Posts even if the window closed since the link was made: the money has arrived, and
 * shows as credit to refund. One payment per intent (unique index).
 */
export async function recordGatewayPayment(
  tx: DbExecutor,
  scope: PostingScope,
  input: { folioId: string; method: 'khalti' | 'fonepay' | 'stripe' | 'razorpay' | 'other'; amountMinor: bigint; reference: string | null; paymentIntentId: string },
) {
  const target = await lockFolio(tx, scope, input.folioId, { allowClosed: true });
  const id = await insertPayment(tx, scope, {
    folioId: target.id,
    kind: 'payment',
    method: input.method,
    amountMinor: input.amountMinor,
    reference: input.reference,
    paymentIntentId: input.paymentIntentId,
  });
  return { id, folioId: target.id };
}
