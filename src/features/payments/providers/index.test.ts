import { describe, expect, it } from 'vitest';
import { gatewaysFor } from './index';

describe('gatewaysFor (Unit 8.1)', () => {
  it('offers Khalti and Fonepay for Nepali rupees and nothing for other currencies', () => {
    expect(gatewaysFor('NPR')).toEqual(['khalti', 'fonepay']);
    expect(gatewaysFor('INR')).toEqual([]);
    expect(gatewaysFor('USD')).toEqual([]);
  });
});
