import type { ChangeTaxRateData, ChargeTaxInput, CreateAccountData, CreateChargeCodeData, CreateTaxCodeData, UpdateAccountData, UpdateChargeCodeData, UpdateTaxCodeData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { toMinor } from '@/utils/money';
import { percentToBps } from '../model';
import { account, chargeCode, expenseCategory, taxCode, taxRule } from '../schema';
import { seedAccounting } from './seed';
import 'server-only';

// Accounting settings (Unit 4.1, FR-12.1, FR-12.2): accountants and GMs (accounting.manage) keep the
// chart of accounts, the charge codes and the taxes. Nothing is deleted: accounts and charge codes are
// switched off, tax rates are ended and replaced from a date, so every past posting keeps its meaning.

type Audit = (entry: AuditEntry) => Promise<void>;
const scopeOf = (ctx: TenantContext) => and(eq(account.orgId, ctx.orgId), eq(account.propertyId, ctx.propertyId));

const invalid = (field: string, reason: string, message: string) => new DomainError('VALIDATION_ERROR', message, { fieldErrors: { [field]: [reason] } });
const conflict = (field: string, reason: string, message: string) => new DomainError('CONFLICT', message, { fieldErrors: { [field]: [reason] } });

/** Seeds the template into a property that has no accounts yet (properties created before Unit 4.1). */
export async function seedDefaults(ctx: TenantContext, tx: DbExecutor, audit: Audit) {
  const { seeded } = await seedAccounting(tx, ctx);
  if (!seeded) {
    throw conflict('accounts', 'exist', 'This property already has a chart of accounts.');
  }
  await audit({ action: 'accounting.seed_defaults', entityType: 'property', entityId: ctx.propertyId });
  return { seeded };
}

async function activeAccount(ctx: TenantContext, tx: DbExecutor, id: string, field: string, types: readonly string[]) {
  const [row] = await tx.select({ type: account.type, isActive: account.isActive }).from(account).where(and(scopeOf(ctx), eq(account.id, id)));
  if (!row) {
    throw invalid(field, 'not_found', 'That account does not exist at this property.');
  }
  if (!row.isActive) {
    throw invalid(field, 'inactive', 'That account is switched off.');
  }
  if (!types.includes(row.type)) {
    throw invalid(field, 'type', `Use a ${types.join(' or ')} account.`);
  }
}

export async function createAccount(ctx: TenantContext, tx: DbExecutor, input: CreateAccountData, audit: Audit) {
  const [taken] = await tx.select({ id: account.id }).from(account).where(and(scopeOf(ctx), eq(account.code, input.code)));
  if (taken) {
    throw conflict('code', 'taken', 'Another account already uses this code.');
  }
  const [created] = await tx.insert(account).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, ...input }).returning({ id: account.id });
  await audit({ action: 'account.create', entityType: 'account', entityId: created!.id, after: input });
  return { id: created!.id };
}

export async function updateAccount(ctx: TenantContext, tx: DbExecutor, input: UpdateAccountData, audit: Audit) {
  const [current] = await tx.select().from(account).where(and(scopeOf(ctx), eq(account.id, input.id))).for('update');
  if (!current) {
    throw new DomainError('NOT_FOUND', 'This account does not exist at this property.');
  }
  if (!input.isActive && current.isActive) {
    if (current.systemKey) {
      throw invalid('isActive', 'system', 'Payments and night audit post to this account, so it stays on.');
    }
    const [charge] = await tx.select({ code: chargeCode.code }).from(chargeCode).where(and(eq(chargeCode.propertyId, ctx.propertyId), eq(chargeCode.revenueAccountId, input.id), eq(chargeCode.isActive, true))).limit(1);
    const [tax] = await tx.select({ code: taxCode.code }).from(taxCode).where(and(eq(taxCode.propertyId, ctx.propertyId), eq(taxCode.accountId, input.id), or(isNull(taxCode.validTo), gt(taxCode.validTo, ctx.businessDate)))).limit(1);
    if (charge || tax) {
      throw new DomainError('CONFLICT', 'A charge code or tax still posts to this account.', { fieldErrors: { isActive: ['in_use'], usedBy: [charge?.code ?? tax!.code] } });
    }
    // An expense category journals to it (Unit 15.2): move or switch off the category first
    const [category] = await tx.select({ name: expenseCategory.name }).from(expenseCategory).where(and(eq(expenseCategory.propertyId, ctx.propertyId), eq(expenseCategory.accountId, input.id), eq(expenseCategory.isActive, true))).limit(1);
    if (category) {
      throw new DomainError('CONFLICT', 'An expense category still posts to this account.', { fieldErrors: { isActive: ['in_use'], usedBy: [category.name] } });
    }
  }
  await tx.update(account).set({ name: input.name, isActive: input.isActive }).where(eq(account.id, input.id));
  await audit({ action: 'account.update', entityType: 'account', entityId: input.id, before: { name: current.name, isActive: current.isActive }, after: { name: input.name, isActive: input.isActive } });
  return { id: input.id };
}

