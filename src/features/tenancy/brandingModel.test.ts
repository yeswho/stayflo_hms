import { describe, expect, it } from 'vitest';
import { BrandingInput, contrastOnWhite, isPrintableColor } from './brandingModel';

describe('branding rules (Unit 7.4)', () => {
  it('measures contrast against white the WCAG way', () => {
    expect(contrastOnWhite('#000000')).toBeCloseTo(21, 1);
    expect(contrastOnWhite('#ffffff')).toBeCloseTo(1, 5);
    expect(contrastOnWhite('#767676')).toBeCloseTo(4.54, 1);
  });

  it('accepts only colours dark enough to print as text on white', () => {
    expect(isPrintableColor('#1d4ed8')).toBe(true);
    expect(isPrintableColor('#18181B')).toBe(true);
    expect(isPrintableColor('#facc15')).toBe(false);
    expect(isPrintableColor('#777777')).toBe(false);
    expect(isPrintableColor('blue')).toBe(false);
  });

  it('normalises the colour, turns blanks into none and limits the footer', () => {
    expect(BrandingInput.parse({ logoKey: null, primaryColor: ' #1D4ED8 ', invoiceFooter: '  ' })).toEqual({ logoKey: null, primaryColor: '#1d4ed8', invoiceFooter: null });
    expect(BrandingInput.safeParse({ logoKey: null, primaryColor: '#fde047', invoiceFooter: null }).success).toBe(false);
    expect(BrandingInput.safeParse({ logoKey: null, primaryColor: null, invoiceFooter: 'x'.repeat(501) }).success).toBe(false);
  });
});
