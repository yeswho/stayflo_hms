import { describe, expect, it } from 'vitest';
import { gatewaysFor } from './index';

describe('gatewaysFor (Units 8.1, 12.4)', () => {
  it('offers each gateway only for the currencies it declares', () => {
    expect(gatewaysFor('NPR')).toEqual(['khalti', 'fonepay']);
    expect(gatewaysFor('INR')).toEqual(['razorpay', 'stripe']);
    expect(gatewaysFor('USD')).toEqual(['stripe']);
    expect(gatewaysFor('EUR')).toEqual(['stripe']);
    expect(gatewaysFor('HUF')).toEqual([]);
  });
});
