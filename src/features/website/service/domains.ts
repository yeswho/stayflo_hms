import type { DomainView } from '../domain';
import type { HostingProvider, OwnershipCheck } from '../hosting/types';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import { and, eq, sql } from 'drizzle-orm';
import { websiteDomain } from '@/models/Schema';
import { recordSystemAudit } from '@/server/audit';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { CHECK_WINDOW_HOURS, domainInput, nextCheckDelayMs, ownershipRecord, routingRecords } from '../domain';
import { HostingError } from '../hosting/types';
import 'server-only';

// A hotel's own domain (Unit 10.4, ARCHITECTURE §7.6, ADR-033). Staff add, check and remove it; the worker
// checks it as a chain of delayed jobs:
// - pending → active: our TXT record is found, and the hosting provider has the name and serves it;
// - pending → failed: the window closed first, or the name is taken or refused;
// - failed → pending: staff check again (a fresh window).
// Each check first proves ownership (our TXT record), so nothing is asked of the hosting provider for a name
// the hotel doesn't hold, and one tenant can't keep another's name from going live by claiming it first.

type Audit = (entry: AuditEntry) => Promise<void>;
type Ctx = { orgId: string; propertyId: string; userId: string };
type Scope = { orgId: string; propertyId: string };
type Row = typeof websiteDomain.$inferSelect;

/** The installation's settings: SITE_DOMAIN and the hosting provider in use (null: custom domains are off). */
export type DomainDeps = { siteDomain: string | undefined; hosting: 'vercel' | 'fake' | null; now?: Date };

const windowEnd = (now: Date) => new Date(now.getTime() + CHECK_WINDOW_HOURS * 3_600_000);

function domainView(row: Row): DomainView {
  return {
    hostname: row.hostname,
    status: row.status,
    failureReason: row.failureReason,
    ownership: ownershipRecord(row.hostname, row.token),
    routing: row.providerRecords ?? routingRecords(row.hostname, null),
    ownershipOk: row.ownershipOk,
    routingOk: row.routingOk,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    checkDeadline: row.checkDeadline.toISOString(),
  };
}

/** The property's domain as the editor shows it; null when it has none. */
export async function loadDomain(tx: DbExecutor, scope: Scope): Promise<DomainView | null> {
  const [row] = await tx.select().from(websiteDomain).where(and(eq(websiteDomain.orgId, scope.orgId), eq(websiteDomain.propertyId, scope.propertyId)));
  return row ? domainView(row) : null;
}

/** Other claims on a name, in any tenant, through `stayflo_domain_claims` (it shows nothing else about them). */
async function claimsOn(tx: DbExecutor, hostname: string, except: string | null) {
  const result = await tx.execute(sql`select active_elsewhere, added_elsewhere from stayflo_domain_claims(${hostname}, ${except}::uuid)`);
  const [row] = (result as unknown as { rows: { active_elsewhere: boolean; added_elsewhere: boolean }[] }).rows;
  return { activeElsewhere: row?.active_elsewhere ?? false, addedElsewhere: row?.added_elsewhere ?? false };
}

const queueCheck = (tx: DbExecutor, row: Pick<Row, 'orgId' | 'propertyId' | 'id'>, seq: number, checks: number, delayMs?: number) =>
  emit(tx, 'website_domain.check', { propertyId: row.propertyId, domainId: row.id, seq }, { orgId: row.orgId, dedupeKey: `${row.id}:${seq}:${checks}`, delayMs });

