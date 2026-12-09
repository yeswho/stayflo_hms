import * as z from 'zod';

// Room types and rooms (PRD FR-3.1). Codes and room numbers are stored uppercase, so "dlx" and "DLX"
// are the same code. The DB checks mirror these rules (migrations/0012).

const CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,9}$/;
const MAX_BULK_ROOMS = 200;

const emptyToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);
const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : value);

const code = z.preprocess(upper, z.string().regex(CODE_PATTERN, 'Use 1–10 letters, digits or hyphens'));
const count = (min: number, max: number) => z.number().int().min(min).max(max);

const roomTypeFields = z.object({
  code,
  name: z.string().trim().min(1).max(80),
  baseOccupancy: count(1, 20),
  maxOccupancy: count(1, 20),
  maxAdults: count(1, 20),
  maxChildren: count(0, 19),
  sort: z.number().int().min(0).max(9999).default(0),
});

/** Cross-field limits, reported on the field the user should change. */
function occupancyLimits(value: z.infer<typeof roomTypeFields>, issue: (path: string, message: string) => void) {
  if (value.baseOccupancy > value.maxOccupancy) {
    issue('baseOccupancy', 'Can\'t exceed the maximum occupancy');
  }
  if (value.maxAdults > value.maxOccupancy) {
    issue('maxAdults', 'Can\'t exceed the maximum occupancy');
  }
  if (value.maxChildren >= value.maxOccupancy) {
    issue('maxChildren', 'Leave room for at least one adult');
  }
}

const withLimits = <T extends z.ZodType<z.infer<typeof roomTypeFields>>>(schema: T) =>
  schema.superRefine((value, ctx) => occupancyLimits(value, (path, message) => ctx.addIssue({ code: 'custom', path: [path], message })));

export const CreateRoomTypeInput = withLimits(roomTypeFields);
export type CreateRoomTypeData = z.infer<typeof CreateRoomTypeInput>;

export const UpdateRoomTypeInput = withLimits(roomTypeFields.extend({ id: z.uuid() }));
export type UpdateRoomTypeData = z.infer<typeof UpdateRoomTypeInput>;

export const SetActiveInput = z.object({ id: z.uuid(), active: z.boolean() });
export type SetActiveData = z.infer<typeof SetActiveInput>;

const floor = z.preprocess(emptyToNull, z.string().trim().max(10).nullable().default(null));
/** Free-form tags such as "balcony" or "mountain view". Deduplicated, case kept. */
const features = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .default([])
  .transform(list => [...new Set(list)]);

export const CreateRoomInput = z.object({
  number: code,
  floor,
  roomTypeId: z.uuid(),
  features,
});
export type CreateRoomData = z.infer<typeof CreateRoomInput>;

export const UpdateRoomInput = CreateRoomInput.extend({ id: z.uuid() });
export type UpdateRoomData = z.infer<typeof UpdateRoomInput>;

const rangeFields = {
  prefix: z.preprocess(upper, z.string().regex(/^[A-Z0-9-]{0,4}$/, 'Up to 4 letters, digits or hyphens').default('')),
  from: z.number().int().min(0).max(99_999),
  to: z.number().int().min(0).max(99_999),
};

function checkRange(value: { prefix: string; from: number; to: number }, ctx: z.RefinementCtx) {
  if (value.to < value.from) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'Must be at least the first number' });
  } else if (value.to - value.from + 1 > MAX_BULK_ROOMS) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: `At most ${MAX_BULK_ROOMS} rooms at a time` });
  } else if (!CODE_PATTERN.test(`${value.prefix}${value.to}`)) {
    ctx.addIssue({ code: 'custom', path: ['prefix'], message: 'Room numbers must start with a letter or digit and be at most 10 characters' });
  }
}

/** Just the number range of a bulk add (the form's live preview). */
export const BulkRoomRange = z.object(rangeFields).superRefine(checkRange);

/** Adds rooms `prefix + from` … `prefix + to`, e.g. 101–120 or A1–A8, all of one type and floor. */
export const BulkAddRoomsInput = z
  .object({ roomTypeId: z.uuid(), ...rangeFields, floor, features })
  .superRefine(checkRange);
export type BulkAddRoomsData = z.infer<typeof BulkAddRoomsInput>;

/** The numbers a bulk add creates, in order. */
export function bulkRoomNumbers(input: Pick<BulkAddRoomsData, 'prefix' | 'from' | 'to'>): string[] {
  return Array.from({ length: input.to - input.from + 1 }, (_, i) => `${input.prefix}${input.from + i}`);
}

// Inventory (PRD FR-3.2, FR-4.4). Rows exist from the business date to HORIZON_DAYS ahead.

/** How far ahead inventory is kept: 730 nights from the business date (FR-3.2). */
export const HORIZON_DAYS = 730;

/** Sets the overbooking allowance for one room type over the nights `from` … `to` (both included). */
export const SetOverbookAllowanceInput = z
  .object({
    roomTypeId: z.uuid(),
    from: z.iso.date(),
    to: z.iso.date(),
    allowance: z.number().int().min(0).max(99),
  })
  .superRefine((value, ctx) => {
    if (value.to < value.from) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'Must be on or after the first night' });
    }
  });
export type SetOverbookAllowanceData = z.infer<typeof SetOverbookAllowanceInput>;

/** Housekeeping statuses (PRD FR-9.1), in the order a room moves through them. */
const HK_STATUSES = ['dirty', 'pickup', 'clean', 'inspected'] as const;
export type HkStatus = (typeof HK_STATUSES)[number];

/**
 * The housekeeping status machine (Unit 3.1). A dirty room is cleaned (pick-up when only started, or a
 * light touch-up), a clean room is inspected by a supervisor, and any room that isn't dirty can be found
 * dirty again. Inspection always follows cleaning.
 */
export const HK_TRANSITIONS: Record<HkStatus, readonly HkStatus[]> = {
  dirty: ['pickup', 'clean'],
  pickup: ['clean', 'dirty'],
  clean: ['inspected', 'dirty'],
  inspected: ['dirty'],
};

export const SetHkStatusInput = z.object({
  roomId: z.uuid(),
  /** The status the user saw: the change is refused if the room moved on since. */
  from: z.enum(HK_STATUSES),
  to: z.enum(HK_STATUSES),
}).refine(value => HK_TRANSITIONS[value.from].includes(value.to), { path: ['to'], message: 'transition' });
export type SetHkStatusData = z.output<typeof SetHkStatusInput>;
