import type { VenueData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, sql } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { toDecimalString, toMinor } from '@/utils/money';
import { venue } from '../schema';
import 'server-only';

// Venues (Unit 14.2, FR-27.1): halls and meeting rooms, set up under Settings → Venues with
// `inventory.manage`. Deactivated, never deleted, so past events keep their venue.

type Audit = (entry: AuditEntry) => Promise<void>;

const priceOf = (ctx: TenantContext, value: string | null) => (value === null ? null : toMinor(value, ctx.currency));
const shown = (ctx: TenantContext, minor: bigint | null) => (minor === null ? null : toDecimalString(minor, ctx.currency));

function valuesOf(ctx: TenantContext, input: VenueData) {
  return {
    name: input.name,
    nameNe: input.nameNe,
    capacities: input.capacities,
    halfDayMinor: priceOf(ctx, input.halfDay),
    fullDayMinor: priceOf(ctx, input.fullDay),
    eveningMinor: priceOf(ctx, input.evening),
    sort: input.sort,
  };
}

function snapshot(ctx: TenantContext, row: ReturnType<typeof valuesOf>) {
  return { name: row.name, nameNe: row.nameNe, capacities: row.capacities, halfDay: shown(ctx, row.halfDayMinor), fullDay: shown(ctx, row.fullDayMinor), evening: shown(ctx, row.eveningMinor), sort: row.sort };
}

/** Another venue at the property already has this name (case ignored): CONFLICT on `name`. */
async function checkName(tx: DbExecutor, ctx: TenantContext, name: string, id: string | null) {
  const [taken] = await tx
    .select({ id: venue.id })
    .from(venue)
    .where(and(eq(venue.orgId, ctx.orgId), eq(venue.propertyId, ctx.propertyId), sql`lower(${venue.name}) = lower(${name})`));
  if (taken && taken.id !== id) {
    throw new DomainError('CONFLICT', 'Another venue already has this name.', { fieldErrors: { name: ['taken'] } });
  }
}

async function lockVenue(tx: DbExecutor, ctx: TenantContext, id: string) {
  const [row] = await tx
    .select()
    .from(venue)
    .where(and(eq(venue.orgId, ctx.orgId), eq(venue.propertyId, ctx.propertyId), eq(venue.id, id)))
    .for('update');
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This venue does not exist at this property.', { fieldErrors: { id: ['not_found'] } });
  }
  return row;
}

export async function createVenue(ctx: TenantContext, tx: DbExecutor, input: VenueData, audit: Audit) {
  await checkName(tx, ctx, input.name, null);
  const values = valuesOf(ctx, input);
  const [row] = await tx
    .insert(venue)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, currency: ctx.currency, ...values })
    .returning({ id: venue.id });
  await audit({ action: 'venue.create', entityType: 'venue', entityId: row!.id, after: snapshot(ctx, values) });
  return { id: row!.id };
}

export async function updateVenue(ctx: TenantContext, tx: DbExecutor, input: VenueData & { id: string }, audit: Audit) {
  const before = await lockVenue(tx, ctx, input.id);
  await checkName(tx, ctx, input.name, input.id);
  const values = valuesOf(ctx, input);
  await tx.update(venue).set(values).where(eq(venue.id, input.id));
  await audit({ action: 'venue.update', entityType: 'venue', entityId: input.id, before: snapshot(ctx, before), after: snapshot(ctx, values) });
  return { id: input.id };
}

export async function setVenueActive(ctx: TenantContext, tx: DbExecutor, input: { id: string; active: boolean }, audit: Audit) {
  const before = await lockVenue(tx, ctx, input.id);
  if (before.isActive !== input.active) {
    await tx.update(venue).set({ isActive: input.active }).where(eq(venue.id, input.id));
  }
  await audit({ action: input.active ? 'venue.activate' : 'venue.deactivate', entityType: 'venue', entityId: input.id, before: { isActive: before.isActive }, after: { isActive: input.active } });
  return { id: input.id, active: input.active };
}
