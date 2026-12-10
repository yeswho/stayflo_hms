import type { DbExecutor } from '@/server/db';
import type { GuestContext } from '@/server/guest-action';
import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, count, eq, gte, min } from 'drizzle-orm';
import { cookies, headers } from 'next/headers';
import { loadKeyring } from '@/libs/KeyringEnv';
import { guest, property, reservation } from '@/models/Schema';
import { recordGuestAudit } from '@/server/audit';
import { withAnonymous, withTenant } from '@/server/db';
import { DomainError } from '@/server/errors';
import { localInstant } from '@/utils/BusinessDate';
import { GUEST_LIMITS } from '../model';
import { guestAccessAttempt } from '../schema';
import { resolveRoomQr } from './qr';
import { orderingStay } from './stay';
import 'server-only';

// The guest's side of a room QR code (FR-20.4, ARCHITECTURE §7.4, ADR-026): verifying the stay with the
// primary guest's last name, the signed session cookie that follows, and the Postgres rate limit.

const COOKIE = 'stayflo_guest';
type Scope = { orgId: string; propertyId: string };
type Kind = 'verify' | 'order';

/** Everything a guest call needs about the room behind a token, or null if it can't order now. */
export type GuestStay = Scope & {
  roomId: string;
  reservationId: string;
  roomNumber: string;
  businessDate: string;
  currency: string;
  timezone: string;
  departure: string;
  expectedName: string;
};

/** A key for guest sessions and address hashes, derived from ENCRYPTION_KEY so it never doubles as one. */
function guestKey(): Buffer {
  const keyring = loadKeyring();
  if (!keyring) {
    // Without a key there is no session to trust; the page then says ordering isn't available
    throw new DomainError('NOT_FOUND', 'Guest ordering is not configured.', { fieldErrors: { token: ['unavailable'] } });
  }
  return createHmac('sha256', Buffer.from(keyring.keys.get(keyring.version)!, 'base64')).update('stayflo.guest-session.v1').digest();
}

const mac = (text: string) => createHmac('sha256', guestKey()).update(text).digest('base64url');

/** Case, accents and spacing don't matter: "Gurung", " gurung ", "GURUNG" and "Gürung" all match. */
const normalizeName = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** The token's room and the stay that may order from it today, or null. */
export async function resolveGuestStay(token: string): Promise<GuestStay | null> {
  const ref = await withAnonymous(tx => resolveRoomQr(tx, token));
  if (!ref) {
    return null;
  }
  return withTenant(ref, async (tx) => {
    const [place] = await tx
      .select({ businessDate: property.currentBusinessDate, currency: property.currency, timezone: property.timezone })
      .from(property)
      .where(and(eq(property.orgId, ref.orgId), eq(property.id, ref.propertyId)));
    const stay = place && await orderingStay(tx, ref, place.businessDate, { roomId: ref.roomId });
    if (!place || !stay) {
      return null;
    }
    const [who] = await tx
      .select({ firstName: guest.firstName, lastName: guest.lastName, departure: reservation.departure })
      .from(reservation)
      .innerJoin(guest, and(eq(guest.orgId, reservation.orgId), eq(guest.id, reservation.guestId)))
      .where(and(eq(reservation.orgId, ref.orgId), eq(reservation.id, stay.reservationId)));
    return {
      ...ref,
      reservationId: stay.reservationId,
      roomNumber: stay.roomNumber,
      ...place,
      departure: who!.departure,
      // A guest with a single name has an empty last name: the first name is what they type
      expectedName: normalizeName(who!.lastName || who!.firstName),
    };
  });
}

/** The session value: reservation, expiry and a MAC over the token too, so a rotated code ends it. */
function sessionValue(token: string, stay: GuestStay, expires: number) {
  return `${stay.reservationId}.${expires}.${mac(`${token}|${stay.reservationId}|${stay.roomId}|${expires}`)}`;
}

/** Whether this browser's cookie verifies this stay in this room, through this code, and hasn't expired. */
export async function hasGuestSession(token: string, stay: GuestStay): Promise<boolean> {
  const value = (await cookies()).get(COOKIE)?.value;
  const [reservationId, expires, given] = value?.split('.') ?? [];
  if (!reservationId || !expires || !given || reservationId !== stay.reservationId || Number.parseInt(expires, 10) <= Date.now()) {
    return false;
  }
  const expected = Buffer.from(mac(`${token}|${stay.reservationId}|${stay.roomId}|${expires}`));
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * HttpOnly, Lax, until the end of the departure day in hotel time, and at least 12 hours (the business date
 * can lag the clock until night audit). The stay itself is what ends access: every call checks it is still
 * checked in, so a check-out or a replaced code ends the session whatever the cookie says.
 */
async function setGuestSession(token: string, stay: GuestStay) {
  const expires = Math.max(localInstant(stay.departure, '23:59', stay.timezone).getTime(), Date.now() + 12 * 3_600_000);
  (await cookies()).set(COOKIE, sessionValue(token, stay, expires), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: new Date(expires),
  });
}

/** The caller's address as an HMAC, so the limit can count it without storing it. */
async function addressHash() {
  const list = await headers();
  const address = list.get('x-forwarded-for')?.split(',')[0]?.trim() || list.get('x-real-ip') || 'unknown';
  return mac(`ip|${address}`).slice(0, 32);
}

