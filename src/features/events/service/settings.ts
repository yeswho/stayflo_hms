import type { Discount } from '../eventBilling';
import type { EventSettingsData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { toDecimalString, toMinor } from '@/utils/money';
import { percentBps } from '../model';
import { eventSetting } from '../schema';
import 'server-only';

// The property's event terms (Unit 14.3, PRD FR-27.3): the front desk discount limit, the free
// cancellation days and the default cancellation fee. A property that never saved them has the defaults.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

export type EventTerms = { discountLimitBps: number; freeCancelDays: number; cancelFee: Discount };

const DEFAULT_TERMS: EventTerms = { discountLimitBps: 1000, freeCancelDays: 7, cancelFee: { kind: 'percent', bps: 2500 } };

/** A stored percentage or amount as the billing maths reads it. */
export const amountKind = (kind: 'percent' | 'amount', value: bigint): Discount => (kind === 'percent' ? { kind, bps: Number(value) } : { kind, minor: value });

/** As typed in a form: "12.5" for a percentage, "1500.00" for an amount. */
export const amountText = (kind: 'percent' | 'amount', value: bigint, currency: string) => (kind === 'percent' ? (Number(value) / 100).toString() : toDecimalString(value, currency));

/** A typed percentage or amount as stored: basis points or minor units. */
export function storedAmount(ctx: Pick<TenantContext, 'currency'>, input: { kind: 'percent' | 'amount'; value: string }, field: string): bigint {
  if (input.kind === 'percent') {
    return BigInt(percentBps(input.value)!);
  }
  try {
    return toMinor(input.value, ctx.currency);
  } catch {
    throw new DomainError('VALIDATION_ERROR', 'Too many decimal places for this currency.', { fieldErrors: { [field]: ['decimals'] } });
  }
}

export async function eventTermsOf(tx: DbExecutor, scope: Scope): Promise<EventTerms> {
  const [row] = await tx.select().from(eventSetting).where(and(eq(eventSetting.orgId, scope.orgId), eq(eventSetting.propertyId, scope.propertyId)));
  if (!row) {
    return DEFAULT_TERMS;
  }
  return { discountLimitBps: row.discountLimitBps, freeCancelDays: row.freeCancelDays, cancelFee: amountKind(row.cancelFeeKind, row.cancelFeeValue) };
}

export async function updateEventSettings(ctx: TenantContext, tx: DbExecutor, input: EventSettingsData, audit: Audit) {
  const before = await eventTermsOf(tx, ctx);
  const values = {
    discountLimitBps: percentBps(input.discountLimit)!,
    freeCancelDays: input.freeCancelDays,
    cancelFeeKind: input.cancelFee.kind,
    cancelFeeValue: storedAmount(ctx, input.cancelFee, 'cancelFee.value'),
  };
  await tx
    .insert(eventSetting)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, ...values })
    .onConflictDoUpdate({ target: eventSetting.propertyId, set: values });
  const show = (terms: { discountLimitBps: number; freeCancelDays: number; cancelFeeKind: string; cancelFeeValue: bigint | number }) => ({ ...terms, cancelFeeValue: String(terms.cancelFeeValue) });
  await audit({
    action: 'event.settings.update',
    entityType: 'property',
    entityId: ctx.propertyId,
    before: show({ discountLimitBps: before.discountLimitBps, freeCancelDays: before.freeCancelDays, cancelFeeKind: before.cancelFee.kind, cancelFeeValue: before.cancelFee.kind === 'percent' ? before.cancelFee.bps : before.cancelFee.minor }),
    after: show(values),
  });
  return { propertyId: ctx.propertyId };
}
