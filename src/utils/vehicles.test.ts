import { describe, expect, it } from 'vitest';
import { MAX_VEHICLES, plateKey, plateMatches, VehicleList } from './vehicles';

describe('vehicle plates (Unit 14.1, FR-26.1)', () => {
  it('matches a plate however it is typed: case, spaces, hyphens and dots', () => {
    expect(plateKey('BA 2 PA 1234')).toBe('BA2PA1234');
    expect(plateKey('ba-2-pa-1234')).toBe(plateKey('BA 2 PA 1234'));
    expect(plateKey('Ba.2.Pa.1234')).toBe('BA2PA1234');
  });

  it('reads Devanagari digits as their ASCII digits, so a search by numbers finds a Nepali plate', () => {
    expect(plateKey('बा ९३ प ५५')).toBe('बा93प55');
    expect(plateMatches('बा २ प १२३४', '1234')).toBe(true);
    expect(plateMatches('BA 2 PA 1234', '१२३४')).toBe(true);
  });

  it('needs 3 or more characters to search', () => {
    expect(plateMatches('BA 2 PA 1234', '12')).toBe(false);
    expect(plateMatches('BA 2 PA 1234', ' 2 p')).toBe(false);
    expect(plateMatches('BA 2 PA 1234', '2 pa')).toBe(true);
    expect(plateMatches('BA 2 PA 1234', '9999')).toBe(false);
  });

  it('takes up to 5 vehicles, each plate once, and an empty note as none', () => {
    const car = { plate: 'BA 2 PA 1234', kind: 'car', note: '  ' };

    expect(VehicleList.parse([car])).toEqual([{ plate: 'BA 2 PA 1234', kind: 'car', note: null }]);
    expect(VehicleList.safeParse([car, { ...car, plate: 'ba-2-pa-1234' }]).error?.issues.map(i => i.path)).toEqual([[1, 'plate']]);
    expect(VehicleList.safeParse(Array.from({ length: MAX_VEHICLES + 1 }, (_, i) => ({ ...car, plate: `GA ${i}0` }))).success).toBe(false);
    expect(VehicleList.safeParse([{ ...car, plate: ' - ' }]).success).toBe(false);
    expect(VehicleList.safeParse([{ ...car, kind: 'tractor' }]).success).toBe(false);
  });
});
