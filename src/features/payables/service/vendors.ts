import type { SaveVendorData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, ne, sql } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { checkTaxId } from '@/server/taxId';
import { vendor } from '../schema';
import { lineAccount } from './accounts';
import 'server-only';

// Vendors (Unit 15.1, FR-28.1): who the hotel buys from, whether their bills carry VAT, and their terms.
// Configuration, not ledger: changed in place, switched off rather than deleted.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION_ERROR') =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason] } });

/** A vendor of this property, locked for the caller's transaction, so its bills and payments queue. */
export async function lockVendor(tx: DbExecutor, scope: Scope, id: string) {
  const [row] = await tx
    .select()
    .from(vendor)
    .where(and(eq(vendor.orgId, scope.orgId), eq(vendor.propertyId, scope.propertyId), eq(vendor.id, id)))
    .for('update');
  if (!row) {
    throw field('vendorId', 'not_found', 'There is no such vendor at this property.', 'NOT_FOUND');
  }
  return row;
}

async function nameTaken(tx: DbExecutor, scope: Scope, name: string, except: string | null) {
  const [row] = await tx
    .select({ id: vendor.id })
    .from(vendor)
    .where(and(eq(vendor.orgId, scope.orgId), eq(vendor.propertyId, scope.propertyId), sql`lower(${vendor.name}) = lower(${name})`, except ? ne(vendor.id, except) : undefined));
  return row !== undefined;
}

/** Creates (`id` null) or changes a vendor. Names are unique per property, whatever the case. */
export async function saveVendor(ctx: TenantContext, tx: DbExecutor, input: SaveVendorData, audit: Audit) {
  checkTaxId(ctx.country, 'taxId', input.taxId);
  if (input.vatRegistered && !input.taxId) {
    throw field('taxId', 'required_for_vat', 'A VAT-registered vendor needs its PAN or VAT number.');
  }
  if (input.defaultAccountId) {
    await lineAccount(tx, ctx, input.defaultAccountId, 'defaultAccountId');
  }
  if (await nameTaken(tx, ctx, input.name, input.id)) {
    throw field('name', 'taken', 'Another vendor already has this name.', 'CONFLICT');
  }
  const values = {
    name: input.name,
    taxId: input.taxId,
    vatRegistered: input.vatRegistered,
    contactName: input.contactName,
    phone: input.phone,
    email: input.email,
    address: input.address,
    paymentTermsDays: input.paymentTermsDays,
    defaultAccountId: input.defaultAccountId,
    isActive: input.isActive,
  };
  if (input.id === null) {
    const [row] = await tx
      .insert(vendor)
      .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, ...values, createdBy: ctx.userId })
      .returning({ id: vendor.id });
    await audit({ action: 'payables.vendor.save', entityType: 'vendor', entityId: row!.id, after: values });
    return { id: row!.id };
  }
  const before = await lockVendor(tx, ctx, input.id);
  await tx.update(vendor).set(values).where(eq(vendor.id, before.id));
  await audit({
    action: 'payables.vendor.save',
    entityType: 'vendor',
    entityId: before.id,
    before: { name: before.name, taxId: before.taxId, vatRegistered: before.vatRegistered, paymentTermsDays: before.paymentTermsDays, defaultAccountId: before.defaultAccountId, isActive: before.isActive },
    after: values,
  });
  return { id: before.id };
}