/** Seconds until the oldest counted attempt leaves the window, when there are `max` or more in it. */
async function limited(tx: DbExecutor, scope: Scope, by: { roomId: string } | { ipHash: string }, kind: Kind, ok: boolean, limit: { max: number; minutes: number }) {
  const since = new Date(Date.now() - limit.minutes * 60_000);
  const [row] = await tx
    .select({ n: count(), oldest: min(guestAccessAttempt.createdAt) })
    .from(guestAccessAttempt)
    .where(and(
      eq(guestAccessAttempt.orgId, scope.orgId),
      eq(guestAccessAttempt.propertyId, scope.propertyId),
      'roomId' in by ? eq(guestAccessAttempt.roomId, by.roomId) : eq(guestAccessAttempt.ipHash, by.ipHash),
      eq(guestAccessAttempt.kind, kind),
      eq(guestAccessAttempt.ok, ok),
      gte(guestAccessAttempt.createdAt, since),
    ));
  if (!row || row.n < limit.max || !row.oldest) {
    return null;
  }
  return Math.max(1, Math.ceil((row.oldest.getTime() + limit.minutes * 60_000 - Date.now()) / 1000));
}

const rateLimited = (seconds: number) =>
  new DomainError('RATE_LIMITED', 'Too many tries. Please wait and try again.', { fieldErrors: { retryAfter: [String(seconds)] } });

const unavailable = () => new DomainError('NOT_FOUND', 'Ordering isn\'t available for this room.', { fieldErrors: { token: ['unavailable'] } });

function recordAttempt(tx: DbExecutor, stay: GuestStay, ipHash: string, kind: Kind, ok: boolean) {
  return tx.insert(guestAccessAttempt).values({ orgId: stay.orgId, propertyId: stay.propertyId, roomId: stay.roomId, ipHash, kind, ok });
}

/**
 * Checks the last name typed for the room's stay. Every try is recorded in its own commit, so a refusal
 * counts even though nothing else happens. Too many wrong names per room or per address → RATE_LIMITED.
 * On success the browser gets the session cookie and the audit log a `guest.verified` row.
 */
export async function verifyGuest(token: string, lastName: string, requestId: string) {
  const stay = await resolveGuestStay(token);
  if (!stay) {
    throw unavailable();
  }
  const ipHash = await addressHash();
  const outcome = await withTenant(stay, async (tx) => {
    const wait = await limited(tx, stay, { roomId: stay.roomId }, 'verify', false, GUEST_LIMITS.verifyPerRoom)
      ?? await limited(tx, stay, { ipHash }, 'verify', false, GUEST_LIMITS.verifyPerAddress);
    if (wait !== null) {
      return { wait };
    }
    const ok = normalizeName(lastName) === stay.expectedName;
    await recordAttempt(tx, stay, ipHash, 'verify', ok);
    if (ok) {
      await recordGuestAudit(tx, { ...stay, userId: `guest:${stay.reservationId}`, requestId }, { action: 'guest.verified', entityType: 'reservation', entityId: stay.reservationId, after: { room: stay.roomNumber } });
    }
    return { ok };
  });
  if ('wait' in outcome) {
    throw rateLimited(outcome.wait!);
  }
  if (!outcome.ok) {
    throw new DomainError('VALIDATION_ERROR', 'That name doesn\'t match this room\'s booking.', { fieldErrors: { lastName: ['mismatch'] } });
  }
  await setGuestSession(token, stay);
}

/**
 * `guestAction` resolver: the token's stay, a valid session cookie for it, and (for orders) the per-room
 * order limit. Not verified → UNAUTHENTICATED, which the page answers with the last-name question.
 */
export function guestResolver(options: { order: boolean }) {
  return async (call: { token: string }): Promise<GuestContext> => {
    const stay = await resolveGuestStay(call.token);
    if (!stay) {
      throw unavailable();
    }
    if (!await hasGuestSession(call.token, stay)) {
      throw new DomainError('UNAUTHENTICATED', 'Confirm the guest\'s last name first.', { fieldErrors: { session: ['verify'] } });
    }
    const ipHash = await addressHash();
    if (options.order) {
      const wait = await withTenant(stay, async (tx) => {
        const seconds = await limited(tx, stay, { roomId: stay.roomId }, 'order', true, GUEST_LIMITS.ordersPerRoom);
        if (seconds !== null) {
          await recordAttempt(tx, stay, ipHash, 'order', false);
        }
        return seconds;
      });
      if (wait !== null) {
        throw rateLimited(wait);
      }
    }
    return {
      scope: 'guest',
      orgId: stay.orgId,
      propertyId: stay.propertyId,
      userId: `guest:${stay.reservationId}`,
      requestId: crypto.randomUUID(),
      reservationId: stay.reservationId,
      roomId: stay.roomId,
      businessDate: stay.businessDate,
      currency: stay.currency,
    };
  };
}

/** Counts an order towards the room's limit, inside the order's own transaction. */
export async function recordGuestOrder(tx: DbExecutor, ctx: GuestContext) {
  await tx.insert(guestAccessAttempt).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, roomId: ctx.roomId, ipHash: await addressHash(), kind: 'order', ok: true });
}
