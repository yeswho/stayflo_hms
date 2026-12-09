'use server';

import { action } from '@/server/action';
import { can } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';
import { CreateGuestInput, GuestIdInput, UpdateGuestInput } from './model';
import { searchGuests } from './queries';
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
