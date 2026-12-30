import { z } from 'zod';

// Vehicle details on a stay (Unit 14.1, PRD FR-26.1): which guest owns which vehicle, for the security desk.
// No parking spots: parking is first come. Shared by the reservations and front desk features and their forms.

export const VEHICLE_KINDS = ['car', 'motorbike', 'jeep_suv', 'van', 'bus', 'other'] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

/** The most vehicles one stay lists. */
export const MAX_VEHICLES = 5;

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/**
 * A plate as the desk matches it: upper case, Devanagari digits as ASCII, without spaces, hyphens or dots.
 * `BA 2 PA 1234`, `ba-2-pa-1234` and `BA2PA1234` are one plate, and `बा २ प १२३४` is found by `1234`.
 */
export function plateKey(plate: string): string {
  return plate
    .toUpperCase()
    .replace(/[\u0966-\u096F]/g, digit => String(DEVANAGARI_DIGITS.indexOf(digit)))
    .replace(/[\s.\-]/g, '');
}

/** Does `plate` contain what was typed in a plate search (3 or more characters, matched as plates)? */
export function plateMatches(plate: string, query: string): boolean {
  const q = plateKey(query);
  return q.length >= 3 && plateKey(plate).includes(q);
}

/** One vehicle as staff type it. An empty note means none. */
const VehicleInput = z.object({
  plate: z.string().trim().min(2).max(20).refine(plate => plateKey(plate).length >= 2, 'A plate'),
  kind: z.enum(VEHICLE_KINDS),
  note: z.string().trim().max(100).transform(value => (value === '' ? null : value)).nullable(),
});
export type VehicleData = z.output<typeof VehicleInput>;

/** A stay's vehicles: at most 5, each plate once. */
export const VehicleList = z.array(VehicleInput).max(MAX_VEHICLES).superRefine((vehicles, ctx) => {
  const seen = new Set<string>();
  vehicles.forEach((vehicle, i) => {
    const key = plateKey(vehicle.plate);
    if (seen.has(key)) {
      ctx.addIssue({ code: 'custom', path: [i, 'plate'], message: 'duplicate' });
    }
    seen.add(key);
  });
});