/** Adds the hotel's own domain, `pending`, and starts checking it at once. One per property. */
export async function addDomain(ctx: Ctx, tx: DbExecutor, input: { hostname: string }, audit: Audit, deps: DomainDeps) {
  if (!deps.siteDomain || !deps.hosting) {
    throw new DomainError('CONFLICT', 'Custom domains aren\'t set up on this installation.', { fieldErrors: { hostname: ['unavailable'] } });
  }
  const parsed = domainInput(deps.siteDomain, { allowTest: deps.hosting === 'fake' }).safeParse(input);
  if (!parsed.success) {
    throw new DomainError('VALIDATION_ERROR', 'Enter a domain such as www.yourhotel.com.', { fieldErrors: { hostname: ['invalid'] } });
  }
  const { hostname } = parsed.data;
  const [existing] = await tx.select({ id: websiteDomain.id }).from(websiteDomain).where(eq(websiteDomain.propertyId, ctx.propertyId)).for('update');
  if (existing) {
    throw new DomainError('CONFLICT', 'The site already has a domain. Remove it first.', { fieldErrors: { hostname: ['exists'] } });
  }
  if ((await claimsOn(tx, hostname, null)).activeElsewhere) {
    throw new DomainError('CONFLICT', 'Another hotel\'s site already uses this domain.', { fieldErrors: { hostname: ['taken'] } });
  }
  const now = deps.now ?? new Date();
  const [row] = await tx
    .insert(websiteDomain)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, hostname, token: crypto.randomUUID().replaceAll('-', ''), checkDeadline: windowEnd(now), createdBy: ctx.userId, createdAt: now, updatedAt: now })
    .returning();
  await queueCheck(tx, row!, row!.checkSeq, 0);
  await audit({ action: 'website.domain.add', entityType: 'website_domain', entityId: row!.id, after: { hostname, status: 'pending' } });
  return domainView(row!);
}

/**
 * Checks again now: a failed domain goes back to `pending` with a fresh window, and a new chain of checks
 * starts (the old chain's next job finds its sequence retired and stops).
 */
export async function recheckDomain(ctx: Ctx, tx: DbExecutor, audit: Audit, deps: Pick<DomainDeps, 'now' | 'hosting'>) {
  if (!deps.hosting) {
    throw new DomainError('CONFLICT', 'Custom domains aren\'t set up on this installation.', { fieldErrors: { hostname: ['unavailable'] } });
  }
  const [row] = await tx.select().from(websiteDomain).where(and(eq(websiteDomain.orgId, ctx.orgId), eq(websiteDomain.propertyId, ctx.propertyId))).for('update');
  if (!row) {
    throw new DomainError('NOT_FOUND', 'The site has no domain.');
  }
  if (row.status === 'active') {
    throw new DomainError('CONFLICT', 'The domain is already connected.', { fieldErrors: { hostname: ['active'] } });
  }
  const now = deps.now ?? new Date();
  const [updated] = await tx
    .update(websiteDomain)
    .set({ status: 'pending', failureReason: null, checkSeq: row.checkSeq + 1, checks: 0, checkDeadline: windowEnd(now), updatedAt: now })
    .where(eq(websiteDomain.id, row.id))
    .returning();
  await queueCheck(tx, updated!, updated!.checkSeq, 0);
  await audit({ action: 'website.domain.check', entityType: 'website_domain', entityId: row.id, before: { status: row.status, failureReason: row.failureReason }, after: { status: 'pending' } });
  return domainView(updated!);
}

/**
 * Removes the domain. Guests on it get a 404 from this commit; the subdomain serves the site again. The worker
 * then takes the name off the hosting project, unless another claim still needs it there.
 */
export async function removeDomain(ctx: Ctx, tx: DbExecutor, audit: Audit, deps: Pick<DomainDeps, 'hosting'>) {
  // DELETE … RETURNING waits for a running check's row lock, so it sees what that check recorded
  const [row] = await tx.delete(websiteDomain).where(and(eq(websiteDomain.orgId, ctx.orgId), eq(websiteDomain.propertyId, ctx.propertyId))).returning();
  if (!row) {
    throw new DomainError('NOT_FOUND', 'The site has no domain.');
  }
  // Even a claim that never recorded adding the name: a check may have added it and then failed to commit
  if (deps.hosting) {
    await emit(tx, 'website_domain.release', { propertyId: row.propertyId, hostname: row.hostname }, { orgId: row.orgId, dedupeKey: row.id });
  }
  await audit({ action: 'website.domain.remove', entityType: 'website_domain', entityId: row.id, before: { hostname: row.hostname, status: row.status } });
  return { removed: row.hostname };
}

