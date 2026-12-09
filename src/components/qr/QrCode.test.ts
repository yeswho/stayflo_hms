import { encode } from 'uqr';
import { describe, expect, it } from 'vitest';

// The QR library is new in Unit 4.6: pin the options QrCode relies on (quiet zone, square matrix).
describe('uqr', () => {
  it('encodes an EMV payload with a 4-module border', () => {
    const qr = encode('00020101021226500011np.fonepay0109NBQM5303524540512.005802NP6304ABCD', { ecc: 'M', border: 4 });

    expect(qr.data).toHaveLength(qr.size);
    expect(qr.data.every(row => row.length === qr.size)).toBe(true);
    // The border is light; the finder pattern's corner starts right inside it
    expect(qr.data[0]!.some(Boolean)).toBe(false);
    expect(qr.data[4]![4]).toBe(true);
  });
});
