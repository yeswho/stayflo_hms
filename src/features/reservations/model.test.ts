import { describe, expect, it } from 'vitest';
import { CreateReservationInput } from './model';

describe('CreateReservationInput', () => {
  it('accepts its own output, so a booking with no special requests survives the action parsing it again', () => {
    const inBrowser = CreateReservationInput.parse({
      guestId: '00000000-0000-4000-8000-0000000000a1',
      roomTypeId: '00000000-0000-4000-8000-0000000000b1',
      ratePlanId: '00000000-0000-4000-8000-0000000000c1',
      arrival: '2027-01-05',
      departure: '2027-01-07',
      adults: 2,
      children: 0,
      source: 'phone',
      guarantee: 'none',
      specialRequests: '  ',
      override: null,
    });

    expect(inBrowser.specialRequests).toBeNull();
    expect(CreateReservationInput.safeParse(inBrowser).error?.issues).toBeUndefined();
  });
});
