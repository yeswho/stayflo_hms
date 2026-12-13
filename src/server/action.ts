import type { AuditEntry } from './audit';
import type { ErrorCode } from './errors';
import type { Permission } from './rbac';
import type { OrgContext, TenantContext } from './tenant';
import type { DbExecutor } from './tx';
import * as Sentry from '@sentry/nextjs';
import { and, eq } from 'drizzle-orm';
import { unstable_rethrow } from 'next/navigation';
import * as z from 'zod';
import { logger } from '@/libs/Logger';
import { idempotencyKey } from '@/models/Schema';
import { recordAudit } from './audit';
import { withTenant } from './db';
import { DomainError, translatePgError, withRetry } from './errors';
import { can } from './rbac';
import { assertOrgActive } from './suspension';
import { requireOrgContext, requireTenant } from './tenant';
import 'server-only';

// The only way to build a mutation (ARCHITECTURE §3, ADR-021):
// auth → tenant → permission → Zod → idempotency → service in withTenant(tx) with audit → ActionResult.

export type ActionResult<T>
  = | { ok: true; data: T }
    | { ok: false; error: { code: ErrorCode; message: string; fieldErrors?: Record<string, string[]>; requestId?: string } };

type Scope = 'org' | 'property';
type ContextFor<S extends Scope> = S extends 'property' ? TenantContext : OrgContext;

/**
 * What the client sends. Property-scoped calls carry the slug from the URL (lookup key) and the
 * propertyId the page was rendered with (assertion only: a mismatch means the org changed in another tab).
 */
export type ActionCall<S extends Scope> = {
  input: unknown;
  /** Client-generated UUID per form submission. Required when the action is idempotent. */
  idempotencyKey?: string;
} & (S extends 'property' ? { propertySlug: string; propertyId: string } : unknown);

export type ActionDefinition<S extends Scope, I extends z.ZodType> = {
  /** Stable name, e.g. `property.rename`. Used for idempotency binding and logs. */
  name: string;
  scope: S;
  permission: Permission;
  input: I;
  /** Replays the stored result for a repeated idempotency key. The result must be JSON-serializable. */
  idempotent?: boolean;
};

export type ActionHandler<S extends Scope, I extends z.ZodType, T> = (args: {
  ctx: ContextFor<S>;
  tx: DbExecutor;
  input: z.output<I>;
  /** Records an audit_log row in this transaction. Every action must call it at least once. */
  audit: (entry: AuditEntry) => Promise<void>;
}) => Promise<T>;

const IdempotencyKeyInput = z.uuid();

/** Thrown inside the transaction when a concurrent request with the same key committed first. */
class IdempotentReplay extends Error {}

export function action<S extends Scope, I extends z.ZodType, T>(
  definition: ActionDefinition<S, I>,
  handler: ActionHandler<S, I, T>,
): (call: ActionCall<S>) => Promise<ActionResult<T>> {
  return async (call) => {
    let ctx: ContextFor<S> | undefined;

    try {
      ctx = await resolveContext(definition.scope, call);

      if (!can(ctx, definition.permission)) {
        await withTenant(ctx, tx => recordAudit(tx, ctx!, { action: definition.permission, outcome: 'denied', reason: definition.name }));
        throw new DomainError('FORBIDDEN', 'You do not have permission to do this.');
      }

      const parsed = definition.input.safeParse(call.input);
      if (!parsed.success) {
        const { fieldErrors } = z.flattenError(parsed.error);
        throw new DomainError('VALIDATION_ERROR', 'Some fields need attention.', {
          fieldErrors: fieldErrors as Record<string, string[]>,
        });
      }

      let key: string | undefined;
      if (definition.idempotent) {
        const parsedKey = IdempotencyKeyInput.safeParse(call.idempotencyKey);
        if (!parsedKey.success) {
          throw new DomainError('VALIDATION_ERROR', 'Missing or invalid idempotency key.');
        }
        key = parsedKey.data;
        const stored = await findStoredResult(ctx, definition.name, key);
        if (stored.found) {
          return { ok: true, data: stored.data as T };
        }
      }

      const resolvedCtx = ctx;
      const data = await withRetry(() => withTenant(resolvedCtx, async (tx) => {
        let auditCount = 0;
        const audit = async (entry: AuditEntry) => {
          auditCount++;
          await recordAudit(tx, resolvedCtx, entry);
        };

        // Inside the transaction, so a suspension that lands mid-request still stops the write
        await assertOrgActive(tx, resolvedCtx.orgId);

        const result = await handler({ ctx: resolvedCtx, tx, input: parsed.data, audit });

        if (auditCount === 0) {
          throw new Error(`Action ${definition.name} finished without an audit entry`);
        }
        if (!key) {
          return result;
        }

        // Replays return the stored JSON, so the first response is the same JSON round-trip.
        const json = JSON.parse(JSON.stringify(result ?? null));
        const inserted = await tx
          .insert(idempotencyKey)
          .values({ orgId: resolvedCtx.orgId, key, userId: resolvedCtx.userId, action: definition.name, response: json })
          .onConflictDoNothing()
          .returning({ key: idempotencyKey.key });
        if (inserted.length === 0) {
          throw new IdempotentReplay();
        }
        return json as T;
      }));

      return { ok: true, data };
    } catch (error) {
      unstable_rethrow(error); // let Next's redirect() and notFound() through

      if (error instanceof IdempotentReplay && ctx && call.idempotencyKey) {
        const stored = await findStoredResult(ctx, definition.name, call.idempotencyKey);
        if (stored.found) {
          return { ok: true, data: stored.data as T };
        }
      }

      return toFailure(error, definition.name, ctx?.requestId);
    }
  };
}

async function resolveContext<S extends Scope>(scope: S, call: ActionCall<S>): Promise<ContextFor<S>> {
  if (scope === 'org') {
    return await requireOrgContext() as ContextFor<S>;
  }

  const { propertySlug, propertyId } = call as ActionCall<'property'>;
  if (typeof propertySlug !== 'string' || typeof propertyId !== 'string') {
    throw new DomainError('VALIDATION_ERROR', 'Missing property.');
  }

  const ctx = await requireTenant(propertySlug);
  if (ctx.propertyId !== propertyId) {
    throw new DomainError('TENANT_CHANGED', 'Your organization or property changed in another tab. Reload the page.');
  }
  return ctx as ContextFor<S>;
}

async function findStoredResult(ctx: OrgContext | TenantContext, actionName: string, key: string) {
  const [row] = await withTenant(ctx, tx => tx
    .select({ userId: idempotencyKey.userId, action: idempotencyKey.action, response: idempotencyKey.response })
    .from(idempotencyKey)
    .where(and(eq(idempotencyKey.orgId, ctx.orgId), eq(idempotencyKey.key, key))));

  if (!row) {
    return { found: false } as const;
  }
  if (row.userId !== ctx.userId || row.action !== actionName) {
    throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'This request was already used for something else. Reload and try again.');
  }
  return { found: true, data: row.response } as const;
}

export function toFailure(error: unknown, actionName: string, requestId: string | undefined): ActionResult<never> {
  const known = error instanceof DomainError ? error : translatePgError(error);
  if (known) {
    return {
      ok: false,
      error: { code: known.code, message: known.message, ...(known.fieldErrors && { fieldErrors: known.fieldErrors }), requestId },
    };
  }

  logger.error('Action {action} failed: {reason}', {
    action: actionName,
    requestId,
    reason: error instanceof Error ? error.message : String(error),
  });
  Sentry.captureException(error, { tags: { action: actionName, requestId } });

  return {
    ok: false,
    error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.', requestId },
  };
}
