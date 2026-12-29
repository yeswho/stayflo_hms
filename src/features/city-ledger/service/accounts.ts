import type { LinkWindowData, SaveCompanyAccountData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, ne, sql } from 'drizzle-orm';
import { lockFolio } from '@/features/folio';
import { folio } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { checkTaxId } from '@/server/taxId';
import { minorDigits, percentToBps, toDecimalString, toMinor } from '@/utils/money';
import { companyAccount } from '../schema';
import 'server-only';

// Company accounts (Unit 11.3, FR-23.3): who is billed on account, their credit limit and payment terms.
// Configuration, not ledger: changed in place, switched off rather than deleted.

type Audit = (entry: AuditEntry) => Promise<void>;

/** The highest commission an agency account can have: 50 %. */
const MAX_COMMISSION_BPS = 5000;
type Scope = { orgId: string; propertyId: string };

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION_ERROR') =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason] } });

/** A company account of this property, locked for the caller's transaction; refuses a missing one. */
export async function lockCompanyAccount(tx: DbExecutor, scope: Scope, id: string) {
  const [row] = await tx
    .select()
    .from(companyAccount)
    .where(and(eq(companyAccount.orgId, scope.orgId), eq(companyAccount.propertyId, scope.propertyId), eq(companyAccount.id, id)))
    .for('update');
  if (!row) {
    throw field('companyAccountId', 'not_found', 'There is no such company account at this property.', 'NOT_FOUND');
  }
  return row;
}

async function nameTaken(tx: DbExecutor, scope: Scope, name: string, except: string | null) {
  const [row] = await tx
    .select({ id: companyAccount.id })
    .from(companyAccount)
    .where(and(
      eq(companyAccount.orgId, scope.orgId),
      eq(companyAccount.propertyId, scope.propertyId),
      sql`lower(${companyAccount.name}) = lower(${name})`,
      except ? ne(companyAccount.id, except) : undefined,
    ));
  return row !== undefined;
}

/** Creates (`id` null) or changes a company account. Names are unique per property, whatever the case. */
export async function saveCompanyAccount(ctx: TenantContext, tx: DbExecutor, input: SaveCompanyAccountData, audit: Audit) {
  checkTaxId(ctx.country, 'taxId', input.taxId);
  let creditLimitMinor: bigint | null = null;
  if (input.creditLimit) {
    try {
      creditLimitMinor = toMinor(input.creditLimit, ctx.currency);
    } catch {
      throw field('creditLimit', 'decimals', `${ctx.currency} has ${minorDigits(ctx.currency)} decimal places.`);
    }
  }
  const commissionBps = input.kind === 'agency' && input.commission ? percentToBps(input.commission) : 0;
  if (commissionBps > MAX_COMMISSION_BPS) {
    throw field('commission', 'too_high', 'A commission is at most 50 %.');
  }
  if (await nameTaken(tx, ctx, input.name, input.id)) {
    throw field('name', 'taken', 'Another company account already has this name.', 'CONFLICT');
  }
  const values = {
    name: input.name,
    taxId: input.taxId,
    email: input.email,
    address: input.address,
    contactName: input.contactName,
    creditLimitMinor,
    paymentTermsDays: input.paymentTermsDays,
    isActive: input.isActive,
    commissionBps,
  };
  const after = { ...values, creditLimitMinor: creditLimitMinor?.toString() ?? null };
  if (input.id === null) {
    const [created] = await tx
      .insert(companyAccount)
      .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, kind: input.kind, createdBy: ctx.userId, ...values })
      .returning({ id: companyAccount.id });
    await audit({ action: 'city_ledger.account.save', entityType: 'company_account', entityId: created!.id, after: { ...after, kind: input.kind } });
    return { id: created!.id };
  }
  const before = await lockCompanyAccount(tx, ctx, input.id);
  // An OTA's account stays an OTA's (its bookings find it by name), with no commission of its own
  const kind = before.kind === 'ota' ? 'ota' : input.kind;
  await tx.update(companyAccount).set({ ...values, kind, commissionBps: kind === 'agency' ? commissionBps : 0 }).where(eq(companyAccount.id, before.id));
  // Windows billed to it print the company as it is now
  await tx
    .update(folio)
    .set({ payeeName: input.name, payeePan: input.taxId })
    .where(and(eq(folio.orgId, ctx.orgId), eq(folio.propertyId, ctx.propertyId), eq(folio.companyAccountId, before.id), eq(folio.status, 'open')));
  await audit({
    action: 'city_ledger.account.save',
    entityType: 'company_account',
    entityId: before.id,
    before: { name: before.name, taxId: before.taxId, creditLimitMinor: before.creditLimitMinor?.toString() ?? null, paymentTermsDays: before.paymentTermsDays, isActive: before.isActive, kind: before.kind, commissionBps: before.commissionBps },
    after: { ...after, kind },
  });
  return { id: before.id };
}

