import type { ActionResult } from './action';
import type { AuditEntry, PartnerActor } from './audit';
import type { PartnerMembership } from './partnerAccess';
import type { DbExecutor } from './tx';
import { auth, currentUser } from '@clerk/nextjs/server';
import { and, eq } from 'drizzle-orm';
import { unstable_rethrow } from 'next/navigation';
import { cache } from 'react';
import * as z from 'zod';
import { idempotencyKey } from '@/models/Schema';
import { toFailure } from './action';
import { recordPartnerAudit } from './audit';
import { withAnonymous, withTenant } from './db';
import { DomainError, withRetry } from './errors';
import { claimInvitesIn, membershipsIn } from './partnerAccess';
import { assertOrgActive } from './suspension';
import 'server-only';

// Mutations from the partner portal (Unit 12.2, ADR-038): a travel agency or company booking for its own
// account. Its people sign in with Clerk but never join the hotel group's organization, so the tenant comes
// from their membership, found through a SECURITY DEFINER lookup on the signed-in user, and the portal's
// URL (the membership id). The contract is action()'s, minus roles:
//   Clerk user → membership → Zod → idempotency → handler in withTenant({ org, partner account }) with the
//   partner_scope policies on → audit as `partner` → ActionResult.

/** A partner call's context: the actor, plus what the portal shows about whose portal it is. */
export type PartnerContext = PartnerActor & { scope: 'partner'; accountName: string; accountKind: PartnerMembership['accountKind']; propertyName: string };

/** What the portal's browser sends: the membership from the URL, the input, and a key per submission. */
export type PartnerCall = { memberId: string; input: unknown; idempotencyKey?: string };

type PartnerActionDefinition<I extends z.ZodType> = {
  /** Stable name, e.g. `partner.book`. Used for idempotency binding and logs. */
  name: string;
  input: I;
  idempotent?: boolean;
};

type PartnerHandler<I extends z.ZodType, T> = (args: {
  ctx: PartnerContext;
  tx: DbExecutor;
  input: z.output<I>;
  /** Records an audit_log row with actor `partner` in this transaction. Every partner action must call it. */
  audit: (entry: AuditEntry) => Promise<void>;
}) => Promise<T>;

/**
 * The signed-in user's portals, after claiming any invitation sent to an address Clerk has verified for
 * them. Null when nobody is signed in. Once per request.
 */
export const partnerPortals = cache(async (): Promise<{ userId: string; portals: PartnerMembership[] } | null> => {
  const { userId } = await auth();
  if (!userId) {
    return null;
  }
  const user = await currentUser();
  const verified = (user?.emailAddresses ?? []).filter(e => e.verification?.status === 'verified').map(e => e.emailAddress);
  const portals = await withAnonymous(async (tx) => {
    await claimInvitesIn(tx, userId, verified);
    return membershipsIn(tx, userId);
  });
  return { userId, portals };
});

/** The portal for this membership id, as the signed-in user: UNAUTHENTICATED, or NOT_FOUND when not theirs. */
export async function requirePartner(memberId: string): Promise<PartnerContext> {
  const { userId } = await auth();
  if (!userId) {
    throw new DomainError('UNAUTHENTICATED', 'Sign in to use the partner portal.');
  }
  const parsed = z.uuid().safeParse(memberId);
  const portals = parsed.success ? await withAnonymous(tx => membershipsIn(tx, userId)) : [];
  const portal = portals.find(p => p.memberId === memberId);
  if (!portal) {
    throw new DomainError('NOT_FOUND', 'This portal isn\'t yours, or your access has ended.');
  }
  return {
    scope: 'partner',
    orgId: portal.orgId,
    propertyId: portal.propertyId,
    partnerAccountId: portal.companyAccountId,
    memberId: portal.memberId,
    userId,
    requestId: crypto.randomUUID(),
    accountName: portal.accountName,
    accountKind: portal.accountKind,
    propertyName: portal.propertyName,
  };
}

class IdempotentReplay extends Error {}

async function storedResult(ctx: PartnerContext, name: string, key: string) {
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

export function partnerAction<I extends z.ZodType, T>(
  definition: PartnerActionDefinition<I>,
  handler: PartnerHandler<I, T>,
): (call: PartnerCall) => Promise<ActionResult<T>> {
  return async (call) => {
    let ctx: PartnerContext | undefined;
    try {
      if (typeof call?.memberId !== 'string') {
        throw new DomainError('VALIDATION_ERROR', 'Missing portal.');
      }
      ctx = await requirePartner(call.memberId);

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
        // A suspended group takes no bookings either (ARCHITECTURE §8.4)
        await assertOrgActive(tx, resolved.orgId);
        let audited = 0;
        const audit = async (entry: AuditEntry) => {
          audited++;
          await recordPartnerAudit(tx, resolved, entry);
        };
        const result = await handler({ ctx: resolved, tx, input: parsed.data, audit });
        if (audited === 0) {
          throw new Error(`Partner action ${definition.name} finished without an audit entry`);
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
