import type { CancellationPolicyInput, Restrictions } from './model';
import type { CancellationPolicy } from './policy';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm';
import { horizonEnd } from '@/features/inventory';
import { roomType } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { addDays } from '@/utils/BusinessDate';
import { toDecimalString } from '@/utils/money';
import { bpsToPercent, derivePrice, isRestricted, mergeRestrictions, storedDerivation } from './model';
import { ratePlan, ratePrice, rateRestriction } from './schema';
import 'server-only';

/** A stored policy as the editor shows it: fees as decimal strings, never bigint or basis points. */
function policyForEditor(policy: CancellationPolicy, currency: string): CancellationPolicyInput {
  if (policy.type === 'non_refundable') {
    return policy;
  }
  const { fee } = policy;
  return {
    type: 'free_until',
    before: policy.before,
    fee: fee.type === 'percent'
      ? { type: 'percent', percent: bpsToPercent(fee.bps) }
      : fee.type === 'amount'
        ? { type: 'amount', amount: toDecimalString(BigInt(fee.minor), currency) }
        : fee,
  };
}

/** Rate plans page: every plan of the property, inactive ones included, base plans before their children. */
export function getRatePlans(ctx: TenantContext) {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: ratePlan.id,
        code: ratePlan.code,
        name: ratePlan.name,
        parentId: ratePlan.parentId,
        derivation: ratePlan.derivation,
        derivationValue: ratePlan.derivationValue,
        mealPlan: ratePlan.mealPlan,
        cancellationPolicy: ratePlan.cancellationPolicy,
        taxInclusive: ratePlan.taxInclusive,
        bookableOnline: ratePlan.bookableOnline,
        isPrivate: ratePlan.isPrivate,
        sort: ratePlan.sort,
        isActive: ratePlan.isActive,
      })
      .from(ratePlan)
      .where(and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId)))
      .orderBy(asc(ratePlan.sort), asc(ratePlan.code));

    const plans = rows.map(({ derivationValue, cancellationPolicy, ...row }) => ({
      ...row,
      pricing: row.derivation === 'percent'
        ? { kind: 'percent' as const, parentId: row.parentId!, percent: bpsToPercent(Number.parseInt(derivationValue.toString(), 10)) }
        : row.derivation === 'amount'
          ? { kind: 'amount' as const, parentId: row.parentId!, amount: toDecimalString(derivationValue, ctx.currency) }
          : { kind: 'base' as const },
      cancellationPolicy: policyForEditor(cancellationPolicy, ctx.currency),
    }));

    // Each base plan, then the plans derived from it, so the list reads as a tree one level deep
    const ordered = plans.filter(plan => plan.parentId === null).flatMap(base => [base, ...plans.filter(plan => plan.parentId === base.id)]);
    return { plans: ordered, currency: ctx.currency };
  });
}

export type RatePlanRow = Awaited<ReturnType<typeof getRatePlans>>['plans'][number];

/** Nights the rate grid shows at once: two weeks, or a month on wide screens. */
export const GRID_WINDOWS = [14, 30] as const;

/** The last first night a full window can start on. */
export const latestRateGridStart = (businessDate: string, nights: number) => addDays(horizonEnd(businessDate), 1 - nights);

/** A requested first night (from the URL) clamped to the business date … the last full window. */
export function rateGridStart(requested: string | undefined, businessDate: string, nights: number): string {
  const latest = latestRateGridStart(businessDate, nights);
  if (!requested || !/^\d{4}-\d{2}-\d{2}$/.test(requested) || requested < businessDate) {
    return businessDate;
  }
  return requested > latest ? latest : requested;
}

export type RateCell = { price: string | null; extraAdult: string | null; extraChild: string | null; restrictions: Restrictions | null };

/**
 * Rate grid page: the property's active plans, and for the selected one (or the first base plan) each
 * active room type's price and restrictions per night. A derived plan's prices are computed from its
 * parent's (ADR-007); restrictions are merged from every row that applies to the plan and type.
 */
