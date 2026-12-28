import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bookingToken, readBookingToken } from './link';

// The guest's booking link (Unit 10.3): signed for one reservation of one property, readable through one key
// rotation, and useless anywhere else.

const A = randomBytes(32).toString('base64');
const B = randomBytes(32).toString('base64');
const scope = { orgId: 'org_a', propertyId: '00000000-0000-4000-8000-000000000001' };
const id = '00000000-0000-4000-8000-0000000000aa';
const ring = (version: number, keys: [number, string][]) => ({ version, keys: new Map(keys) });

describe('booking links', () => {
  it('reads back the reservation it was made for', () => {
    const token = bookingToken(scope, id, ring(1, [[1, A]]))!;

    expect(token).toMatch(new RegExp(`^${id}_1_[\\w-]{43}$`));
    expect(readBookingToken(scope, token, ring(1, [[1, A]]))).toBe(id);
  });

  it('refuses another property, a changed reservation id, or a changed signature', () => {
    const token = bookingToken(scope, id, ring(1, [[1, A]]))!;

    expect(readBookingToken({ ...scope, propertyId: '00000000-0000-4000-8000-000000000002' }, token, ring(1, [[1, A]]))).toBeNull();
    expect(readBookingToken({ ...scope, orgId: 'org_b' }, token, ring(1, [[1, A]]))).toBeNull();
    expect(readBookingToken(scope, token.replace(id, '00000000-0000-4000-8000-0000000000bb'), ring(1, [[1, A]]))).toBeNull();
    expect(readBookingToken(scope, `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`, ring(1, [[1, A]]))).toBeNull();
    expect(readBookingToken(scope, 'not-a-token', ring(1, [[1, A]]))).toBeNull();
  });

  it('keeps working through one key rotation, then stops', () => {
    const old = bookingToken(scope, id, ring(1, [[1, A]]))!;

    expect(readBookingToken(scope, old, ring(2, [[2, B], [1, A]]))).toBe(id);
    expect(readBookingToken(scope, old, ring(3, [[3, A], [2, B]]))).toBeNull();
  });

  it('makes no link without a key', () => {
    expect(bookingToken(scope, id, null)).toBeNull();
    expect(readBookingToken(scope, `${id}_1_${'a'.repeat(43)}`, null)).toBeNull();
  });
});
