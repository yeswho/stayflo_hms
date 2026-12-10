import type { AnyContext } from './tenant';
import type { DbExecutor } from './tx';
import { auditLog } from '@/models/Schema';
import 'server-only';

export type AuditEntry = {
  /** What happened, e.g. `property.rename`. For denied attempts, the permission that was refused. */
  action: string;
  outcome?: 'succeeded' | 'denied';
  /** The property an org-scoped action affected (e.g. creating one). Property-scoped actions use the context's. */
  propertyId?: string;
  entityType?: string;
  entityId?: string;
  /** JSON-serializable snapshots. Money is bigint: convert it to a string before auditing. */
  before?: unknown;
  after?: unknown;
  reason?: string;
};

/** Appends one audit_log row in `tx`, so it commits or rolls back with the change it describes. */
export async function recordAudit(tx: DbExecutor, ctx: AnyContext, entry: AuditEntry): Promise<void> {
  await tx.insert(auditLog).values({
    orgId: ctx.orgId,
    propertyId: ctx.scope === 'property' ? ctx.propertyId : (entry.propertyId ?? null),
    actorUserId: ctx.userId,
    actorType: ctx.impersonatorUserId ? 'support' : 'user',
    impersonatorUserId: ctx.impersonatorUserId,
    action: entry.action,
    outcome: entry.outcome ?? 'succeeded',
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    reason: entry.reason ?? null,
    requestId: ctx.requestId,
  });
}

/**
 * Appends an audit row for work no user did directly: a gateway callback or a background job
 * (actor `system`). Same transaction rule as recordAudit.
 */
export async function recordSystemAudit(tx: DbExecutor, scope: { orgId: string; propertyId: string }, entry: AuditEntry): Promise<void> {
  await tx.insert(auditLog).values({
    orgId: scope.orgId,
    propertyId: scope.propertyId,
    actorUserId: 'system',
    actorType: 'system',
    impersonatorUserId: null,
    action: entry.action,
    outcome: entry.outcome ?? 'succeeded',
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    reason: entry.reason ?? null,
    requestId: crypto.randomUUID(),
  });
}

/** Who a guest action runs as (ADR-026): the stay, never a person's account. */
export type GuestActor = { orgId: string; propertyId: string; userId: string; requestId: string };

/** Appends an audit row for a hotel guest acting through a room QR code (actor `guest`, `guest:<reservation>`). */
export async function recordGuestAudit(tx: DbExecutor, actor: GuestActor, entry: AuditEntry): Promise<void> {
  await tx.insert(auditLog).values({
    orgId: actor.orgId,
    propertyId: actor.propertyId,
    actorUserId: actor.userId,
    actorType: 'guest',
    impersonatorUserId: null,
    action: entry.action,
    outcome: entry.outcome ?? 'succeeded',
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    reason: entry.reason ?? null,
    requestId: actor.requestId,
  });
}
