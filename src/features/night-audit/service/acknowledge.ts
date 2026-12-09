import type { AcknowledgeData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { businessDayStatus } from '@/features/tenancy';
import { DomainError } from '@/server/errors';
import { nightAuditAck } from '../schema';
import { loadPrechecks } from './prechecks';
import 'server-only';

type Audit = (entry: AuditEntry) => Promise<void>;

/**
 * Acknowledges pre-check items for today's business date (FR-14.1). Only items the check lists right now
 * (a resolved one is gone), and only while the day is open. Acknowledging twice is harmless.
 */
export async function acknowledge(ctx: TenantContext, tx: DbExecutor, input: AcknowledgeData, audit: Audit) {
  const status = await businessDayStatus(tx, ctx, ctx.businessDate);
  if (status !== 'open') {
    throw new DomainError('CONFLICT', 'The business day isn\'t open: its audit has started.', { fieldErrors: { businessDate: [status ?? 'missing'] } });
  }
  const listed = new Set((await loadPrechecks(tx, ctx, ctx.businessDate))[input.check].map(item => item.id));
  const ids = [...new Set(input.itemIds)];
  if (ids.some(id => !listed.has(id))) {
    throw new DomainError('CONFLICT', 'Some of these items were resolved meanwhile.', { fieldErrors: { itemIds: ['stale'] } });
  }
  const added = await tx
    .insert(nightAuditAck)
    .values(ids.map(itemId => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, businessDate: ctx.businessDate, check: input.check, itemId, note: input.note, acknowledgedBy: ctx.userId })))
    .onConflictDoNothing()
    .returning({ itemId: nightAuditAck.itemId });
  await audit({ action: 'night_audit.acknowledge', entityType: 'business_day', entityId: ctx.businessDate, after: { check: input.check, items: added.map(a => a.itemId), note: input.note } });
  return { acknowledged: added.length };
}
