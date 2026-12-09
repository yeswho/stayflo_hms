import type { AddRoutingRuleData, RemoveRoutingRuleData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { chargeCode, reservation } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { folio, routingRule } from '../schema';
import 'server-only';

// Routing (FR-10.3, ADR-011, Unit 4.3): a reservation's rules send its charges from window 1 to another
// window. The most specific rule in force on the business date wins: charge code, then category, then all.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

/**
 * Where a charge aimed at `window` lands. Only charges aimed at a reservation's window 1 (the guest's
 * default) are routed; a charge posted to another window on purpose stays there. A rule whose window is
 * no longer open is passed over.
 */
export async function routeCharge(
  tx: DbExecutor,
  scope: Scope,
  window: { id: string; reservationId: string | null; windowNo: number },
  charge: { chargeCodeId: string; businessDate: string },
): Promise<{ folioId: string; routed: boolean }> {
  if (!window.reservationId || window.windowNo !== 1) {
    return { folioId: window.id, routed: false };
  }
  const [code] = await tx.select({ category: chargeCode.category }).from(chargeCode).where(and(eq(chargeCode.orgId, scope.orgId), eq(chargeCode.id, charge.chargeCodeId)));
  const rules = await tx
    .select({ target: routingRule.targetFolioId, code: routingRule.matchChargeCodeId, category: routingRule.matchCategory, status: folio.status })
    .from(routingRule)
    .innerJoin(folio, eq(folio.id, routingRule.targetFolioId))
    .where(and(
      eq(routingRule.orgId, scope.orgId),
      eq(routingRule.reservationId, window.reservationId),
      sql`daterange(${routingRule.validFrom}, ${routingRule.validTo}, '[)') @> ${charge.businessDate}::date`,
      or(
        eq(routingRule.matchChargeCodeId, charge.chargeCodeId),
        and(isNull(routingRule.matchChargeCodeId), code ? eq(routingRule.matchCategory, code.category) : sql`false`),
        and(isNull(routingRule.matchChargeCodeId), isNull(routingRule.matchCategory)),
      ),
    ));
  const rank = (r: (typeof rules)[number]) => (r.code ? 0 : r.category ? 1 : 2);
  const best = rules.filter(r => r.status === 'open').sort((a, b) => rank(a) - rank(b))[0];
  return best ? { folioId: best.target, routed: true } : { folioId: window.id, routed: false };
}

export async function addRoutingRule(ctx: TenantContext, tx: DbExecutor, input: AddRoutingRuleData, audit: Audit) {
  const [booking] = await tx
    .select({ id: reservation.id, status: reservation.status })
    .from(reservation)
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, input.reservationId)))
    .for('update');
  if (!booking) {
    throw new DomainError('NOT_FOUND', 'This reservation does not exist at this property.');
  }
  const [target] = await tx
    .select({ windowNo: folio.windowNo, status: folio.status })
    .from(folio)
    .where(and(eq(folio.orgId, ctx.orgId), eq(folio.propertyId, ctx.propertyId), eq(folio.reservationId, input.reservationId), eq(folio.id, input.targetFolioId)));
  if (!target) {
    throw new DomainError('VALIDATION_ERROR', 'Route to a window of this reservation.', { fieldErrors: { targetFolioId: ['not_found'] } });
  }
  if (target.windowNo === 1) {
    throw new DomainError('VALIDATION_ERROR', 'Window 1 is where charges go anyway; route to another window.', { fieldErrors: { targetFolioId: ['window_1'] } });
  }
  if (target.status !== 'open') {
    throw new DomainError('VALIDATION_ERROR', 'That window is no longer open.', { fieldErrors: { targetFolioId: ['closed'] } });
  }
  const matchChargeCodeId = input.match.kind === 'code' ? input.match.chargeCodeId : null;
  const matchCategory = input.match.kind === 'category' ? input.match.category : null;
  if (matchChargeCodeId) {
    const [code] = await tx.select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.orgId, ctx.orgId), eq(chargeCode.propertyId, ctx.propertyId), eq(chargeCode.id, matchChargeCodeId)));
    if (!code) {
      throw new DomainError('VALIDATION_ERROR', 'That charge code does not exist at this property.', { fieldErrors: { 'match.chargeCodeId': ['not_found'] } });
    }
  }
  // The same match can't be routed twice on one day (the database also refuses it)
  const [overlap] = await tx
    .select({ id: routingRule.id })
    .from(routingRule)
    .where(and(
      eq(routingRule.reservationId, input.reservationId),
      matchChargeCodeId ? eq(routingRule.matchChargeCodeId, matchChargeCodeId) : isNull(routingRule.matchChargeCodeId),
      matchCategory ? eq(routingRule.matchCategory, matchCategory) : isNull(routingRule.matchCategory),
      sql`daterange(${routingRule.validFrom}, ${routingRule.validTo}, '[)') && daterange(${input.validFrom}::date, ${input.validTo}::date, '[)')`,
    ));
  if (overlap) {
    throw new DomainError('CONFLICT', 'These charges are already routed for some of those days.', { fieldErrors: { match: ['overlap'] } });
  }
  const [created] = await tx
    .insert(routingRule)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, reservationId: input.reservationId, matchCategory, matchChargeCodeId, targetFolioId: input.targetFolioId, validFrom: input.validFrom, validTo: input.validTo, createdBy: ctx.userId })
    .returning({ id: routingRule.id });
  await audit({ action: 'folio.routing_add', entityType: 'reservation', entityId: input.reservationId, after: { id: created!.id, ...input, targetWindow: target.windowNo } });
  return { id: created!.id };
}

export async function removeRoutingRule(ctx: TenantContext, tx: DbExecutor, input: RemoveRoutingRuleData, audit: Audit) {
  const [removed] = await tx
    .delete(routingRule)
    .where(and(eq(routingRule.orgId, ctx.orgId), eq(routingRule.propertyId, ctx.propertyId), eq(routingRule.id, input.id)))
    .returning();
  if (!removed) {
    throw new DomainError('NOT_FOUND', 'This routing rule does not exist.');
  }
  await audit({ action: 'folio.routing_remove', entityType: 'reservation', entityId: removed.reservationId, before: { ...removed, createdAt: removed.createdAt.toISOString() } });
  return { id: removed.id };
}