export function getRateGrid(ctx: TenantContext, request: { planId?: string; from: string; nights: number }) {
  return withTenant(ctx, async (tx) => {
    const own = and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId), eq(ratePlan.isActive, true));
    const plans = (await tx
      .select({
        id: ratePlan.id,
        code: ratePlan.code,
        name: ratePlan.name,
        parentId: ratePlan.parentId,
        derivation: ratePlan.derivation,
        derivationValue: ratePlan.derivationValue,
      })
      .from(ratePlan)
      .where(own)
      .orderBy(asc(ratePlan.sort), asc(ratePlan.code)))
      // A derived plan under an inactive parent can't be priced; it is reactivated only under an active one
      .filter((plan, _i, all) => {
        return plan.parentId === null || all.some(p => p.id === plan.parentId);
      });

    const nights = Array.from({ length: request.nights }, (_, i) => addDays(request.from, i));
    const last = nights.at(-1)!;
    const selected = plans.find(plan => plan.id === request.planId) ?? plans.find(plan => plan.parentId === null) ?? plans[0];

    const types = await tx
      .select({ id: roomType.id, code: roomType.code, name: roomType.name })
      .from(roomType)
      .where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId), eq(roomType.isActive, true)))
      .orderBy(asc(roomType.sort), asc(roomType.code));

    const summary = (plan: (typeof plans)[number]) => ({
      id: plan.id,
      code: plan.code,
      name: plan.name,
      parentCode: plan.parentId ? plans.find(p => p.id === plan.parentId)?.code ?? null : null,
      adjustment: plan.derivation === 'percent'
        ? { kind: 'percent' as const, value: bpsToPercent(Number.parseInt(plan.derivationValue.toString(), 10)) }
        : plan.derivation === 'amount' ? { kind: 'amount' as const, value: toDecimalString(plan.derivationValue, ctx.currency) } : null,
    });
    const base = { from: request.from, nights, horizonEnd: horizonEnd(ctx.businessDate), currency: ctx.currency, plans: plans.map(summary) };

    if (!selected || types.length === 0) {
      return { ...base, plan: selected ? summary(selected) : null, types: [] };
    }

    const source = selected.parentId ?? selected.id;
    const derivation = storedDerivation(selected.derivation, selected.derivationValue);

    const prices = await tx
      .select({
        roomTypeId: ratePrice.roomTypeId,
        night: ratePrice.stayDate,
        amount: ratePrice.amountMinor,
        extraAdult: ratePrice.extraAdultMinor,
        extraChild: ratePrice.extraChildMinor,
      })
      .from(ratePrice)
      .where(and(eq(ratePrice.orgId, ctx.orgId), eq(ratePrice.ratePlanId, source), gte(ratePrice.stayDate, request.from), lte(ratePrice.stayDate, last)));

    const restrictions = await tx
      .select({
        ratePlanId: rateRestriction.ratePlanId,
        roomTypeId: rateRestriction.roomTypeId,
        night: rateRestriction.stayDate,
        minLos: rateRestriction.minLos,
        maxLos: rateRestriction.maxLos,
        cta: rateRestriction.cta,
        ctd: rateRestriction.ctd,
        stopSell: rateRestriction.stopSell,
      })
      .from(rateRestriction)
      .where(and(
        eq(rateRestriction.orgId, ctx.orgId),
        eq(rateRestriction.propertyId, ctx.propertyId),
        or(isNull(rateRestriction.ratePlanId), eq(rateRestriction.ratePlanId, selected.id)),
        or(isNull(rateRestriction.roomTypeId), inArray(rateRestriction.roomTypeId, types.map(type => type.id))),
        gte(rateRestriction.stayDate, request.from),
        lte(rateRestriction.stayDate, last),
      ));

    const priceAt = new Map(prices.map(p => [`${p.roomTypeId}|${p.night}`, p]));
    const money = (value: bigint | null) => (value === null ? null : toDecimalString(value, ctx.currency));
    return {
      ...base,
      plan: summary(selected),
      types: types.map(type => ({
        ...type,
        nights: Object.fromEntries(nights.map((night): [string, RateCell] => {
          const row = priceAt.get(`${type.id}|${night}`);
          const merged = mergeRestrictions(restrictions.filter(r => r.night === night && (r.roomTypeId === null || r.roomTypeId === type.id)));
          return [night, {
            price: money(row ? derivePrice(row.amount, derivation) : null),
            extraAdult: money(row?.extraAdult ?? null),
            extraChild: money(row?.extraChild ?? null),
            restrictions: isRestricted(merged) ? merged : null,
          }];
        })),
      })),
    };
  });
}

export type RateGridData = Awaited<ReturnType<typeof getRateGrid>>;