/**
 * Bills a window to a company account, or stops (`companyAccountId` null; the payee stays as it is). The
 * window's payee becomes the company, so its invoices name it. Refuses a switched-off account.
 */
export async function linkWindow(ctx: TenantContext, tx: DbExecutor, input: LinkWindowData, audit: Audit) {
  const window = await lockFolio(tx, ctx, input.folioId);
  if (input.companyAccountId === null) {
    await tx.update(folio).set({ companyAccountId: null }).where(eq(folio.id, window.id));
    await audit({ action: 'city_ledger.window.link', entityType: 'folio', entityId: window.id, before: { companyAccountId: window.companyAccountId }, after: { companyAccountId: null } });
    return { folioId: window.id, companyAccountId: null };
  }
  const account = await lockCompanyAccount(tx, ctx, input.companyAccountId);
  if (!account.isActive) {
    throw field('companyAccountId', 'inactive', 'This company account is switched off.', 'CONFLICT');
  }
  await tx.update(folio).set({ companyAccountId: account.id, payeeType: 'company', payeeName: account.name, payeePan: account.taxId }).where(eq(folio.id, window.id));
  await audit({ action: 'city_ledger.window.link', entityType: 'folio', entityId: window.id, before: { companyAccountId: window.companyAccountId, payeeName: window.payeeName }, after: { companyAccountId: account.id, payeeName: account.name } });
  return { folioId: window.id, companyAccountId: account.id };
}

/**
 * The company account for an OTA's prepaid stays (Unit 9.4 → 11.3): the account with the OTA's name, or a
 * new `ota` account (30-day terms, no limit) made by the system. Used inside the booking's transaction.
 */
export async function otaAccount(tx: DbExecutor, scope: Scope & { userId: string }, otaName: string): Promise<{ id: string; name: string; taxId: string | null }> {
  const name = otaName.trim().length >= 2 ? otaName.trim().slice(0, 120) : 'OTA';
  const [found] = await tx
    .select({ id: companyAccount.id, name: companyAccount.name, taxId: companyAccount.taxId })
    .from(companyAccount)
    .where(and(eq(companyAccount.orgId, scope.orgId), eq(companyAccount.propertyId, scope.propertyId), sql`lower(${companyAccount.name}) = lower(${name})`));
  if (found) {
    return found;
  }
  const [created] = await tx
    .insert(companyAccount)
    .values({ orgId: scope.orgId, propertyId: scope.propertyId, kind: 'ota', name, createdBy: scope.userId })
    .onConflictDoNothing()
    .returning({ id: companyAccount.id, name: companyAccount.name, taxId: companyAccount.taxId });
  if (created) {
    return created;
  }
  // Another booking made it between the look and the insert
  const [again] = await tx
    .select({ id: companyAccount.id, name: companyAccount.name, taxId: companyAccount.taxId })
    .from(companyAccount)
    .where(and(eq(companyAccount.orgId, scope.orgId), eq(companyAccount.propertyId, scope.propertyId), sql`lower(${companyAccount.name}) = lower(${name})`));
  return again!;
}

/** A credit limit in words for a refusal: what is still available under it. */
export const availableUnder = (limit: bigint, open: bigint, currency: string) => toDecimalString(limit > open ? limit - open : 0n, currency);