/** Every version of each tax code named, as the rules a charge code's tax list becomes. */
async function taxRulesFor(ctx: TenantContext, tx: DbExecutor, taxes: ChargeTaxInput[]) {
  const versions = taxes.length === 0
    ? []
    : await tx.select({ id: taxCode.id, code: taxCode.code }).from(taxCode).where(and(eq(taxCode.orgId, ctx.orgId), eq(taxCode.propertyId, ctx.propertyId), inArray(taxCode.code, taxes.map(t => t.code))));
  const bounds = taxes.map((tax, i) => {
    const min = tax.slabMin === null ? null : toMinor(tax.slabMin, ctx.currency);
    const max = tax.slabMax === null ? null : toMinor(tax.slabMax, ctx.currency);
    if (!versions.some(v => v.code === tax.code)) {
      throw invalid(`taxes.${i}.code`, 'not_found', 'That tax does not exist at this property.');
    }
    if (min !== null && max !== null && max <= min) {
      throw invalid(`taxes.${i}.slabMax`, 'order', 'The slab ends above where it starts.');
    }
    return { code: tax.code, min, max };
  });
  // Slabs of one tax may not overlap (the database refuses it too)
  bounds.forEach((a, i) => bounds.forEach((b, j) => {
    if (i < j && a.code === b.code && (a.max === null || b.min === null || b.min < a.max) && (b.max === null || a.min === null || a.min < b.max)) {
      throw invalid(`taxes.${j}.slabMin`, 'overlap', 'This tax is already on this charge for those prices.');
    }
  }));
  return bounds.flatMap(b => versions.filter(v => v.code === b.code).map(v => ({ taxCodeId: v.id, slabMinMinor: b.min, slabMaxMinor: b.max })));
}

export async function createChargeCode(ctx: TenantContext, tx: DbExecutor, input: CreateChargeCodeData, audit: Audit) {
  const [taken] = await tx.select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.orgId, ctx.orgId), eq(chargeCode.propertyId, ctx.propertyId), eq(chargeCode.code, input.code)));
  if (taken) {
    throw conflict('code', 'taken', 'Another charge code already uses this code.');
  }
  await activeAccount(ctx, tx, input.revenueAccountId, 'revenueAccountId', ['revenue']);
  const rules = await taxRulesFor(ctx, tx, input.taxes);
  const { taxes, ...fields } = input;
  const [created] = await tx.insert(chargeCode).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, ...fields }).returning({ id: chargeCode.id });
  if (rules.length > 0) {
    await tx.insert(taxRule).values(rules.map(rule => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, chargeCodeId: created!.id, ...rule })));
  }
  await audit({ action: 'charge_code.create', entityType: 'charge_code', entityId: created!.id, after: input });
  return { id: created!.id };
}

/** Changes a charge code and replaces its taxes (for every date: taxes follow the charge, not the posting day). */
export async function updateChargeCode(ctx: TenantContext, tx: DbExecutor, input: UpdateChargeCodeData, audit: Audit) {
  const [current] = await tx.select().from(chargeCode).where(and(eq(chargeCode.orgId, ctx.orgId), eq(chargeCode.propertyId, ctx.propertyId), eq(chargeCode.id, input.id))).for('update');
  if (!current) {
    throw new DomainError('NOT_FOUND', 'This charge code does not exist at this property.');
  }
  if (current.systemKey && !input.isActive) {
    throw invalid('isActive', 'system', 'Night audit posts room nights to this charge code, so it stays on.');
  }
  if (input.revenueAccountId !== current.revenueAccountId) {
    await activeAccount(ctx, tx, input.revenueAccountId, 'revenueAccountId', ['revenue']);
  }
  const rules = await taxRulesFor(ctx, tx, input.taxes);
  const before = await tx.select({ code: taxCode.code, slabMin: taxRule.slabMinMinor, slabMax: taxRule.slabMaxMinor }).from(taxRule).innerJoin(taxCode, eq(taxCode.id, taxRule.taxCodeId)).where(eq(taxRule.chargeCodeId, input.id));
  const { id, taxes, ...fields } = input;
  await tx.update(chargeCode).set(fields).where(eq(chargeCode.id, id));
  await tx.delete(taxRule).where(and(eq(taxRule.orgId, ctx.orgId), eq(taxRule.chargeCodeId, id)));
  if (rules.length > 0) {
    await tx.insert(taxRule).values(rules.map(rule => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, chargeCodeId: id, ...rule })));
  }
  await audit({
    action: 'charge_code.update',
    entityType: 'charge_code',
    entityId: id,
    before: { name: current.name, category: current.category, revenueAccountId: current.revenueAccountId, isActive: current.isActive, taxes: [...new Set(before.map(b => `${b.code}${b.slabMin !== null || b.slabMax !== null ? ` [${b.slabMin ?? ''}, ${b.slabMax ?? ''})` : ''}`))] },
    after: input,
  });
  return { id };
}

