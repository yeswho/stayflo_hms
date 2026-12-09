import { describe, expect, it } from 'vitest';
import { bpsToPercent, CreateRatePlanInput, derivationProblem, derivePrice, percentToBps, toDerivation, toStoredPolicy } from './model';
import { CancellationPolicySchema, DEFAULT_POLICY } from './policy';

const PARENT = '00000000-0000-4000-8000-0000000000a1';
const base = { code: 'bar', name: 'Best available', mealPlan: 'CP', taxInclusive: false, pricing: { kind: 'base' }, cancellationPolicy: DEFAULT_POLICY };

describe('percentages', () => {
  it('converts between percent text and basis points both ways', () => {
    expect(percentToBps('10')).toBe(1000);
    expect(percentToBps('-12.5')).toBe(-1250);
    expect(percentToBps('+0.05')).toBe(5);
    expect(bpsToPercent(-1250)).toBe('-12.5');
    expect(bpsToPercent(5)).toBe('0.05');
    expect(bpsToPercent(1000)).toBe('10');
    expect(() => percentToBps('1.234')).toThrow(RangeError);
  });
});

describe('derivePrice', () => {
  it('follows the parent by a percentage, rounded half-up to the paisa', () => {
    expect(derivePrice(5_000_00n, { kind: 'percent', bps: -1000 })).toBe(4_500_00n);
    // 333.33 × 1.15 = 383.3295 → 383.33
    expect(derivePrice(333_33n, { kind: 'percent', bps: 1500 })).toBe(383_33n);
  });

  it('follows the parent by a fixed amount', () => {
    expect(derivePrice(5_000_00n, { kind: 'amount', minor: -500_00n })).toBe(4_500_00n);
    expect(derivePrice(5_000_00n, { kind: 'amount', minor: 1_200_00n })).toBe(6_200_00n);
  });

  it('can\'t be sold when the result is not a positive price', () => {
    expect(derivePrice(400_00n, { kind: 'amount', minor: -500_00n })).toBeNull();
    expect(derivePrice(400_00n, { kind: 'amount', minor: -400_00n })).toBeNull();
    expect(derivePrice(1n, { kind: 'percent', bps: -9999 })).toBeNull();
  });
});

describe('derivationProblem', () => {
  const parent = { id: PARENT, isBase: true, isActive: true };

  it('accepts an active base plan as parent', () => {
    expect(derivationProblem({ hasChildren: false }, parent)).toBeNull();
  });

  it('refuses a missing, derived, inactive or own parent', () => {
    expect(derivationProblem({ hasChildren: false }, undefined)).toBe('parent_missing');
    expect(derivationProblem({ hasChildren: false }, { ...parent, isBase: false })).toBe('parent_derived');
    expect(derivationProblem({ hasChildren: false }, { ...parent, isActive: false })).toBe('parent_inactive');
    expect(derivationProblem({ id: PARENT, hasChildren: false }, parent)).toBe('parent_self');
  });

  it('keeps a plan with children a base plan, so derivation stays one level deep', () => {
    expect(derivationProblem({ id: 'x', hasChildren: true }, parent)).toBe('has_children');
  });
});

describe('CreateRatePlanInput', () => {
  it('uppercases the code and accepts a base plan', () => {
    expect(CreateRatePlanInput.parse(base).code).toBe('BAR');
  });

  it('accepts derived plans by percent or amount, and refuses zero or out-of-range changes', () => {
    const derived = (pricing: object) => CreateRatePlanInput.safeParse({ ...base, pricing }).success;

    expect(derived({ kind: 'percent', parentId: PARENT, percent: '-10' })).toBe(true);
    expect(derived({ kind: 'amount', parentId: PARENT, amount: '-500.50' })).toBe(true);
    expect(derived({ kind: 'percent', parentId: PARENT, percent: '0' })).toBe(false);
    expect(derived({ kind: 'percent', parentId: PARENT, percent: '-100' })).toBe(false);
    expect(derived({ kind: 'percent', parentId: PARENT, percent: '100.01' })).toBe(false);
    expect(derived({ kind: 'amount', parentId: PARENT, amount: '0.00' })).toBe(false);
    expect(derived({ kind: 'amount', parentId: PARENT, amount: '1e3' })).toBe(false);
    expect(derived({ kind: 'percent', percent: '-10' })).toBe(false);
  });
});

describe('toDerivation', () => {
  it('stores percent as basis points and amounts as minor units of the property currency', () => {
    expect(toDerivation({ kind: 'base' }, 'NPR')).toEqual({ kind: 'none', parentId: null });
    expect(toDerivation({ kind: 'percent', parentId: PARENT, percent: '-12.5' }, 'NPR')).toEqual({ kind: 'percent', bps: -1250, parentId: PARENT });
    expect(toDerivation({ kind: 'amount', parentId: PARENT, amount: '+250.5' }, 'NPR')).toEqual({ kind: 'amount', minor: 250_50n, parentId: PARENT });
    expect(() => toDerivation({ kind: 'amount', parentId: PARENT, amount: '1.5' }, 'JPY')).toThrow(RangeError);
  });
});

describe('cancellation policy', () => {
  it('stores fees in minor units and basis points, and validates the stored shape', () => {
    const before = { value: 48, unit: 'hours' } as const;

    expect(toStoredPolicy({ type: 'free_until', before, fee: { type: 'amount', amount: '1500' } }, 'NPR'))
      .toEqual({ type: 'free_until', before, fee: { type: 'amount', minor: '150000' } });
    expect(toStoredPolicy({ type: 'free_until', before, fee: { type: 'percent', percent: '50' } }, 'NPR'))
      .toEqual({ type: 'free_until', before, fee: { type: 'percent', bps: 5000 } });
    expect(toStoredPolicy({ type: 'non_refundable' }, 'NPR')).toEqual({ type: 'non_refundable' });
  });

  it('refuses a deadline of zero and a fee without a value', () => {
    expect(CancellationPolicySchema.safeParse({ type: 'free_until', before: { value: 0, unit: 'days' }, fee: { type: 'first_night' } }).success).toBe(false);
    expect(CancellationPolicySchema.safeParse({ type: 'free_until', before: { value: 1, unit: 'days' }, fee: { type: 'amount', minor: '0' } }).success).toBe(false);
  });
});
