import type { CreateGuestData, OpenGuestIdScanData, PiiField, UpdateGuestData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { OrgContext } from '@/server/tenant';
import { and, eq, or } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { can } from '@/server/rbac';
import { isOwnKey, presignDownload } from '@/server/storage';
import { PII_FIELDS } from '../model';
import { guest } from '../schema';
import 'server-only';

// Guest profiles (PRD FR-5.1–5.3). Group-shared: every property of the org sees the same guest.

type Audit = (entry: AuditEntry) => Promise<void>;

/** The profile without PII: what the audit log may hold. PII changes are recorded by field name only. */
function profileOf(data: Omit<CreateGuestData, 'ignoreDuplicates'>) {
  return {
    firstName: data.firstName,
    lastName: data.lastName,
    email: data.email,
    phone: data.phone,
    nationality: data.nationality,
    idDocType: data.idDocType,
    dob: data.dob,
    address: data.address,
    company: data.company,
    notes: data.notes,
    vip: data.vip,
    marketingConsent: data.marketingConsent,
  };
}

const piiGiven = (data: Partial<Record<PiiField, string | null>>) => PII_FIELDS.filter(field => data[field] !== undefined);

/** Where a group's guest ID scans live: the org's prefix, as guests belong to every property (ADR-027). */
export const guestScanScope = (ctx: { orgId: string }) => ({ orgId: ctx.orgId, propertyId: null });

/** ID scans given with a guest: PII, and only references uploaded under this group's guest prefix. */
function checkScans(ctx: OrgContext, keys: string[] | undefined) {
  if (keys === undefined) {
    return;
  }
  if (!can(ctx, 'guest.pii.read')) {
    throw new DomainError('FORBIDDEN', 'You can\'t add or remove ID scans.', { fieldErrors: { idScanKeys: ['forbidden'] } });
  }
  if (new Set(keys).size !== keys.length || keys.some(key => !isOwnKey(guestScanScope(ctx), 'id_scan', key))) {
    throw new DomainError('VALIDATION_ERROR', 'An ID scan isn\'t one uploaded for this group\'s guests.', { fieldErrors: { idScanKeys: ['invalid'] } });
  }
}

function assertPiiAllowed(ctx: OrgContext, fields: PiiField[]) {
  if (fields.length > 0 && !can(ctx, 'guest.pii.read')) {
    throw new DomainError('FORBIDDEN', 'You can\'t change ID, passport or visa details.', { fieldErrors: Object.fromEntries(fields.map(f => [f, ['forbidden']])) });
  }
}

/**
 * Creates a guest. When another profile has the same email or phone, nothing is created and CONFLICT
 * lists those profiles (FR-5.2), unless `ignoreDuplicates` says the user has seen them.
 */
export async function createGuest(ctx: OrgContext, tx: DbExecutor, input: CreateGuestData, audit: Audit, tag: { importBatchId?: string } = {}) {
  const pii = piiGiven(input);
  assertPiiAllowed(ctx, pii);
  checkScans(ctx, input.idScanKeys);

  if (!input.ignoreDuplicates && (input.email || input.phone)) {
    const matches = await tx
      .select({ id: guest.id, firstName: guest.firstName, lastName: guest.lastName, email: guest.email, phone: guest.phone })
      .from(guest)
      .where(and(
        eq(guest.orgId, ctx.orgId),
        or(input.email ? eq(guest.email, input.email) : undefined, input.phone ? eq(guest.phone, input.phone) : undefined),
      ))
      .orderBy(guest.createdAt)
      .limit(5);
    if (matches.length > 0) {
      throw new DomainError('CONFLICT', 'A guest with this email or phone already exists.', {
        fieldErrors: {
          ...(matches.some(m => input.email && m.email === input.email) && { email: ['duplicate'] }),
          ...(matches.some(m => input.phone && m.phone === input.phone) && { phone: ['duplicate'] }),
          duplicates: matches.map(m => m.id),
          duplicateNames: matches.map(m => `${m.firstName} ${m.lastName}`.trim()),
        },
      });
    }
  }

  const [created] = await tx.insert(guest).values({
    orgId: ctx.orgId,
    ...profileOf(input),
    idDocNumber: input.idDocNumber ?? null,
    passportNo: input.passportNo ?? null,
    visaNo: input.visaNo ?? null,
    idScanKeys: input.idScanKeys ?? [],
    createdBy: ctx.userId,
    importBatchId: tag.importBatchId ?? null,
  }).returning({ id: guest.id });

  await audit({
    action: 'guest.create',
    entityType: 'guest',
    entityId: created!.id,
    after: { ...profileOf(input), piiFields: pii.filter(field => input[field] !== null), ...(input.idScanKeys?.length && { idScans: input.idScanKeys.length }) },
    reason: input.ignoreDuplicates ? 'duplicate warning acknowledged' : undefined,
  });
  return { id: created!.id };
}

/** Updates a guest. PII fields left out of the input stay as they are. */
export async function updateGuest(ctx: OrgContext, tx: DbExecutor, input: UpdateGuestData, audit: Audit) {
  const pii = piiGiven(input);
  assertPiiAllowed(ctx, pii);
  checkScans(ctx, input.idScanKeys);

  const [current] = await tx.select().from(guest).where(and(eq(guest.orgId, ctx.orgId), eq(guest.id, input.id))).for('update');
  if (!current) {
    throw new DomainError('NOT_FOUND', 'This guest does not exist in your organization.');
  }
  const before = profileOf({ ...current, address: { line: '', city: '', country: '', ...current.address } });
  const after = profileOf(input);
  const changed = (Object.keys(after) as (keyof typeof after)[]).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  const piiChanged = pii.filter(field => (input[field] ?? null) !== current[field]);
  const scans = input.idScanKeys !== undefined && JSON.stringify(input.idScanKeys) !== JSON.stringify(current.idScanKeys) ? input.idScanKeys : null;
  if (changed.length === 0 && piiChanged.length === 0 && !scans) {
    // Every action leaves an audit entry; this one records that the save changed nothing
    await audit({ action: 'guest.update', entityType: 'guest', entityId: current.id, reason: 'unchanged' });
    return { id: current.id, changed: false };
  }

  await tx
    .update(guest)
    .set({ ...after, ...Object.fromEntries(piiChanged.map(field => [field, input[field] ?? null])), ...(scans && { idScanKeys: scans }) })
    .where(and(eq(guest.orgId, ctx.orgId), eq(guest.id, current.id)));

  await audit({
    action: 'guest.update',
    entityType: 'guest',
    entityId: current.id,
    before: Object.fromEntries(changed.map(key => [key, before[key]])),
    after: {
      ...Object.fromEntries(changed.map(key => [key, after[key]])),
      ...(piiChanged.length > 0 && { piiFields: piiChanged }),
      ...(scans && { idScans: scans.length }),
    },
  });
  return { id: current.id, changed: true };
}

/** The ID document, passport and visa numbers, for a user with `guest.pii.read`. Every view is audited. */
export async function revealGuestPii(ctx: OrgContext, tx: DbExecutor, id: string, audit: Audit) {
  const [row] = await tx
    .select({ idDocType: guest.idDocType, idDocNumber: guest.idDocNumber, passportNo: guest.passportNo, visaNo: guest.visaNo, idScanKeys: guest.idScanKeys })
    .from(guest)
    .where(and(eq(guest.orgId, ctx.orgId), eq(guest.id, id)));
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This guest does not exist in your organization.');
  }
  await audit({ action: 'guest.pii_viewed', entityType: 'guest', entityId: id });
  return row;
}

/** A one-minute link to one of a guest's ID scans (`guest.pii.read`). Every view is audited. */
export async function openGuestIdScan(ctx: OrgContext, tx: DbExecutor, input: OpenGuestIdScanData, audit: Audit) {
  const [row] = await tx.select({ keys: guest.idScanKeys }).from(guest).where(and(eq(guest.orgId, ctx.orgId), eq(guest.id, input.id)));
  if (!row?.keys.includes(input.key)) {
    throw new DomainError('NOT_FOUND', 'This ID scan isn\'t on the guest profile.', { fieldErrors: { key: ['not_found'] } });
  }
  await audit({ action: 'guest.id_scan_viewed', entityType: 'guest', entityId: input.id });
  return { url: await presignDownload(guestScanScope(ctx), 'id_scan', input.key) };
}
