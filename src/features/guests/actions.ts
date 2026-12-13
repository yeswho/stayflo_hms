'use server';

import * as z from 'zod';
import { action } from '@/server/action';
import { can } from '@/server/rbac';
import { newObjectKey, presignUpload, storageConfigured, UPLOAD_KINDS } from '@/server/storage';
import { requireOrgContext } from '@/server/tenant';
import { CreateGuestInput, GuestIdInput, GuestIdScanUploadInput, OpenGuestIdScanInput, UpdateGuestInput } from './model';
import { getGuestIdScanKeys, searchGuests } from './queries';
import * as guests from './service/guests';

// Guests are group-level (/dashboard/guests): org-scoped actions. PII needs guest.pii.read (PRD §3).

export const createGuest = action(
  { name: 'guest.create', scope: 'org', permission: 'guest.manage', input: CreateGuestInput, idempotent: true },
  ({ ctx, tx, input, audit }) => guests.createGuest(ctx, tx, input, audit),
);

export const updateGuest = action(
  { name: 'guest.update', scope: 'org', permission: 'guest.manage', input: UpdateGuestInput },
  ({ ctx, tx, input, audit }) => guests.updateGuest(ctx, tx, input, audit),
);

export const revealGuestPii = action(
  { name: 'guest.reveal_pii', scope: 'org', permission: 'guest.pii.read', input: GuestIdInput },
  ({ ctx, tx, input, audit }) => guests.revealGuestPii(ctx, tx, input.id, audit),
);

export const openGuestIdScan = action(
  { name: 'guest.open_id_scan', scope: 'org', permission: 'guest.pii.read', input: OpenGuestIdScanInput },
  ({ ctx, tx, input, audit }) => guests.openGuestIdScan(ctx, tx, input, audit),
);

/**
 * Where the browser uploads one ID scan for a guest profile: a fresh key under the group's guest prefix and a
 * five-minute PUT URL signed for that type and size. Nothing is written until the guest is saved with the key,
 * so not an `action()`. Null without `guest.manage` and `guest.pii.read`, without storage, or for a type or
 * size that isn't allowed.
 */
export async function requestGuestIdScanUpload(input: unknown): Promise<{ key: string; url: string } | null> {
  const parsed = GuestIdScanUploadInput.safeParse(input);
  if (!parsed.success || parsed.data.bytes > UPLOAD_KINDS.id_scan.maxBytes || !(await storageConfigured())) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireOrgContext();
  } catch {
    return null;
  }
  if (!can(ctx, 'guest.manage') || !can(ctx, 'guest.pii.read')) {
    return null;
  }
  const scope = guests.guestScanScope(ctx);
  const key = await newObjectKey(scope, 'id_scan', parsed.data.contentType);
  return key ? { key, url: await presignUpload(scope, 'id_scan', key, parsed.data.contentType, parsed.data.bytes) } : null;
}

/**
 * Type-ahead lookup for the guest picker. A read, so not an `action()` (nothing to audit): it resolves the
 * tenant from the session and checks `guest.read` itself, like a page does. Returns [] without access.
 */
export async function lookupGuests(query: string) {
  const ctx = await requireOrgContext();
  if (!can(ctx, 'guest.read') || typeof query !== 'string' || query.trim().length < 2) {
    return [];
  }
  return (await searchGuests(ctx, { q: query.slice(0, 100), limit: 8 })).rows;
}

/**
 * A guest's saved ID scans, for check-in to show what's already on file. A read, so not an `action()`: the
 * references alone reveal nothing, and opening a scan goes through the audited `openGuestIdScan`. Returns []
 * without `guest.pii.read`.
 */
export async function listGuestIdScans(guestId: string): Promise<string[]> {
  const id = z.uuid().safeParse(guestId);
  const ctx = await requireOrgContext();
  if (!id.success || !can(ctx, 'guest.pii.read')) {
    return [];
  }
  return getGuestIdScanKeys(ctx, id.data);
}
