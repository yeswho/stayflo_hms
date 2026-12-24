import type { ActionResult } from './action';
import type { AuditEntry } from './audit';
import type { DbExecutor } from './tx';
import { auth, currentUser } from '@clerk/nextjs/server';
import { notFound, unstable_rethrow } from 'next/navigation';
import { cache } from 'react';
import * as z from 'zod';
import { auditLog } from '@/models/Schema';
import { toFailure } from './action';
import { withSystem } from './db';
import { DomainError } from './errors';
import 'server-only';

// The platform kernel for StayFlo staff under /admin (ARCHITECTURE §3.1, ADR-020): who may enter, what each
// platform role may do (PRD §3, "Platform roles"), and the action factory for platform writes.

const PLATFORM_ROLES = ['support', 'superadmin'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

/** Platform permissions (PRD §3, platform roles). `support` reads; `superadmin` also changes things. */
const PLATFORM_PERMISSIONS = {
  'platform.queue.read': ['support', 'superadmin'],
  'platform.queue.manage': ['superadmin'],
  'platform.tenant.read': ['support', 'superadmin'],
  'platform.tenant.manage': ['superadmin'],
  /** Sign in as a hotel user through Clerk, with a reason (FR-17.4, ADR-020). */
  'platform.tenant.impersonate': ['support', 'superadmin'],
  'platform.audit.read': ['support', 'superadmin'],
  'platform.settings.read': ['support', 'superadmin'],
  'platform.settings.manage': ['superadmin'],
} as const satisfies Record<string, readonly PlatformRole[]>;
export type PlatformPermission = keyof typeof PLATFORM_PERMISSIONS;

export type PlatformContext = {
  scope: 'platform';
  userId: string;
  platformRole: PlatformRole;
  requestId: string;
};

/** The platform roles that hold a permission (the action catalog on /admin). */
export function platformRolesWith(permission: string): PlatformRole[] {
  return [...((PLATFORM_PERMISSIONS as Record<string, readonly PlatformRole[]>)[permission] ?? [])];
}

export function platformCan(ctx: PlatformContext, permission: PlatformPermission): boolean {
  return (PLATFORM_PERMISSIONS[permission] as readonly PlatformRole[]).includes(ctx.platformRole);
}

function isPlatformRole(value: unknown): value is PlatformRole {
  return typeof value === 'string' && (PLATFORM_ROLES as readonly string[]).includes(value);
}

/**
 * The signed-in StayFlo staff member, or null. The role is Clerk `publicMetadata.platformRole`, which only the
 * Clerk dashboard or the backend API can set. An impersonated session is never a platform session, so support
 * can't reach /admin while acting as a hotel user.
 */
const resolvePlatform = cache(async (): Promise<PlatformContext | null> => {
  const session = await auth();
  if (!session.userId || session.actor) {
    return null;
  }
  const user = await currentUser();
  const role = user?.publicMetadata?.platformRole;
  if (!user || !isPlatformRole(role)) {
    return null;
  }
  return { scope: 'platform', userId: user.id, platformRole: role, requestId: crypto.randomUUID() };
});

/** For /admin pages and layouts: anyone without a platform role gets a 404, so the area doesn't reveal itself. */
export async function requirePlatform(permission: PlatformPermission = 'platform.queue.read'): Promise<PlatformContext> {
  const ctx = await resolvePlatform();
  if (!ctx || !platformCan(ctx, permission)) {
    notFound();
  }
  return ctx;
}

/**
 * A system transaction (RLS bypassed) for platform reads and writes. It takes the platform context only to
 * prove the caller passed `requirePlatform()` or `platformAction()`.
 */
export function withPlatform<T>(_ctx: PlatformContext, fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return withSystem(fn);
}

async function recordPlatformAudit(tx: DbExecutor, ctx: PlatformContext, entry: AuditEntry): Promise<void> {
  await tx.insert(auditLog).values({
    orgId: null,
    propertyId: null,
    actorUserId: ctx.userId,
    actorType: 'support',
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

type PlatformActionDefinition<I extends z.ZodType, P> = {
  name: string;
  permission: PlatformPermission;
  input: I;
  /**
   * Network work done after the permission and input checks but before the transaction opens (a Clerk read),
   * so no database transaction waits on it. Its result reaches the handler as `prepared`.
   */
  prepare?: (input: z.output<I>) => Promise<P>;
};
type PlatformActionHandler<I extends z.ZodType, T, P> = (args: {
  ctx: PlatformContext;
  tx: DbExecutor;
  input: z.output<I>;
  prepared: P;
  /** Records a platform audit_log row (org null, actor `support`) in this transaction. Call it at least once. */
  audit: (entry: AuditEntry) => Promise<void>;
}) => Promise<T>;

/**
 * `action()` for /admin (ARCHITECTURE §3, scope `platform`): platform session → permission → Zod → handler in a
 * system transaction with audit → ActionResult. A caller without a platform role gets FORBIDDEN (nothing is
 * audited: there is no tenant or platform actor to record); a platform user without the permission is audited
 * as denied.
 */
export function platformAction<I extends z.ZodType, T, P = undefined>(
  definition: PlatformActionDefinition<I, P>,
  handler: PlatformActionHandler<I, T, P>,
): (call: { input: unknown }) => Promise<ActionResult<T>> {
  return async (call) => {
    let ctx: PlatformContext | null = null;
    try {
      ctx = await resolvePlatform();
      if (!ctx) {
        throw new DomainError('FORBIDDEN', 'You do not have permission to do this.');
      }
      const platform = ctx;
      if (!platformCan(platform, definition.permission)) {
        await withSystem(tx => recordPlatformAudit(tx, platform, { action: definition.permission, outcome: 'denied', reason: definition.name }));
        throw new DomainError('FORBIDDEN', 'You do not have permission to do this.');
      }

      const parsed = definition.input.safeParse(call.input);
      if (!parsed.success) {
        const { fieldErrors } = z.flattenError(parsed.error);
        throw new DomainError('VALIDATION_ERROR', 'Some fields need attention.', { fieldErrors: fieldErrors as Record<string, string[]> });
      }

      const prepared = (definition.prepare ? await definition.prepare(parsed.data) : undefined) as P;
      const data = await withSystem(async (tx) => {
        let audited = 0;
        const result = await handler({
          ctx: platform,
          tx,
          input: parsed.data,
          prepared,
          audit: async (entry) => {
            audited++;
            await recordPlatformAudit(tx, platform, entry);
          },
        });
        if (audited === 0) {
          throw new Error(`Platform action ${definition.name} finished without an audit entry`);
        }
        return result;
      });
      return { ok: true, data };
    } catch (error) {
      unstable_rethrow(error);
      return toFailure(error, definition.name, ctx?.requestId);
    }
  };
}
