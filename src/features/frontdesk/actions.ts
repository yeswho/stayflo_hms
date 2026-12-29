'use server';

import { action } from '@/server/action';
import { can } from '@/server/rbac';
import { newObjectKey, presignUpload, storageConfigured, UPLOAD_KINDS } from '@/server/storage';
import { requireTenant } from '@/server/tenant';
import { CheckInInput, CheckOutInput, IdScanUploadInput, OpenIdScanInput, UpdateRegistrationInput, WalkInInput } from './model';
import * as frontdesk from './service/frontdesk';

// Front desk (Unit 2.7): check-in and walk-in need frontdesk.checkin (walk-in reservation.create too),
// completing a registration later frontdesk.checkin, check-out frontdesk.checkout, opening an ID scan
// guest.pii.read (PRD §3).

export const checkIn = action(
  { name: 'frontdesk.check_in', scope: 'property', permission: 'frontdesk.checkin', input: CheckInInput, idempotent: true },
  ({ ctx, tx, input, audit }) => frontdesk.checkIn(ctx, tx, input, audit),
);

export const walkIn = action(
  { name: 'frontdesk.walk_in', scope: 'property', permission: 'frontdesk.checkin', input: WalkInInput, idempotent: true },
  ({ ctx, tx, input, audit }) => frontdesk.walkIn(ctx, tx, input, audit),
);

export const checkOut = action(
  { name: 'frontdesk.check_out', scope: 'property', permission: 'frontdesk.checkout', input: CheckOutInput, idempotent: true },
  ({ ctx, tx, input, audit }) => frontdesk.checkOut(ctx, tx, input, audit),
);

/** Complete a registration after check-in: the declared details, a card signed later, ID scans added later. */
export const updateRegistration = action(
  { name: 'frontdesk.update_registration', scope: 'property', permission: 'frontdesk.checkin', input: UpdateRegistrationInput, idempotent: true },
  ({ ctx, tx, input, audit }) => frontdesk.updateRegistration(ctx, tx, input, audit),
);

export const openIdScan = action(
  { name: 'frontdesk.open_id_scan', scope: 'property', permission: 'guest.pii.read', input: OpenIdScanInput },
  ({ ctx, tx, input, audit }) => frontdesk.openIdScan(ctx, tx, input, audit),
);

/**
 * Where the browser uploads one ID scan: a fresh key under the property's prefix and a five-minute PUT URL
 * signed for that type and size. Nothing is written until check-in or a registration update names the key,
 * so not an `action()`.
 * Null without `frontdesk.checkin`, without storage, or for a type or size that isn't allowed.
 */
export async function requestIdScanUpload(propertySlug: string, input: unknown): Promise<{ key: string; url: string } | null> {
  const parsed = IdScanUploadInput.safeParse(input);
  if (typeof propertySlug !== 'string' || !parsed.success || parsed.data.bytes > UPLOAD_KINDS.id_scan.maxBytes || !(await storageConfigured())) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireTenant(propertySlug);
  } catch {
    return null;
  }
  const key = can(ctx, 'frontdesk.checkin') ? await newObjectKey(ctx, 'id_scan', parsed.data.contentType) : null;
  return key ? { key, url: await presignUpload(ctx, 'id_scan', key, parsed.data.contentType, parsed.data.bytes) } : null;
}
