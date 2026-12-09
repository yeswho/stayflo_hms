import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { and, eq } from 'drizzle-orm';
import { property } from '@/models/Schema';
import { emit } from '@/server/outbox';
import { ensureHorizon } from './service/inventory';
import 'server-only';

// Background jobs of the inventory feature (registered in src/workers/registry.ts).

/**
 * `inventory.materialize` (tenant job): tops up the property's inventory to the horizon from its current
 * business date. Idempotent, so a repeated delivery creates nothing.
 */
export const materializeProperty: JobHandler<TopicPayload<'inventory.materialize'>> = async ({ tx, orgId, payload }) => {
  const [row] = await tx
    .select({ businessDate: property.currentBusinessDate, isActive: property.isActive })
    .from(property)
    .where(and(eq(property.orgId, orgId!), eq(property.id, payload.propertyId)));
  if (!row?.isActive) {
    return { skipped: row ? 'inactive' : 'missing' };
  }
  const created = await ensureHorizon(tx, { orgId: orgId!, propertyId: payload.propertyId, businessDate: row.businessDate });
  return { created, from: row.businessDate };
};

/**
 * `inventory.materialize_all` (platform job, run daily by the worker's scheduler): queues one
 * `inventory.materialize` per active property, each under its own org. It only reads property ids and
 * writes outbox rows; the inventory itself is written by the tenant jobs, under RLS.
 */
export const materializeAll: JobHandler<TopicPayload<'inventory.materialize_all'>> = async ({ tx }) => {
  const properties = await tx
    .select({ orgId: property.orgId, id: property.id, businessDate: property.currentBusinessDate })
    .from(property)
    .where(eq(property.isActive, true));
  for (const p of properties) {
    // One job per property and business date, however often the scheduler fires
    await emit(tx, 'inventory.materialize', { propertyId: p.id }, { orgId: p.orgId, dedupeKey: `${p.id}:${p.businessDate}` });
  }
  return { properties: properties.length };
};
