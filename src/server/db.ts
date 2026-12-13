import type { DbExecutor, TenantScope } from './tx';
import { db } from '@/libs/DB';
import { setStorageTargetSource } from './storage';
import { loadStorageTargets } from './storageTargets';
import { anonymousTransaction, systemTransaction, tenantTransaction } from './tx';
import 'server-only';

export type { DbExecutor, TenantScope } from './tx';

/**
 * Runs `fn` in one transaction as `stayflo_app` with `app.org_id` set, so Postgres RLS limits every
 * statement to that organization (ARCHITECTURE §5.2). All tenant reads and writes go through here.
 */
export function withTenant<T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return tenantTransaction(db, scope, fn);
}

/**
 * Runs `fn` as `stayflo_app` with no tenant, so RLS shows no tenant rows at all. For public pages that
 * resolve a token through a `SECURITY DEFINER` function before switching to `withTenant` (ADR-026).
 */
export function withAnonymous<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return anonymousTransaction(db, fn);
}

/**
 * Runs `fn` in one transaction with **no** tenant context and no role switch, so RLS does not apply.
 * Allowed only for the Clerk webhook mirror, the outbox relay and platform admin (ESLint-enforced).
 */
export function withSystem<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return systemTransaction(db, fn);
}

// Object storage reads the superadmin's buckets through stayflo_storage_targets() (ADR-027)
setStorageTargetSource(() => withAnonymous(loadStorageTargets));
