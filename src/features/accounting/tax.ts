// Tax engine interface (ADR-010). Unit 1.5 ships this stub so quotes have a tax breakdown to show; Unit 4.1
// replaces the body with the real rules (percent and fixed taxes, inclusive back-calculation, compound
// order, slabs) without changing the signature. Money is bigint minor units throughout.

/** What is being taxed: one charge, e.g. one room night. */
export type TaxableCharge = {
  /** The charge amount in minor units: before tax when `inclusive` is false, including tax when true. */
  amountMinor: bigint;
  currency: string;
  /** Room nights the charge covers, for fixed per-night taxes. */
  nights: number;
  /** Guests the charge covers, for fixed per-person taxes. */
  persons: number;
  /** The amount already contains its taxes and must be split, not added to. */
  inclusive: boolean;
  /** The hotel date the charge belongs to, to pick the tax codes valid on it. */
  businessDate: string;
};

/** One tax on a charge, e.g. service charge 10 % or VAT 13 %. */
export type TaxLine = {
  code: string;
  name: string;
  /** Basis points for a percentage tax, null for a fixed one. */
  rateBps: number | null;
  /** The amount the tax was computed on, in minor units (includes earlier taxes when compounding). */
  baseMinor: bigint;
  amountMinor: bigint;
};

/**
 * The tax lines for a charge, in compound order. For an inclusive charge the lines plus the net amount
 * sum exactly to `amountMinor`; for an exclusive charge they are added on top.
 *
 * Stub until Unit 4.1: no tax codes exist yet, so every charge has no tax lines.
 */
export function computeTaxes(_charge: TaxableCharge): TaxLine[] {
  return [];
}
