import type { ActionResult } from './action';
import type { AuditEntry, GuestActor } from './audit';
import type { DbExecutor } from './tx';
import { and, eq } from 'drizzle-orm';
import { unstable_rethrow } from 'next/navigation';
import * as z from 'zod';
import { idempotencyKey } from '@/models/Schema';
import { toFailure } from './action';
import { recordGuestAudit } from './audit';
import { withTenant } from './db';
import { DomainError, withRetry } from './errors';
import { assertOrgActive } from './suspension';
import 'server-only';

// Mutations from a public page with no account (ADR-026): a hotel guest ordering from a room QR code.
// The same contract as action(), minus Clerk and permissions:
//   resolve (token → tenant, stay, verified session, rate limit) → Zod → idempotency
//   → handler in withTenant(tx) with audit as `guest` → ActionResult.
// The feature supplies `resolve`, so the kernel knows nothing about rooms or menus.

/** Who a guest call acts as: the stay, as `guest:<reservation id>`. Never has a role; `can()` doesn't apply. */
export type GuestContext = GuestActor & {
  scope: 'guest';
  reservationId: string;
  roomId: string;
  /** The property's business date and currency when the call was resolved. */
  businessDate: string;
  currency: string;
};

/** What the guest's browser sends: the room token from the URL, the input, and a key per submission. */
export type GuestCall = { token: string; input: unknown; idempotencyKey?: string };

type GuestActionDefinition<I extends z.ZodType> = {
  /** Stable name, e.g. `kitchen_order.guest_place`. Used for idempotency binding and logs. */
  name: string;
  input: I;
  idempotent?: boolean;
  /** Turns the call into a context or throws: unknown token, no stay, not verified, rate limited. */
  resolve: (call: GuestCall) => Promise<GuestContext>;
};

type GuestHandler<I extends z.ZodType, T> = (args: {
  ctx: GuestContext;
  tx: DbExecutor;
  input: z.output<I>;
  /** Records an audit_log row with actor `guest` in this transaction. Every guest action must call it. */
  audit: (entry: AuditEntry) => Promise<void>;
}) => Promise<T>;

class IdempotentReplay extends Error {}

async function storedResult(ctx: GuestContext, name: string, key: string) {
  const [row] = await withTenant(ctx, tx => tx
    .select({ userId: idempotencyKey.userId, action: idempotencyKey.action, response: idempotencyKey.response })
    .from(idempotencyKey)
    .where(and(eq(idempotencyKey.orgId, ctx.orgId), eq(idempotencyKey.key, key))));
  if (!row) {
    return { found: false } as const;
  }
  if (row.userId !== ctx.userId || row.action !== name) {
    throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'This request was already used for something else. Reload and try again.');
  }
  return { found: true, data: row.response } as const;
}

export function guestAction<I extends z.ZodType, T>(
  definition: GuestActionDefinition<I>,
  handler: GuestHandler<I, T>,
): (call: GuestCall) => Promise<ActionResult<T>> {
  return async (call) => {
    let ctx: GuestContext | undefined;
    try {
      if (typeof call?.token !== 'string') {
        throw new DomainError('VALIDATION_ERROR', 'Missing room code.');
      }
      ctx = await definition.resolve(call);

      const parsed = definition.input.safeParse(call.input);
      if (!parsed.success) {
        const { fieldErrors } = z.flattenError(parsed.error);
        throw new DomainError('VALIDATION_ERROR', 'Some fields need attention.', { fieldErrors: fieldErrors as Record<string, string[]> });
      }

      let key: string | undefined;
      if (definition.idempotent) {
        const parsedKey = z.uuid().safeParse(call.idempotencyKey);
        if (!parsedKey.success) {
          throw new DomainError('VALIDATION_ERROR', 'Missing or invalid idempotency key.');
        }
        key = parsedKey.data;
        const stored = await storedResult(ctx, definition.name, key);
        if (stored.found) {
          return { ok: true, data: stored.data as T };
        }
      }

      const resolved = ctx;
      const data = await withRetry(() => withTenant(resolved, async (tx) => {
        // A suspended group takes no orders either, as action() refuses its staff (ARCHITECTURE §8.4)
        await assertOrgActive(tx, resolved.orgId);
        let audited = 0;
        const audit = async (entry: AuditEntry) => {
          audited++;
          await recordGuestAudit(tx, resolved, entry);
        };
        const result = await handler({ ctx: resolved, tx, input: parsed.data, audit });
        if (audited === 0) {
          throw new Error(`Guest action ${definition.name} finished without an audit entry`);
        }
        if (!key) {
          return result;
        }
        const json = JSON.parse(JSON.stringify(result ?? null));
        const inserted = await tx
          .insert(idempotencyKey)
          .values({ orgId: resolved.orgId, key, userId: resolved.userId, action: definition.name, response: json })
          .onConflictDoNothing()
          .returning({ key: idempotencyKey.key });
        if (inserted.length === 0) {
          throw new IdempotentReplay();
        }
        return json as T;
      }));
      return { ok: true, data };
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof IdempotentReplay && ctx && call.idempotencyKey) {
        const stored = await storedResult(ctx, definition.name, call.idempotencyKey);
        if (stored.found) {
          return { ok: true, data: stored.data as T };
        }
      }
      return toFailure(error, definition.name, ctx?.requestId);
    }
  };
}