function rateColumns(ctx: TenantContext, input: { kind: CreateTaxCodeData['kind']; percent: string | null; amount: string | null; inclusive: boolean; compoundOrder: number }) {
  return {
    kind: input.kind,
    rateBps: input.kind === 'percent' ? percentToBps(input.percent!) : null,
    amountMinor: input.kind === 'percent' ? null : toMinor(input.amount!, ctx.currency),
    inclusive: input.inclusive,
    compoundOrder: input.compoundOrder,
  };
}

async function versionsOf(ctx: TenantContext, tx: DbExecutor, code: string) {
  return tx
    .select()
    .from(taxCode)
    .where(and(eq(taxCode.orgId, ctx.orgId), eq(taxCode.propertyId, ctx.propertyId), eq(taxCode.code, code)))
    .orderBy(desc(taxCode.validFrom))
    .for('update');
}

/** A new tax, valid from the start; linked to charge codes on the charge code's sheet. */
export async function createTaxCode(ctx: TenantContext, tx: DbExecutor, input: CreateTaxCodeData, audit: Audit) {
  if ((await versionsOf(ctx, tx, input.code)).length > 0) {
    throw conflict('code', 'taken', 'Another tax already uses this code.');
  }
  await activeAccount(ctx, tx, input.accountId, 'accountId', ['liability']);
  const [created] = await tx
    .insert(taxCode)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, code: input.code, name: input.name, accountId: input.accountId, ...rateColumns(ctx, input) })
    .returning({ id: taxCode.id });
  await audit({ action: 'tax_code.create', entityType: 'tax_code', entityId: created!.id, after: input });
  return { id: created!.id };
}

/** Renames a tax or moves it to another liability account, on every version. */
export async function updateTaxCode(ctx: TenantContext, tx: DbExecutor, input: UpdateTaxCodeData, audit: Audit) {
  const versions = await versionsOf(ctx, tx, input.code);
  if (versions.length === 0) {
    throw new DomainError('NOT_FOUND', 'This tax does not exist at this property.');
  }
  if (versions[0]!.accountId !== input.accountId) {
    await activeAccount(ctx, tx, input.accountId, 'accountId', ['liability']);
  }
  await tx.update(taxCode).set({ name: input.name, accountId: input.accountId }).where(inArray(taxCode.id, versions.map(v => v.id)));
  await audit({ action: 'tax_code.update', entityType: 'tax_code', entityId: versions[0]!.id, before: { name: versions[0]!.name, accountId: versions[0]!.accountId }, after: input });
  return { code: input.code };
}

/**
 * From a business date on, charges the tax at a new rate, or stops charging it (`end`). The version in
 * force then ends that day and a new one begins, carrying the same charge codes and slabs. Only today or
 * later: what was charged before stays as it was.
 */
export async function changeTaxRate(ctx: TenantContext, tx: DbExecutor, input: ChangeTaxRateData, audit: Audit) {
  if (input.from < ctx.businessDate) {
    throw invalid('from', 'past', 'A rate changes from the business date on.');
  }
  const versions = await versionsOf(ctx, tx, input.code);
  if (versions.length === 0) {
    throw new DomainError('NOT_FOUND', 'This tax does not exist at this property.');
  }
  // The latest version: the open-ended one, else the one that ends last
  const latest = versions.find(v => v.validTo === null) ?? [...versions].sort((a, b) => (b.validTo ?? '').localeCompare(a.validTo ?? ''))[0]!;
  if (latest.validFrom !== null && input.from <= latest.validFrom) {
    throw conflict('from', 'before_current', 'The current rate starts on or after that date. Pick a later one.');
  }
  if (input.end && latest.validTo !== null) {
    throw conflict('from', 'ended', 'This tax has already ended.');
  }
  if (latest.validTo !== null && input.from < latest.validTo) {
    throw conflict('from', 'before_current', 'The current rate starts on or after that date. Pick a later one.');
  }
  if (latest.validTo === null) {
    await tx.update(taxCode).set({ validTo: input.from }).where(eq(taxCode.id, latest.id));
  }
  if (input.end) {
    await audit({ action: 'tax_code.end', entityType: 'tax_code', entityId: latest.id, after: { code: input.code, endsOn: input.from } });
    return { id: latest.id };
  }
  const [created] = await tx
    .insert(taxCode)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, code: latest.code, name: latest.name, accountId: latest.accountId, validFrom: input.from, ...rateColumns(ctx, input) })
    .returning({ id: taxCode.id });
  const rules = await tx.select({ chargeCodeId: taxRule.chargeCodeId, slabMinMinor: taxRule.slabMinMinor, slabMaxMinor: taxRule.slabMaxMinor }).from(taxRule).where(eq(taxRule.taxCodeId, latest.id)).orderBy(asc(taxRule.createdAt));
  if (rules.length > 0) {
    await tx.insert(taxRule).values(rules.map(rule => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, taxCodeId: created!.id, ...rule })));
  }
  await audit({ action: 'tax_code.change_rate', entityType: 'tax_code', entityId: created!.id, before: { id: latest.id, rateBps: latest.rateBps, amountMinor: latest.amountMinor?.toString() ?? null }, after: input });
  return { id: created!.id };
}