export type CheckDeps = { hosting: HostingProvider; ownership: OwnershipCheck; now?: Date };

/**
 * One check of a pending domain (`website_domain.check`), under its row lock: ownership, then the hosting
 * provider. Not yet there: the next check is queued, or past the deadline the claim fails. A retired chain, a
 * removed domain or one no longer pending is left alone. A provider that can't be reached throws (the job
 * retries); one that refuses the name fails the claim.
 */
export async function runDomainCheck(tx: DbExecutor, scope: Scope, input: { domainId: string; seq: number }, deps: CheckDeps) {
  const [row] = await tx.select().from(websiteDomain).where(and(eq(websiteDomain.orgId, scope.orgId), eq(websiteDomain.id, input.domainId))).for('update');
  if (!row || row.status !== 'pending' || row.checkSeq !== input.seq) {
    return { outcome: 'stale' as const };
  }
  const now = deps.now ?? new Date();
  const checks = row.checks + 1;
  const seen = { checks, lastCheckedAt: now, updatedAt: now };
  const audit = (entry: AuditEntry) => recordSystemAudit(tx, scope, entry);

  const fail = async (reason: NonNullable<Row['failureReason']>, found: Partial<Row>) => {
    await tx.update(websiteDomain).set({ ...seen, ...found, status: 'failed', failureReason: reason }).where(eq(websiteDomain.id, row.id));
    await audit({ action: 'website.domain.fail', entityType: 'website_domain', entityId: row.id, before: { status: 'pending' }, after: { status: 'failed', failureReason: reason } });
    return { outcome: 'failed' as const, reason };
  };
  /** Not there yet: check again later, or fail once the window has closed. */
  const later = async (reason: 'ownership_not_found' | 'dns_not_pointing', found: Partial<Row>) => {
    if (now >= row.checkDeadline) {
      return fail(reason, found);
    }
    await tx.update(websiteDomain).set({ ...seen, ...found }).where(eq(websiteDomain.id, row.id));
    await queueCheck(tx, row, row.checkSeq, checks, nextCheckDelayMs(checks));
    return { outcome: 'waiting' as const, reason };
  };

  if (!(await deps.ownership(row.hostname, row.token))) {
    return later('ownership_not_found', { ownershipOk: false, routingOk: null });
  }
  if ((await claimsOn(tx, row.hostname, row.id)).activeElsewhere) {
    return fail('taken', { ownershipOk: true });
  }
  let state;
  try {
    if (!row.providerAdded) {
      await deps.hosting.addDomain(row.hostname);
    }
    state = await deps.hosting.domainState(row.hostname);
  } catch (error) {
    if (error instanceof HostingError && (error.reason === 'taken' || error.reason === 'rejected')) {
      return fail(error.reason, { ownershipOk: true });
    }
    throw error;
  }
  const found = { ownershipOk: true, providerAdded: true, providerRecords: state.records };
  if (!state.ready) {
    return later('dns_not_pointing', { ...found, routingOk: false });
  }
  await tx
    .update(websiteDomain)
    .set({ ...seen, ...found, routingOk: true, providerRecords: null, status: 'active', verifiedAt: now })
    .where(eq(websiteDomain.id, row.id));
  await audit({ action: 'website.domain.activate', entityType: 'website_domain', entityId: row.id, before: { status: 'pending' }, after: { status: 'active', hostname: row.hostname } });
  return { outcome: 'active' as const };
}

/**
 * Takes a removed domain off the hosting project (`website_domain.release`), unless another claim, in any
 * tenant, is active on it or added it. Not there is success.
 */
export async function releaseDomain(tx: DbExecutor, hostname: string, hosting: HostingProvider) {
  const claims = await claimsOn(tx, hostname, null);
  if (claims.activeElsewhere || claims.addedElsewhere) {
    return { outcome: 'kept' as const };
  }
  try {
    await hosting.removeDomain(hostname);
  } catch (error) {
    if (error instanceof HostingError && error.reason === 'rejected') {
      return { outcome: 'refused' as const };
    }
    throw error;
  }
  return { outcome: 'released' as const };
}
