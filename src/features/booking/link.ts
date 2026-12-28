import type { Keyring } from '@/libs/KeyringEnv';
import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { loadKeyring } from '@/libs/KeyringEnv';
import 'server-only';

// The guest's link to their website booking (Unit 10.3): `/booking/<reservation>_<key version>_<mac>` on
// the hotel's site. The MAC binds the reservation to its org and property under a key derived from
// ENCRYPTION_KEY, so a link can't be guessed or moved to another hotel, and keeps working through one key
// rotation (ENCRYPTION_KEY_PREVIOUS). It grants only what the booking page offers: see, pay, cancel.

type Scope = { orgId: string; propertyId: string };

// No dots: the proxy leaves paths that look like files alone (src/proxy.ts), so a dot would never reach the site
const LINK = /^([0-9a-f-]{36})_(\d{1,5})_([\w-]{43})$/;

function mac(ring: Keyring, version: number, scope: Scope, reservationId: string) {
  const secret = ring.keys.get(version);
  if (!secret) {
    return null;
  }
  const key = createHmac('sha256', Buffer.from(secret, 'base64')).update('stayflo.booking-link.v1').digest();
  return createHmac('sha256', key).update(`${scope.orgId}|${scope.propertyId}|${reservationId}`).digest('base64url');
}

/** The link token for a booking, or null when ENCRYPTION_KEY isn't configured. */
export function bookingToken(scope: Scope, reservationId: string, ring: Keyring | null = loadKeyring()): string | null {
  const signature = ring && mac(ring, ring.version, scope, reservationId);
  return signature ? `${reservationId}_${ring.version}_${signature}` : null;
}

/** The reservation a token names, when its MAC is right for this property; otherwise null. */
export function readBookingToken(scope: Scope, token: string, ring: Keyring | null = loadKeyring()): string | null {
  const match = LINK.exec(token);
  if (!match || !ring) {
    return null;
  }
  const [, reservationId, version, given] = match;
  const expected = mac(ring, Number(version), scope, reservationId!);
  if (!expected) {
    return null;
  }
  const a = Buffer.from(expected);
  const b = Buffer.from(given!);
  return a.length === b.length && timingSafeEqual(a, b) ? reservationId! : null;
}
