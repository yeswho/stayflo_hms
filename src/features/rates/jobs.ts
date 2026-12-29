import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { eq } from 'drizzle-orm';
import { recordSystemAudit } from '@/server/audit';
import { emit } from '@/server/outbox';
import { systemContext } from '@/server/systemContext';
import { pricingRule } from './schema';
import { repriceIn } from './service/pricing';

/**
 * `pricing.sweep` (platform, hourly; Unit 12.3): a `pricing.evaluate` for every property with an active
 * pricing rule, deduplicated per property and hour.
 */
export const pricingSweep: JobHandler<TopicPayload<'pricing.sweep'>> = async ({ tx }) => {
  const properties = await tx
    .selectDistinct({ orgId: pricingRule.orgId, propertyId: pricingRule.propertyId })
    .from(pricingRule)
    .where(eq(pricingRule.isActive, true));
  const hour = new Date().toISOString().slice(0, 13);
  for (const row of properties) {
    await emit(tx, 'pricing.evaluate', { propertyId: row.propertyId }, { orgId: row.orgId, dedupeKey: `evaluate:${row.propertyId}:${hour}` });
  }
  return { properties: properties.length };
};

/**
 * `pricing.evaluate` (tenant): reprices the property's base plans from their rules, audited as the system.
 * Prices are computed from the base each time, so a repeated run changes nothing.
 */
export const pricingEvaluate: JobHandler<TopicPayload<'pricing.evaluate'>> = async ({ tx, orgId, payload }) => {
  const scope = { orgId: orgId!, propertyId: payload.propertyId };
  const ctx = await systemContext(tx, scope);
  const repriced = await repriceIn(ctx, tx, entry => recordSystemAudit(tx, scope, entry), 'pricing.evaluate');
  return { repriced };
};
