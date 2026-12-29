import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from '@/models/Schema';
import { sql } from 'drizzle-orm';
import { openTransaction as open } from './openTransaction';

// Driver-agnostic transaction helpers. src/server/db.ts binds them to the app's database;
// integration tests bind them to an in-process PGlite, so RLS and the role switch run for real.

/** A database handle or transaction, whatever the driver (node-postgres in the app, PGlite in tests). */
export type DbExecutor = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * The tenant a transaction runs as. `orgId` must come from the verified Clerk session, never from input.
 * `partnerAccountId`: a partner portal call (ADR-038), whose account comes from the signed-in user's
 * membership; the `partner_scope` policies then show only that account's rows.
 */
export type TenantScope = { orgId: string; partnerAccountId?: string };

export function tenantTransaction<T>(database: DbExecutor, scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  if (!scope.orgId) {
    throw new Error('tenantTransaction needs an orgId');
  }

  return database.transaction(tx => open.run(tx, async () => {
    // Both are transaction-scoped (`is_local = true`, SET LOCAL), so they are safe with PgBouncer transaction pooling.
    await tx.execute(sql`select set_config('app.org_id', ${scope.orgId}, true)`);
    if (scope.partnerAccountId) {
      await tx.execute(sql`select set_config('app.partner_account_id', ${scope.partnerAccountId}, true)`);
    }
    await tx.execute(sql`set local role stayflo_app`);
    return fn(tx);
  }));
}

/**
 * A transaction as `stayflo_app` with **no** tenant: RLS hides every tenant row. Used only by public pages
 * (ADR-026) to call `SECURITY DEFINER` resolvers such as `stayflo_resolve_room_qr`, which return the tenant;
 * the work after that runs in `tenantTransaction` for it.
 */
export function anonymousTransaction<T>(database: DbExecutor, fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return database.transaction(tx => open.run(tx, async () => {
    await tx.execute(sql`select set_config('app.org_id', '', true)`);
    await tx.execute(sql`set local role stayflo_app`);
    return fn(tx);
  }));
}

export function systemTransaction<T>(database: DbExecutor, fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return database.transaction(tx => open.run(tx, () => fn(tx)));
}
