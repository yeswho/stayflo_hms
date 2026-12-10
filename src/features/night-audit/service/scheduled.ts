import type { DbExecutor } from '@/server/db';
import { and, eq, isNotNull } from 'drizzle-orm';
import { businessDay, property } from '@/models/Schema';
import { recordSystemAudit } from '@/server/audit';
import { emit } from '@/server/outbox';
import { isAuditDue } from '../schedule';
import { nightAuditAck } from '../schema';
import { loadPrechecks, PRECHECK_NAMES } from './prechecks';
import { propertyContext, startNightAudit } from './run';
import 'server-only';

// Scheduled night audit (FR-14.3, ADR-018, Unit 4.11). A platform tick each minute finds properties whose
// `night_audit_time` has passed for their open business date and queues one start per property and date
// (outbox dedupe). The start acknowledges what's still open, counted on the run, then runs as `system`.

type Scope = { orgId: string; propertyId: string };

/** `night_audit.tick` (platform): queues the properties due now. */
export async function queueDueAudits(tx: DbExecutor, now: Date) {
  const rows = await tx
    .select({ orgId: property.orgId, propertyId: property.id, businessDate: property.currentBusinessDate, time: property.nightAuditTime, timezone: property.timezone })
    .from(property)
    .innerJoin(businessDay, and(eq(businessDay.propertyId, property.id), eq(businessDay.businessDate, property.currentBusinessDate)))
    .where(and(eq(property.isActive, true), isNotNull(property.nightAuditTime), eq(businessDay.status, 'open')));
  const due = rows.filter(row => isAuditDue(now, row.businessDate, row.time!, row.timezone));
  for (const row of due) {
    await emit(tx, 'night_audit.scheduled', { propertyId: row.propertyId, businessDate: row.businessDate }, { orgId: row.orgId, dedupeKey: `${row.propertyId}:${row.businessDate}` });
  }
  return { due: due.length };
}

const AUTO_NOTE = 'Auto-acknowledged by the scheduled audit';

/** `night_audit.scheduled` (tenant): acknowledges the open pre-check items and starts the audit as `system`. */
export async function startScheduledAudit(tx: DbExecutor, scope: Scope, businessDate: string) {
  const [prop] = await tx.select({ businessDate: property.currentBusinessDate }).from(property).where(and(eq(property.orgId, scope.orgId), eq(property.id, scope.propertyId)));
  const [day] = await tx
    .select({ status: businessDay.status })
    .from(businessDay)
    .where(and(eq(businessDay.propertyId, scope.propertyId), eq(businessDay.businessDate, businessDate)))
    .for('update');
  // Someone ran it by hand meanwhile, or the date moved on
  if (prop?.businessDate !== businessDate || day?.status !== 'open') {
    return { skipped: day?.status ?? 'missing', businessDate };
  }
  const ctx = await propertyContext(tx, scope, businessDate, 'system');
  const checks = await loadPrechecks(tx, scope, businessDate);
  const open = PRECHECK_NAMES.flatMap(check => checks[check].filter(item => !item.acknowledged).map(item => ({ check, itemId: item.id })));
  if (open.length > 0) {
    await tx.insert(nightAuditAck).values(open.map(item => ({ ...scope, businessDate, ...item, note: AUTO_NOTE, acknowledgedBy: 'system' }))).onConflictDoNothing();
  }
  const audit = (entry: Parameters<typeof recordSystemAudit>[2]) => recordSystemAudit(tx, scope, entry);
  if (open.length > 0) {
    await audit({ action: 'night_audit.acknowledge', entityType: 'property', entityId: scope.propertyId, after: { businessDate, items: open.length, auto: true }, reason: AUTO_NOTE });
  }
  const started = await startNightAudit(ctx, tx, audit, { trigger: 'scheduled', autoAcknowledged: open.length });
  return { ...started, businessDate, autoAcknowledged: open.length };
}
